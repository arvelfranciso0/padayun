import { createHash } from "node:crypto";

import { addDays, utcDate } from "../lib/calendar-date.js";
import { HttpError } from "../lib/http-error.js";
import type { AnalysisRepository, SectionRow } from "../repositories/analysis-repository.js";
import type { OwnedSession, PlanRepository, PlanRow, SessionRow, TonightRow } from "../repositories/plan-repository.js";
import type { TopicRepository, TopicRow } from "../repositories/topic-repository.js";
import { MINUTES_PER_NIGHT } from "../db/schema/index.js";
import { planShortBy } from "../scheduler/adapt.js";
import { type PlanSection, schedule } from "../scheduler/schedule.js";
import { DEADLINE_SLACK_DAYS } from "./topic-service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new HttpError(404, "not_found", "We couldn’t find that topic.");
const sessionNotFound = () =>
  new HttpError(404, "not_found", "We couldn’t find that session. The plan may have been rebuilt since.");

/** The longest calendar range one request may ask for: a six-week month grid, with room to spare. */
export const CALENDAR_MAX_DAYS = 93;

/** `shortBy`: minutes of work the nights left can't hold, after the plan adapted (Won't fit). 0 when it fits. */
export type PlanView = PlanRow & { stale: boolean; shortBy: number; sessions: SessionRow[] };

/**
 * Plans: built by the scheduler from the sections a student kept, the
 * minutes a night and the rest days they chose, up to a deadline that never
 * moves (CLAUDE.md §2). Every call takes the signed-in user's id first and
 * reaches a plan only through a topic of theirs.
 */
export function createPlanService({
  topics,
  analysis,
  plans,
  now = () => new Date(),
}: {
  topics: TopicRepository;
  analysis: AnalysisRepository;
  plans: PlanRepository;
  now?: () => Date;
}) {
  async function ownedTopic(userId: string, topicId: string): Promise<TopicRow> {
    const row = UUID.test(topicId) ? await topics.findOwned(userId, topicId) : undefined;
    if (!row) throw notFound();
    return row;
  }

  const checkToday = (today: string) => assertToday(today, now());

  return {
    /** Builds the topic's plan from today, replacing any it had. Refuses, saying why, when there's no plan to build. */
    async build(userId: string, topicId: string, today: string): Promise<PlanView> {
      checkToday(today);
      const row = await ownedTopic(userId, topicId);

      const summary = await analysis.summary(topicId);
      if (summary.inProgress > 0) {
        const files = summary.inProgress === 1 ? "1 file is" : `${summary.inProgress} files are`;
        throw new HttpError(
          409,
          "analysis_in_progress",
          `${files} still being read. Build the plan once ${summary.inProgress === 1 ? "it’s" : "they’re"} done, so it includes ${summary.inProgress === 1 ? "it" : "them"}.`,
        );
      }

      const all = await analysis.sections(topicId);
      const kept = keptSections(all);
      // Building again keeps what's been studied: what's learned is planned only as review.
      const learned = await plans.learned(topicId);
      const result = schedule({
        from: today,
        deadline: row.deadline,
        restWeekdays: row.restWeekdays,
        minutesPerNight: row.minutesPerNight,
        sections: kept.map((s) => withProgress(s, learned.get(s.id))),
      });

      if (!result.ok) {
        if (result.reason === "nothing_to_plan") {
          throw new HttpError(
            409,
            "plan_nothing_to_plan",
            all.length === 0
              ? "Nothing on this topic has been analysed yet. Analyse your files, then build the plan from what’s found."
              : "Every section is removed. Keep at least one to build a plan from.",
          );
        }
        if (result.reason === "no_nights") {
          throw new HttpError(409, "plan_no_nights", "There are no study nights left before the deadline.");
        }
        const nights = result.nights.length;
        const raise = Math.ceil(result.needed / nights / MINUTES_PER_NIGHT.step) * MINUTES_PER_NIGHT.step;
        const raiseTo = raise <= MINUTES_PER_NIGHT.max ? raise : null;
        const short = `This needs ${hoursMinutes(result.needed)}; ${nights === 1 ? "1 night" : `${nights} nights`} at ${row.minutesPerNight} minutes hold ${hoursMinutes(result.capacity)}.`;
        throw new HttpError(
          409,
          "plan_wont_fit",
          raiseTo === null
            ? `${short} Even ${MINUTES_PER_NIGHT.max} minutes a night is short, so remove sections you won’t be tested on. The deadline stays put.`
            : `${short} Raise it to ${raiseTo} minutes a night, or remove sections you won’t be tested on. The deadline stays put.`,
          { needed: result.needed, capacity: result.capacity, nights, raiseTo },
        );
      }

      const saved = await plans.replace(
        topicId,
        {
          startsOn: today,
          minutesPerNight: row.minutesPerNight,
          restWeekdays: row.restWeekdays,
          neededMinutes: result.needed,
          sectionsKey: sectionsKey(kept),
        },
        result.sessions,
      );
      return view(saved, false, await plans.sessions(saved.id));
    },

    /**
     * The topic's plan with its sessions, or null before one is built.
     * `stale` says the student has changed the minutes, the rest days or
     * the sections kept since: the plan still stands, and building again
     * brings it up to date.
     */
    async get(userId: string, topicId: string): Promise<PlanView | null> {
      const row = await ownedTopic(userId, topicId);
      const saved = await plans.find(topicId);
      if (!saved) return null;
      const kept = keptSections(await analysis.sections(topicId));
      const stale =
        saved.minutesPerNight !== row.minutesPerNight ||
        saved.restWeekdays.join() !== row.restWeekdays.join() ||
        saved.sectionsKey !== sectionsKey(kept);
      return view(saved, stale, await plans.sessions(saved.id));
    },

    /**
     * What to study on the student's `today`: tonight's sessions and any
     * left undone from earlier nights, across every topic still ahead,
     * each with its concept cards in full.
     */
    async tonight(userId: string, today: string): Promise<TonightRow[]> {
      checkToday(today);
      return plans.tonight(userId, today);
    },

    /**
     * Records that the student finished a session, on `doneOn`, their own
     * date when they did. A phone that was offline sends it later, so
     * `doneOn` may be days ago; it can't be before the session's night or
     * after the server's tomorrow. Finishing twice keeps the first record,
     * so a replayed request can't count a session twice (§8c).
     */
    async complete(userId: string, sessionId: string, doneOn: string): Promise<OwnedSession> {
      const owned = UUID.test(sessionId) ? await plans.findOwnedSession(userId, sessionId) : undefined;
      if (!owned) throw sessionNotFound();
      if (owned.completedAt) return owned;
      if (doneOn > addDays(utcDate(now()), DEADLINE_SLACK_DAYS)) {
        throw new HttpError(400, "bad_today", "Your device’s date looks wrong. Check it’s set to today, then try again.");
      }
      if (doneOn < owned.on) {
        throw new HttpError(409, "session_not_yet", "This session is planned for a later night. It opens on its night.");
      }
      return plans.complete(owned.id, doneOn, now());
    },

    /** The student's workload night by night between two dates, across every topic, and the deadlines in that range. */
    calendar(userId: string, from: string, to: string) {
      if (to < from) throw new HttpError(400, "invalid_request", "The range ends before it starts.");
      if (to > addDays(from, CALENDAR_MAX_DAYS - 1)) {
        throw new HttpError(400, "invalid_request", `Ask for ${CALENDAR_MAX_DAYS} days at most.`);
      }
      return plans.calendar(userId, from, to);
    },
  };
}

