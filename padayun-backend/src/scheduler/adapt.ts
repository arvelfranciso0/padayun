/**
 * The plan's answer to a rating (CLAUDE.md §2): what moves, what's pushed
 * and what's added, each with a reason in plain words. Pure, like the
 * scheduler: no clock, no database.
 *
 * The rules, from the confidence table:
 * - Lost me: relearn it tomorrow, before anything new.
 * - Shaky: a short extra practice tomorrow. Shaky twice in a row: recall
 *   comes before new material, so the section's coming review becomes that
 *   practice, first thing tomorrow (or a practice is added there).
 * - Getting it: reviewed in 3 days. Solid: in 6. While the ratings hold up
 *   the gap grows: a "Getting it" at a 4-day gap moves to 6.
 *
 * Then the nights from tomorrow are packed again, keeping what was there
 * where it was unless it has to move: later, never earlier, new material
 * in order, a review never ahead of learning its section. When a night
 * would overflow, the work is pushed to later nights; when the nights run
 * out, a few extra minutes a night absorb it (the trade the plan is allowed
 * to make on its own); and when even that isn't enough, the plan says it
 * doesn't fit, and the student chooses (Won't fit). Never the deadline.
 * Tonight is never touched: it's the night the student is in.
 */

import { addDays } from "../lib/calendar-date.js";
import { MIN_PIECE, studyNights } from "./schedule.js";

export type Level = "lost_me" | "shaky" | "getting_it" | "solid";
export type Kind = "learn" | "practice" | "review";

/** Where a concept stands: its last rating, Shaky-or-worse ratings in a row, and the gap to its next review. */
export type Standing = { confidence: Level; shakyStreak: number; gapDays: number };

/** The gap never grows past this: three weeks between looks. */
export const MAX_GAP_DAYS = 21;

/** A concept's standing after a rating (§2's table, with the gap growing while the ratings hold up). */
export function nextStanding(previous: Standing | undefined, level: Level): Standing {
  const held = previous?.confidence === "getting_it" || previous?.confidence === "solid";
  const before = held ? previous!.gapDays : 0;
  switch (level) {
    case "lost_me":
    case "shaky":
      return { confidence: level, shakyStreak: (previous?.shakyStreak ?? 0) + 1, gapDays: 0 };
    case "getting_it":
      return { confidence: level, shakyStreak: 0, gapDays: Math.min(MAX_GAP_DAYS, Math.max(3, Math.round(before * 1.5))) };
    case "solid":
      return { confidence: level, shakyStreak: 0, gapDays: Math.min(MAX_GAP_DAYS, Math.max(6, before * 2)) };
  }
}

/** A session still to come, as the plan holds it. `label` is what the app calls it: concept names, or the section's title. */
export type FutureSession = {
  id: string;
  on: string;
  type: Kind;
  sectionId: string;
  sectionTitle: string;
  label: string;
  minutes: number;
  part: number;
  parts: number;
  firstConcept: number | null;
  lastConcept: number | null;
  notBefore: string | null;
};

/** A session after packing: `id` null for one this adaptation adds. */
export type PackedSession = Omit<FutureSession, "id"> & { id: string | null };

export type Change = { tag: "moved" | "pushed" | "added"; what: string; why: string };

export type PlanFrame = {
  /** The student's today. Only nights after it are packed. */
  today: string;
  deadline: string;
  restWeekdays: readonly number[];
  minutesPerNight: number;
};

export type Rated = {
  session: Omit<FutureSession, "id" | "on" | "notBefore">;
  level: Level;
  /** Shaky-or-worse in a row, this rating included: the most among the session's concepts. */
  streak: number;
  /** Days to the next review, as this rating sets it: the least among the session's concepts. */
  gap: number;
  /** That gap before this rating, when the ratings were holding up (0 otherwise): for "it was at 4 days". */
  previousGap: number;
};

