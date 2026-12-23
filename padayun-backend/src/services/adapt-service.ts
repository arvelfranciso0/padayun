import { addDays, utcDate } from "../lib/calendar-date.js";
import { HttpError } from "../lib/http-error.js";
import { MINUTES_PER_NIGHT } from "../db/schema/index.js";
import type { AdaptRepository, AdaptationRow, PlanSectionRow, TopicTx } from "../repositories/adapt-repository.js";
import type { TopicRepository } from "../repositories/topic-repository.js";
import {
  type Change,
  type FutureSession,
  type Level,
  type PackedSession,
  type PlanFrame,
  adapt,
  dayWord,
  loads,
  nextStanding,
  nightsAfter,
  planShortBy,
  repack,
} from "../scheduler/adapt.js";
import { neededMinutes } from "../scheduler/schedule.js";
import { assertToday, hoursMinutes, sectionsKey } from "./plan-service.js";
import { DEADLINE_SLACK_DAYS } from "./topic-service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sessionNotFound = () =>
  new HttpError(404, "not_found", "We couldn’t find that session. The plan may have been rebuilt since.");
const topicNotFound = () => new HttpError(404, "not_found", "We couldn’t find that topic.");
const noPlan = () => new HttpError(404, "not_found", "There’s no plan for this topic yet. Build one first.");

/** The hard-tags the Feedback screen offers (§2). Anything else is refused, not stored. */
export const HARD_TAGS = ["Too much at once", "Wording in the handout", "No example", "Ran out of time"] as const;

const LEVEL_WORDS: Record<Level, string> = { lost_me: "Lost me", shaky: "Shaky", getting_it: "Getting it", solid: "Solid" };

/** An adaptation with the topic it's of, as the Adapted screen shows it. */
export type AdaptationView = AdaptationRow & { topicId: string; deadline: string };

export type Rating = { level: Level; hardTags: string[]; key: string; doneOn: string; today: string };

/** The two ways out when the plan doesn't fit (Won't fit, §2). Neither moves the deadline. */
export type Options = {
  fits: boolean;
  nightsLeft: number;
  minutesPerNight: number;
  /** Minutes of work left after today, and what the nights left hold at the current minutes. */
  needed: number;
  capacity: number;
  shortBy: number;
  /** More minutes a night: the least, in 5s, that fits everything, with its heaviest night. Null past 120. */
  raise: { minutesPerNight: number; heaviest: { on: string; minutes: number } | null } | null;
  /** Fewer sections: the least weighed in the exam first, until it fits. Null if no cut fits. */
  cut: {
    sections: { id: string; title: string; minutes: number; examWeight: number | null }[];
    minutesRecovered: number;
    /** The share of the exam cut, from the weights the material gave; `weightUnknown` when some didn't say. */
    examWeight: number;
    weightUnknown: boolean;
  } | null;
};

/**
 * The plan's answers: to a rating (feedback → adaptation) and to a plan
 * that no longer fits (Won't fit). Computed here, never on the phone
 * (§8c), each in one transaction with the topic locked.
 */