export type PlanService = ReturnType<typeof createPlanService>;

function view(saved: PlanRow, stale: boolean, sessions: SessionRow[]): PlanView {
  return { ...saved, stale, shortBy: planShortBy(sessions, saved.minutesPerNight), sessions };
}

/**
 * A section as the scheduler should plan it now: from its first concept
 * not yet learned, or as review only once every one is (for a section
 * without concepts, once its Learn minutes are done).
 */
export function withProgress(section: PlanSection, progress: { learned: boolean[]; minutes: number } | undefined): PlanSection {
  if (!progress) return section;
  const count = section.conceptCount;
  if (count === 0) return progress.minutes >= section.estimatedMinutes ? { ...section, reviewOnly: true } : section;
  let offset = 0;
  while (offset < count && progress.learned[offset]) offset++;
  if (offset === 0) return section;
  if (offset === count) return { ...section, reviewOnly: true };
  return {
    ...section,
    conceptOffset: offset,
    conceptCount: count - offset,
    estimatedMinutes: Math.max(1, Math.round((section.estimatedMinutes * (count - offset)) / count)),
  };
}

/**
 * The student's today, as their device reads it. The server can't know
 * their time zone, so it takes their word within a day of its own date,
 * the slack the deadline check allows too.
 */
export function assertToday(today: string, now: Date) {
  const serverToday = utcDate(now);
  if (today < addDays(serverToday, -DEADLINE_SLACK_DAYS) || today > addDays(serverToday, DEADLINE_SLACK_DAYS)) {
    throw new HttpError(400, "bad_today", "Your device’s date looks wrong. Check it’s set to today, then try again.");
  }
}

/** The sections the plan is built from: the ones not removed, in reading order. */
function keptSections(rows: readonly SectionRow[]): PlanSection[] {
  return rows
    .filter((s) => !s.dropped)
    .map((s) => ({ id: s.id, estimatedMinutes: s.estimatedMinutes, conceptCount: s.conceptCount }));
}

/** One hash for the kept sections and what they hold: a plan built from different ones is out of date. */
export function sectionsKey(sections: readonly Pick<PlanSection, "id" | "estimatedMinutes" | "conceptCount">[]): string {
  const text = sections.map((s) => `${s.id}:${s.estimatedMinutes}:${s.conceptCount}`).join(",");
  return createHash("sha256").update(text).digest("hex");
}

/** "3h 20m", "45m", "2h". */
export function hoursMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}