export type Adapted = { sessions: PackedSession[]; changes: Change[]; fits: boolean; shortBy: number };

export const SHAKY_TWICE = "Shaky twice in a row, so recall comes before new material.";
export const MADE_ROOM = "Pushed back to make room. The exam date doesn't move.";
export const ABSORBED = "Absorbs the reordering without touching the deadline.";
/** The same overflow when the extra minutes can't hold it all: said plainly, not as if it were absorbed (§2, honesty). */
export const OVERFLOWED = "More than the nights left can hold. Choose how to make it fit: the deadline doesn't move.";

/** The changes a rating makes to the nights after today. `future` is every undone session on them, in plan order. */
export function adapt(frame: PlanFrame, future: readonly FutureSession[], rated: Rated): Adapted {
  const nights = nightsAfter(frame);
  const items: Item[] = future.map((f, order) => ({ ...f, rank: rankOf(f.type), order, from: f.on }));
  if (nights.length === 0) return { sessions: strip(items), changes: [], fits: true, shortBy: 0 };

  const tomorrow = nights[0]!;
  const s = rated.session;
  const ruled: Ruled[] = [];
  let order = items.length;
  const add = (item: Omit<Item, "order" | "from" | "id" | "part" | "parts" | "sectionId" | "sectionTitle">) => {
    const full: Item = { ...item, id: null, part: 1, parts: 1, sectionId: s.sectionId, sectionTitle: s.sectionTitle, order: order++, from: item.on };
    items.push(full);
    return full;
  };
  // The section's work still ahead: its review waits for its new material.
  const learning = items.some((i) => i.type === "learn" && i.sectionId === s.sectionId);
  const review = learning ? undefined : items.find((i) => i.type === "review" && i.sectionId === s.sectionId);
  const practice = (rank: number) =>
    add({
      on: tomorrow,
      type: "practice",
      label: s.label,
      minutes: Math.min(frame.minutesPerNight, practiceMinutes(s.minutes)),
      firstConcept: s.firstConcept,
      lastConcept: s.lastConcept,
      notBefore: tomorrow,
      rank,
    });

  if (rated.level === "lost_me") {
    const item = add({
      on: tomorrow,
      type: "learn",
      label: s.label,
      minutes: Math.min(s.minutes, frame.minutesPerNight),
      firstConcept: s.firstConcept,
      lastConcept: s.lastConcept,
      notBefore: tomorrow,
      rank: FRONT,
    });
    ruled.push({ item, tag: "added", what: (on) => `Relearn ${s.label}, ${dayWord(on, frame.today)}`, why: "Lost me, so it comes back before anything new." });
  } else if (rated.level === "shaky" && rated.streak >= 2) {
    if (review) {
      review.type = "practice";
      review.on = tomorrow;
      review.notBefore = tomorrow;
      review.rank = FRONT;
      ruled.push({ item: review, tag: "moved", what: (on) => `${review.sectionTitle} becomes a practice session ${dayWord(on, frame.today)}`, why: SHAKY_TWICE });
    } else {
      ruled.push({ item: practice(FRONT), tag: "added", what: (on) => `Practice on ${s.label}, ${dayWord(on, frame.today)}`, why: SHAKY_TWICE });
    }
  } else if (rated.level === "shaky") {
    ruled.push({
      item: practice(rankOf("practice")),
      tag: "added",
      what: (on) => `Extra practice on ${s.label}, ${dayWord(on, frame.today)}`,
      why: "Shaky, so a short practice comes before its review.",
    });
  } else {
    const target = addDays(frame.today, rated.gap);
    const why =
      rated.previousGap > 0 && rated.gap > rated.previousGap
        ? `It was at ${rated.previousGap} days; a ${rated.gap}-day gap holds it better.`
        : rated.level === "solid"
          ? `Solid, so it can wait ${rated.gap} days.`
          : `Getting it, so it's reviewed in ${rated.gap} days.`;
    if (review) {
      const on = nightFrom(nights, target) ?? nights.at(-1)!;
      review.on = on;
      review.notBefore = on;
      // Tagged once packing has said where it lands: later is PUSHED, earlier MOVED, the same night no change.
      ruled.push({ item: review, what: (d) => `${review.sectionTitle} review moves to ${dayWord(d, frame.today)}`, why });
    } else if (!learning) {
      // Nothing of the section left to review: the rating sets its next look, if one falls before the exam.
      const on = nightFrom(nights, target);
      if (on !== undefined) {
        const item = add({
          on,
          type: "review",
          label: s.sectionTitle,
          minutes: Math.min(frame.minutesPerNight, s.type === "review" ? s.minutes : reviewMinutes(s.minutes)),
          firstConcept: null,
          lastConcept: null,
          notBefore: on,
          rank: rankOf("review"),
        });
        ruled.push({ item, tag: "added", what: (d) => `Another ${s.sectionTitle} review, ${dayWord(d, frame.today)}`, why });
      }
    }
  }

  const packed = pack(items, nights, frame.minutesPerNight, "push");
  const changes: Change[] = [];
  for (const r of ruled) {
    const on = packed.night.get(r.item)!;
    const tag = r.tag ?? (on > r.item.from ? "pushed" : on < r.item.from ? "moved" : undefined);
    if (tag) changes.push({ tag, what: r.what(on), why: r.why });
  }
  changes.push(...pushedChanges(items, ruled, packed.night, frame.today));
  const extra = extraMinutes(loads(future), packed.sessions, frame.minutesPerNight);
  if (extra) {
    changes.push({
      tag: "added",
      what: `${extra.minutes} extra ${extra.minutes === 1 ? "minute" : "minutes"} a night until ${dayWord(extra.until, frame.today, false)}`,
      why: packed.shortBy === 0 ? ABSORBED : OVERFLOWED,
    });
  }

  return { sessions: packed.sessions, changes, fits: packed.shortBy === 0, shortBy: packed.shortBy };
}