export function createAdaptService({
  adaptations,
  topics,
  now = () => new Date(),
}: {
  adaptations: AdaptRepository;
  topics: TopicRepository;
  now?: () => Date;
}) {
  async function ownedTopic(userId: string, topicId: string) {
    const row = UUID.test(topicId) ? await topics.findOwned(userId, topicId) : undefined;
    if (!row) throw topicNotFound();
    return row;
  }

  return {
    /**
     * Rates a finished session (finishing it too, if the phone's finish
     * hasn't arrived) and adapts the plan to it. `key` makes it safe to
     * send again: the same key gets the same adaptation back; a second
     * rating of the same session is refused, so a replayed queue or a
     * back gesture can't apply an adaptation twice (§8a, §8c).
     */
    async rate(userId: string, sessionId: string, rating: Rating): Promise<AdaptationView> {
      assertToday(rating.today, now());
      if (rating.doneOn > rating.today) {
        throw new HttpError(400, "invalid_request", "A session can’t be finished after today.");
      }
      const tags = [...new Set(rating.hardTags)];
      if (tags.some((t) => !(HARD_TAGS as readonly string[]).includes(t))) {
        throw new HttpError(400, "invalid_request", "Pick what was hard from the list.");
      }
      const owned = UUID.test(sessionId) ? await adaptations.findOwnedSession(userId, sessionId) : undefined;
      if (!owned) throw sessionNotFound();

      return adaptations.inTopic(owned.topicId, async (tx) => withTopic(tx, await rateIn(tx)));

      async function rateIn(tx: TopicTx): Promise<AdaptationRow> {
        const session = await tx.session(sessionId);
        if (!session) throw sessionNotFound();

        const prior = await tx.feedbackFor(sessionId);
        if (prior) {
          const replay = prior.key === rating.key && prior.adaptationId ? await tx.adaptation(prior.adaptationId) : undefined;
          if (replay) return replay;
          throw new HttpError(409, "already_rated", "You’ve rated this session already. The plan has adapted to it.");
        }

        if (!session.completedAt) {
          if (rating.doneOn > addDays(utcDate(now()), DEADLINE_SLACK_DAYS)) {
            throw new HttpError(400, "bad_today", "Your device’s date looks wrong. Check it’s set to today, then try again.");
          }
          if (rating.doneOn < session.on) {
            throw new HttpError(409, "session_not_yet", "This session is planned for a later night. It opens on its night.");
          }
          await tx.complete(session.id, rating.doneOn, now());
        }

        const plan = await tx.plan();
        if (!plan) throw sessionNotFound();
        const { conceptIds, label } = await tx.describe(session);
        const before = await tx.states(conceptIds);
        const after = new Map(conceptIds.map((id) => [id, nextStanding(before.get(id), rating.level)] as const));
        const fresh = nextStanding(undefined, rating.level);
        const held = [...before.values()].filter((s) => s.confidence === "getting_it" || s.confidence === "solid");

        const frame = frameOf(tx, plan.minutesPerNight, rating.today);
        const future = await tx.future(plan.id, rating.today);
        const result = adapt(frame, future, {
          session: { ...session, label, sectionTitle: session.sectionTitle },
          level: rating.level,
          streak: Math.max(fresh.shakyStreak, ...[...after.values()].map((s) => s.shakyStreak)),
          gap: after.size ? Math.min(...[...after.values()].map((s) => s.gapDays)) : fresh.gapDays,
          previousGap: held.length === before.size && held.length > 0 ? Math.min(...held.map((s) => s.gapDays)) : 0,
        });

        await tx.replaceFuture(plan.id, rating.today, result.sessions);
        await tx.saveStates(after, rating.doneOn, now());
        const row = await tx.insertAdaptation({
          planId: plan.id,
          cause: "feedback",
          headline: `${label}: ${LEVEL_WORDS[rating.level]}`,
          changes: result.changes,
          fits: result.fits,
          shortBy: result.shortBy,
          minutesBefore: plan.minutesPerNight,
          minutesAfter: plan.minutesPerNight,
          at: now(),
        });
        await tx.insertFeedback({ sessionId, key: rating.key, level: rating.level, hardTags: tags, adaptationId: row.id, at: now() });
        return row;
      }
    },

    async get(userId: string, id: string): Promise<AdaptationView> {
      const row = UUID.test(id) ? await adaptations.findOwnedAdaptation(userId, id) : undefined;
      if (!row) throw new HttpError(404, "not_found", "We couldn’t find that change to your plan.");
      return row;
    },

    /** What the nights left hold, and the two ways to make the work fit when it doesn't. */
    async options(userId: string, topicId: string, today: string): Promise<Options> {
      assertToday(today, now());
      await ownedTopic(userId, topicId);
      return adaptations.inTopic(topicId, async (tx) => {
        const plan = await tx.plan();
        if (!plan) throw noPlan();
        return optionsFor(frameOf(tx, plan.minutesPerNight, today), await tx.future(plan.id, today), await tx.keptSections());
      });
    },

    /**
     * Takes one of the Won't-fit options: more minutes a night (the
     * topic's setting changes with it), or the sections chosen cut (removed
     * as on the Analysis screen, so they can be restored). Then packs the
     * nights left again, pulling work into the room made.
     */
    async resolve(
      userId: string,
      topicId: string,
      today: string,
      choice: { option: "raise" } | { option: "cut"; sectionIds: string[] },
    ): Promise<AdaptationView> {
      assertToday(today, now());
      await ownedTopic(userId, topicId);
      return adaptations.inTopic(topicId, async (tx) => withTopic(tx, await resolveIn(tx)));

      async function resolveIn(tx: TopicTx): Promise<AdaptationRow> {
        const plan = await tx.plan();
        if (!plan) throw noPlan();
        const frame = frameOf(tx, plan.minutesPerNight, today);
        const future = await tx.future(plan.id, today);
        const kept = await tx.keptSections();

        if (choice.option === "raise") {
          const options = optionsFor(frame, future, kept);
          if (!options.raise) {
            throw new HttpError(409, "raise_not_enough", `Even ${MINUTES_PER_NIGHT.max} minutes a night is short. Cut sections instead. The deadline stays put.`);
          }
          const minutes = options.raise.minutesPerNight;
          const packed = repack({ ...frame, minutesPerNight: minutes }, future, "pull");
          await tx.setMinutes(plan.id, minutes);
          await tx.replaceFuture(plan.id, today, packed.sessions);
          const changes: Change[] = [
            { tag: "added", what: `${minutes - plan.minutesPerNight} more minutes a night, ${minutes} in all`, why: "Every section stays in. The exam date doesn’t move." },
            ...moves(future, packed.moved, frame.today),
          ];
          return tx.insertAdaptation({
            planId: plan.id,
            cause: "raise",
            headline: `${plan.minutesPerNight} → ${minutes} minutes a night`,
            changes,
            fits: packed.fits,
            shortBy: packed.shortBy,
            minutesBefore: plan.minutesPerNight,
            minutesAfter: minutes,
            at: now(),
          });
        }

        const ids = [...new Set(choice.sectionIds)];
        const byId = new Map(kept.map((s) => [s.id, s]));
        if (ids.length === 0 || ids.some((id) => !byId.has(id))) {
          throw new HttpError(400, "invalid_request", "Choose sections of this topic’s plan to cut.");
        }
        if (ids.length === kept.length) {
          throw new HttpError(409, "cut_everything", "That cuts every section. Keep at least one to study.");
        }
        const cut = new Set(ids);
        const recovered = future.filter((s) => cut.has(s.sectionId)).reduce((sum, s) => sum + s.minutes, 0);
        const left = future.filter((s) => !cut.has(s.sectionId));
        const packed = repack(frame, left, "pull");
        const keptAfter = kept.filter((s) => !cut.has(s.id));

        await tx.dropSections(ids);
        await tx.setPlanSections(plan.id, { sectionsKey: sectionsKey(keptAfter), neededMinutes: neededMinutes(keptAfter) });
        await tx.replaceFuture(plan.id, today, packed.sessions);
        const titles = ids.map((id) => byId.get(id)!.title);
        return tx.insertAdaptation({
          planId: plan.id,
          cause: "cut",
          headline: `Cut ${listOf(titles)}: ${hoursMinutes(recovered)} back`,
          changes: moves(left, packed.moved, frame.today),
          fits: packed.fits,
          shortBy: packed.shortBy,
          minutesBefore: plan.minutesPerNight,
          minutesAfter: plan.minutesPerNight,
          at: now(),
        });
      }
    },

    /** The topic's concepts last rated Shaky or Lost me, the worst first: its weak areas. */
    async weakAreas(userId: string, topicId: string) {
      await ownedTopic(userId, topicId);
      return adaptations.weakAreas(topicId);
    },
  };
}

