import { addDays, addYears, utcDate } from "../lib/calendar-date.js";
import { HttpError } from "../lib/http-error.js";
import type { NewTopic, TopicChanges, TopicRepository, TopicRow } from "../repositories/topic-repository.js";

/**
 * Days of slack on both ends of the deadline window, around the server's UTC
 * date. The server can't know the user's local date: when it is already the
 * 23rd in UTC it can still be the 22nd west of Greenwich, so "today" there is
 * not in the past; and when it is still the 22nd in UTC it is already the 23rd
 * in Manila (UTC+8, until 08:00), so two years from their today is a day
 * further than two years from the server's.
 */
export const DEADLINE_SLACK_DAYS = 1;

/** The furthest ahead a deadline may be, plus the slack. Anything beyond is almost surely a typo. */
export const DEADLINE_MAX_YEARS = 2;

/**
 * Postgres's uuid format, so a malformed id is answered like a missing one
 * instead of reaching the query and failing there.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One answer for "no such topic", "someone else's topic" and "that isn't an
 * id", so the response never reveals whether a topic exists (CLAUDE.md §6).
 */
const notFound = () => new HttpError(404, "not_found", "We couldn’t find that topic.");

/**
 * The rules for topics, between the routes (which check the shape of a
 * request) and the repository (which only stores). Everything takes the
 * signed-in user's id first.
 */
export function createTopicService({
  topics,
  now = () => new Date(),
}: {
  topics: TopicRepository;
  /** The server clock. Tests pass a fixed one. */
  now?: () => Date;
}) {
  /** Refuses a deadline already past or more than two years out, with a day of slack either way. */
  function checkDeadline(deadline: string) {
    const today = utcDate(now());
    if (deadline < addDays(today, -DEADLINE_SLACK_DAYS)) {
      throw new HttpError(400, "deadline_in_past", "That date has already passed. Pick the day of your deadline.");
    }
    if (deadline > addDays(addYears(today, DEADLINE_MAX_YEARS), DEADLINE_SLACK_DAYS)) {
      throw new HttpError(400, "deadline_too_far", "That’s more than two years away. Pick a deadline within two years.");
    }
  }

  return {
    async create(userId: string, values: NewTopic): Promise<TopicRow> {
      checkDeadline(values.deadline);
      return topics.insert(userId, values);
    },

    list(userId: string): Promise<TopicRow[]> {
      return topics.listByUser(userId);
    },

    async get(userId: string, id: string): Promise<TopicRow> {
      const row = UUID.test(id) ? await topics.findOwned(userId, id) : undefined;
      if (!row) throw notFound();
      return row;
    },

    async update(userId: string, id: string, changes: TopicChanges): Promise<TopicRow> {
      const row = UUID.test(id) ? await topics.updateOwned(userId, id, changes) : undefined;
      if (!row) throw notFound();
      return row;
    },

    async remove(userId: string, id: string): Promise<void> {
      const deleted = UUID.test(id) && (await topics.deleteOwned(userId, id));
      if (!deleted) throw notFound();
    },
  };
}

export type TopicService = ReturnType<typeof createTopicService>;