/**
 * Packs the sessions after today again with nothing rated: to see whether a
 * plan fits, and how it would with more minutes a night or fewer sections.
 * `pull` lets work move earlier where there's room (never ahead of a
 * review's spacing, or of the material before it); `push` keeps it where it
 * is unless it has to move.
 */
export function repack(frame: PlanFrame, future: readonly FutureSession[], mode: "push" | "pull") {
  const nights = nightsAfter(frame);
  const items: Item[] = future.map((f, order) => ({ ...f, rank: rankOf(f.type), order, from: f.on }));
  if (nights.length === 0) return { sessions: strip(items), fits: true, shortBy: 0, heaviest: null, moved: [] as PackedSession[] };
  const packed = pack(items, nights, frame.minutesPerNight, mode);
  let heaviest: { on: string; minutes: number } | null = null;
  for (const [on, minutes] of loads(packed.sessions)) if (heaviest === null || minutes > heaviest.minutes) heaviest = { on, minutes };
  const moved = packed.sessions.filter((p, i) => p.on !== packed.from[i]);
  return { sessions: packed.sessions, fits: packed.shortBy === 0, shortBy: packed.shortBy, heaviest, moved };
}

/**
 * How far the plan's nights are over what they may hold: the work the
 * adapter piled on the last night when there was nowhere else. 0 when the
 * plan fits.
 */
export function planShortBy(sessions: readonly { on: string; minutes: number; completedAt?: Date | null }[], minutesPerNight: number): number {
  const limit = minutesPerNight + absorbMinutes(minutesPerNight);
  let over = 0;
  for (const minutes of loads(sessions.filter((s) => !s.completedAt)).values()) over += Math.max(0, minutes - limit);
  return over;
}

/** How far over its minutes a night may go once the nights run out: a stub's worth, or a tenth of a night. */
export function absorbMinutes(minutesPerNight: number): number {
  return Math.max(MIN_PIECE - 1, Math.ceil(minutesPerNight / 10));
}