const withTopic = (tx: TopicTx, row: AdaptationRow): AdaptationView => ({ ...row, topicId: tx.topic.id, deadline: tx.topic.deadline });

export type AdaptService = ReturnType<typeof createAdaptService>;

function frameOf(tx: TopicTx, minutesPerNight: number, today: string): PlanFrame {
  return { today, deadline: tx.topic.deadline, restWeekdays: tx.topic.restWeekdays, minutesPerNight };
}

function optionsFor(frame: PlanFrame, future: readonly FutureSession[], kept: readonly PlanSectionRow[]): Options {
  const nights = nightsAfter(frame);
  const needed = future.reduce((sum, s) => sum + s.minutes, 0);
  const shortBy = planShortBy(future, frame.minutesPerNight);
  const base = {
    nightsLeft: nights.length,
    minutesPerNight: frame.minutesPerNight,
    needed,
    capacity: nights.length * frame.minutesPerNight,
    shortBy,
  };
  if (shortBy === 0) return { ...base, fits: true, raise: null, cut: null };

  let raise: Options["raise"] = null;
  const step = MINUTES_PER_NIGHT.step;
  for (let m = Math.ceil((frame.minutesPerNight + 1) / step) * step; m <= MINUTES_PER_NIGHT.max; m += step) {
    const packed = repack({ ...frame, minutesPerNight: m }, future, "pull");
    if (packed.fits) {
      raise = { minutesPerNight: m, heaviest: packed.heaviest };
      break;
    }
  }

  // The least weighed first (a section whose weight the material didn't give comes after those it did),
  // the bigger first among equals, until what's left fits.
  const minutesOf = new Map<string, number>();
  for (const s of future) minutesOf.set(s.sectionId, (minutesOf.get(s.sectionId) ?? 0) + s.minutes);
  const candidates = kept
    .filter((s) => minutesOf.has(s.id))
    .sort((a, b) => (a.examWeight ?? 101) - (b.examWeight ?? 101) || minutesOf.get(b.id)! - minutesOf.get(a.id)!);
  let cut: Options["cut"] = null;
  const chosen = new Set<string>();
  for (const s of candidates) {
    if (chosen.size + 1 >= kept.length) break;
    chosen.add(s.id);
    if (repack(frame, future.filter((f) => !chosen.has(f.sectionId)), "pull").fits) {
      const sections = candidates.filter((c) => chosen.has(c.id));
      cut = {
        sections: sections.map((c) => ({ id: c.id, title: c.title, minutes: minutesOf.get(c.id)!, examWeight: c.examWeight })),
        minutesRecovered: sections.reduce((sum, c) => sum + minutesOf.get(c.id)!, 0),
        examWeight: sections.reduce((sum, c) => sum + (c.examWeight ?? 0), 0),
        weightUnknown: sections.some((c) => c.examWeight === null),
      };
      break;
    }
  }
  return { ...base, fits: false, raise, cut };
}

/** Sessions a repack moved: counted, earlier and later apart. */
function moves(before: readonly FutureSession[], moved: readonly PackedSession[], today: string): Change[] {
  const was = new Map(before.map((s) => [s.id, s.on]));
  const earlier = moved.filter((s) => s.id && s.on < was.get(s.id)!);
  const later = moved.filter((s) => s.id && s.on > was.get(s.id)!);
  const count = (n: number) => (n === 1 ? "1 session moves" : `${n} sessions move`);
  const changes: Change[] = [];
  if (earlier.length) {
    const first = earlier.map((s) => s.on).sort()[0]!;
    changes.push({ tag: "moved", what: `${count(earlier.length)} earlier, from ${dayWord(first, today)}`, why: "There’s room for them sooner now." });
  }
  if (later.length) changes.push({ tag: "pushed", what: `${count(later.length)} later`, why: "Their review keeps its spacing after the material it covers." });
  return changes;
}

function listOf(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