/** The study nights after today, up to the night before the deadline. */
export function nightsAfter(frame: PlanFrame): string[] {
  return studyNights(addDays(frame.today, 1), frame.deadline, frame.restWeekdays);
}

/** Minutes per night: what the plan holds on each. */
export function loads(sessions: readonly { on: string; minutes: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sessions) out.set(s.on, (out.get(s.on) ?? 0) + s.minutes);
  return out;
}

/** A short practice: half the session, in 5s, 5 to 20 minutes. */
export function practiceMinutes(sessionMinutes: number): number {
  return Math.min(20, Math.max(MIN_PIECE, Math.round(sessionMinutes / 2 / 5) * 5));
}

/** A review of what one session covered: a quarter of it, as the plan's reviews are sized. */
function reviewMinutes(sessionMinutes: number): number {
  return Math.max(MIN_PIECE, Math.round(sessionMinutes / 4 / 5) * 5);
}

// ——— Packing ———

/**
 * Night order: what a rating put first, then due reviews, the night's extra
 * practice, then new material, which is what gets pushed when a night is full.
 */
const FRONT = 0;
const rankOf = (type: Kind) => (type === "review" ? 1 : type === "practice" ? 2 : 3);

type Item = PackedSession & { rank: number; order: number; from: string };
type Ruled = { item: Item; tag?: Change["tag"]; what: (on: string) => string; why: string };

/**
 * Places each session on the first night it may go that has room: a night
 * holds its minutes and a stub over (as the scheduler leaves it). Only when
 * that leaves work with nowhere to go are the absorb minutes tried. What
 * fits nowhere goes on the last night, and `shortBy` says by how much.
 */
function pack(items: readonly Item[], nights: readonly string[], minutesPerNight: number, mode: "push" | "pull") {
  const tight = place(items, nights, minutesPerNight + MIN_PIECE - 1, mode);
  if (tight.shortBy === 0 || absorbMinutes(minutesPerNight) <= MIN_PIECE - 1) return tight;
  return place(items, nights, minutesPerNight + absorbMinutes(minutesPerNight), mode);
}

function place(items: readonly Item[], nights: readonly string[], limit: number, mode: "push" | "pull") {
  const sequence = [...items].sort((a, b) => cmp(a.on, b.on) || a.rank - b.rank || a.order - b.order);
  const load = new Map<string, number>();
  const night = new Map<Item, string>();
  const placed: Item[] = [];
  let overflow = false;

  // A section's new material: how much is left to place, and where its last piece was before and after.
  const learnLeft = new Map<string, number>();
  const learnWas = new Map<string, string>();
  for (const i of sequence) {
    if (i.type !== "learn") continue;
    learnLeft.set(i.sectionId, (learnLeft.get(i.sectionId) ?? 0) + 1);
    if (i.id !== null) learnWas.set(i.sectionId, maxDate(i.from, learnWas.get(i.sectionId)));
  }
  const learnIs = new Map<string, string>();
  const waiting = new Map<string, Item[]>();
  let lastLearn: string | undefined;

  const put = (item: Item, earliest: string) => {
    let on = nights.find((n) => n >= earliest && (load.get(n) ?? 0) + item.minutes <= limit);
    // A session bigger than a night gets a night of its own.
    if (on === undefined && item.minutes > limit) on = nights.find((n) => n >= earliest && !load.get(n));
    if (on === undefined) {
      on = nights.at(-1)!;
      overflow = true;
    }
    load.set(on, (load.get(on) ?? 0) + item.minutes);
    night.set(item, on);
    placed.push(item);
  };
  const base = (item: Item) => {
    const start = mode === "push" ? item.on : nights[0]!;
    return maxDate(start, item.notBefore);
  };
  // A review comes after its section's new material, and as far after it as it was: moving the
  // material later moves the review with it.
  const reviewEarliest = (item: Item) => {
    const is = learnIs.get(item.sectionId);
    if (is === undefined) return base(item);
    const was = learnWas.get(item.sectionId);
    const shifted = was !== undefined && is > was ? addDays(item.from, daysBetween(was, is)) : undefined;
    return maxDate(maxDate(base(item), addDays(is, 1)), shifted);
  };

  for (const item of sequence) {
    if (item.type === "learn") {
      put(item, maxDate(base(item), lastLearn));
      lastLearn = night.get(item);
      learnIs.set(item.sectionId, maxDate(lastLearn!, learnIs.get(item.sectionId)));
      const left = learnLeft.get(item.sectionId)! - 1;
      learnLeft.set(item.sectionId, left);
      if (left === 0) {
        for (const w of waiting.get(item.sectionId) ?? []) put(w, reviewEarliest(w));
        waiting.delete(item.sectionId);
      }
    } else if (item.type === "review" && (learnLeft.get(item.sectionId) ?? 0) > 0) {
      waiting.set(item.sectionId, [...(waiting.get(item.sectionId) ?? []), item]);
    } else {
      put(item, item.type === "review" ? reviewEarliest(item) : base(item));
    }
  }

  const last = nights.at(-1)!;
  const shortBy = overflow ? Math.max(0, (load.get(last) ?? 0) - limit) : 0;
  const ordered = [...placed].sort((a, b) => cmp(night.get(a)!, night.get(b)!) || a.rank - b.rank || placed.indexOf(a) - placed.indexOf(b));
  return {
    sessions: ordered.map((i) => ({ ...strip([i])[0]!, on: night.get(i)! })),
    from: ordered.map((i) => i.from),
    night,
    shortBy,
  };
}

function strip(items: readonly Item[]): PackedSession[] {
  return items.map(({ rank: _rank, order: _order, from: _from, ...session }) => session);
}

/** Sessions nothing asked to move, moved to make room: named when there are few, counted when there are many. */
function pushedChanges(items: readonly Item[], ruled: readonly Ruled[], night: ReadonlyMap<Item, string>, today: string): Change[] {
  const touched = new Set(ruled.map((r) => r.item));
  const pushed = items.filter((i) => !touched.has(i) && night.get(i)! > i.from);
  if (pushed.length === 0) return [];
  if (pushed.length <= 2) {
    return pushed.map((i) => ({ tag: "pushed", what: `${i.label} moves to ${dayWord(night.get(i)!, today)}`, why: MADE_ROOM }));
  }
  const lastOn = pushed.map((i) => night.get(i)!).sort().at(-1)!;
  return [{ tag: "pushed", what: `${pushed.length} sessions move a night or more later, the last to ${dayWord(lastOn, today)}`, why: MADE_ROOM }];
}

/** Nights now over their minutes that weren't before: how far over, and until when. */
function extraMinutes(before: ReadonlyMap<string, number>, after: readonly PackedSession[], minutesPerNight: number) {
  let minutes = 0;
  let until: string | undefined;
  for (const [on, load] of loads(after)) {
    const over = load - Math.max(minutesPerNight, before.get(on) ?? 0);
    if (over > 0 && load > minutesPerNight) {
      minutes = Math.max(minutes, load - minutesPerNight);
      if (until === undefined || on > until) until = on;
    }
  }
  return until === undefined ? undefined : { minutes, until };
}

// ——— Dates ———

function nightFrom(nights: readonly string[], date: string): string | undefined {
  return nights.find((n) => n >= date);
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function maxDate(a: string, b: string | null | undefined): string {
  return b != null && b > a ? b : a;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "tomorrow", or "Fri 4 Sep": the words the app shows for a night. */
export function dayWord(on: string, today: string, relative = true): string {
  if (relative && on === addDays(today, 1)) return "tomorrow";
  const d = new Date(`${on}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
