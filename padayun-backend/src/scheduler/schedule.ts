/**
 * The scheduler (CLAUDE.md §2, "Scheduling rules"): turns the sections a
 * student kept into nights of study up to their deadline. Pure: no clock,
 * no database. The caller says which day is "today" and passes the kept
 * sections in reading order, so the same input always gives the same plan.
 *
 * The rules, as the spec states them:
 * - Total work is the sum of section estimates × 1.25, the review multiplier.
 * - Nights are every day from today up to the deadline that isn't a rest
 *   weekday. The deadline's own day is the exam, not a study night, and it
 *   never moves: a plan that doesn't fit is refused, never stretched.
 * - A night holds the student's minutes a night.
 *
 * And the choices made here, where the spec leaves room:
 * - Each section is learned in order, a concept or a few at a time, in
 *   sessions of at least LEARN_SESSION_MIN minutes.
 * - Each section then gets a Review, carrying its share of the extra 25%.
 *   Until the student rates it, the review goes FIRST_REVIEW_DAYS after the
 *   section is learned, as "Getting it" would place it.
 * - On a night, reviews that are due come first and new material after:
 *   recall before new material.
 * - A session too long for what is left of a night is split, and the rest
 *   goes on the next night. No piece is cut shorter than MIN_PIECE minutes;
 *   a session that would leave a stub that small finishes on its night, a
 *   few minutes over. A plan with no room to spare is the exception: it
 *   needs every minute, so it may have shorter pieces, and no night over.
 */

import { addDays } from "../lib/calendar-date.js";

/** Every section is learned once and reviewed: its estimate counts this many times (§2). */
export const REVIEW_MULTIPLIER = 1.25;

/** The shortest piece a session is cut into, and the shortest review. */
export const MIN_PIECE = 5;

/** The shortest Learn session a section is split into, when it has concepts enough. */
export const LEARN_SESSION_MIN = 10;

/** Days from learning a section to its first review: what "Getting it" asks for (§2). */
export const FIRST_REVIEW_DAYS = 3;

export type SessionType = "learn" | "review";

/**
 * A kept section, as analysis found it. `conceptCount` 0 means analysis
 * found no concepts in it.
 *
 * Planning again after some of it is learned: `conceptOffset` is the first
 * concept still to learn (the count and minutes are then what's left), and
 * `reviewOnly` marks a section learned already, so only its review is
 * planned, due from the first night. Its minutes stay the whole estimate,
 * which sizes the review.
 */
export type PlanSection = {
  id: string;
  estimatedMinutes: number;
  conceptCount: number;
  conceptOffset?: number;
  reviewOnly?: boolean;
};

export type PlanInput = {
  /** The student's today: the first night the plan may use. */
  from: string;
  deadline: string;
  /** Weekdays off, 0 = Sunday. */
  restWeekdays: readonly number[];
  minutesPerNight: number;
  /** The kept sections, in the order they're read: material by material, section by section. */
  sections: readonly PlanSection[];
};

/**
 * One session on one night. A Learn session covers concepts `firstConcept`
 * to `lastConcept` (indexes into the section's concepts, in order), or the
 * whole section when it has none; a Review covers the whole section.
 * `part` of `parts` says where a session split across nights is.
 */
export type PlannedSession = {
  on: string;
  type: SessionType;
  sectionId: string;
  minutes: number;
  part: number;
  parts: number;
  firstConcept: number | null;
  lastConcept: number | null;
  /** A review's due date: packing the plan again may move it later, never earlier. Null for new material. */
  notBefore: string | null;
};

export type Schedule =
  | { ok: true; nights: string[]; needed: number; capacity: number; sessions: PlannedSession[] }
  | {
      ok: false;
      /** `wont_fit`: more work than nights × minutes. The other two: nothing to plan, or no night left to plan it on. */
      reason: "wont_fit" | "no_nights" | "nothing_to_plan";
      nights: string[];
      needed: number;
      capacity: number;
    };

/** The study nights from `from` up to the deadline: every day before it that isn't a rest weekday. */
export function studyNights(from: string, deadline: string, restWeekdays: readonly number[]): string[] {
  const nights: string[] = [];
  for (let day = from; day < deadline; day = addDays(day, 1)) {
    if (!restWeekdays.includes(weekday(day))) nights.push(day);
  }
  return nights;
}

/** Total work for these sections, review included, in minutes (§2). A section learned already counts only its review. */
export function neededMinutes(sections: readonly PlanSection[]): number {
  const all = sections.reduce((sum, s) => sum + s.estimatedMinutes, 0);
  const learned = sections.reduce((sum, s) => sum + (s.reviewOnly ? s.estimatedMinutes : 0), 0);
  return Math.round(all * REVIEW_MULTIPLIER) - learned;
}

export function schedule(input: PlanInput): Schedule {
  const nights = studyNights(input.from, input.deadline, input.restWeekdays);
  const needed = neededMinutes(input.sections);
  const capacity = nights.length * input.minutesPerNight;
  const refuse = (reason: "wont_fit" | "no_nights" | "nothing_to_plan") => ({ ok: false as const, reason, nights, needed, capacity });

  if (input.sections.length === 0) return refuse("nothing_to_plan");
  if (nights.length === 0) return refuse("no_nights");
  if (needed > capacity) return refuse("wont_fit");

  // Whole pieces first. Only when the plan has no room to spare can the
  // few minutes that leaves unused on a night be needed elsewhere; then it
  // is packed again with no minimum piece. That wastes no room, so new
  // material fills every night until it is all placed, and what is left
  // after it is exactly the reviews' minutes: everything fits, and no
  // night goes over.
  const whole = pack(input, nights, needed, MIN_PIECE);
  const sessions = whole.fits ? whole.sessions : pack(input, nights, needed, 1).sessions;
  return { ok: true, nights, needed, capacity, sessions };
}

/**
 * Packs the sections onto the nights, cutting no piece shorter than
 * `minPiece`. `fits` says every minute found a night and no night went
 * more than a stub over.
 */
function pack(input: PlanInput, nights: string[], needed: number, minPiece: number) {
  const learn = learnItems(input.sections);
  const reviews = reviewItems(input.sections, needed);
  const packer = new Packer(nights, input.minutesPerNight, minPiece);
  // A section learned already is due for review from the first night.
  for (const review of reviews) {
    if (input.sections[review.sectionIndex]!.reviewOnly) {
      review.learnedOn = 0;
      review.due = 0;
      review.dueOn = nights[0]!;
    }
  }

  // Night by night: what's due for review first, then new material in order.
  let next = 0;
  for (let night = 0; night < nights.length; night++) {
    for (const review of reviews.filter((r) => r.due !== undefined && r.due <= night && r.left > 0)) {
      packer.place(review, night);
    }
    while (next < learn.length) {
      const item = learn[next]!;
      packer.place(item, night);
      if (item.left > 0) break; // This night is full.
      next += 1;
      if (item.lastOfSection) {
        const review = reviews.find((r) => r.sectionIndex === item.sectionIndex);
        if (review) {
          review.learnedOn = night;
          review.dueOn = addDays(nights[night]!, FIRST_REVIEW_DAYS);
          review.due = firstNightFrom(nights, review.dueOn);
        }
      }
    }
  }

  // Reviews still to place: those due past the last night, and any the
  // nights' small leftovers couldn't take in whole pieces. Never ahead of
  // learning their section: from the night they're due, or failing that
  // the night after it was learned, and back no further than that night.
  const lastNight = nights.length - 1;
  for (const review of reviews) {
    const earliest = review.learnedOn ?? lastNight;
    packer.fillAnywhere(review, review.due ?? Math.min(earliest + 1, lastNight), earliest);
  }

  const complete = [...learn, ...reviews].every((item) => item.left === 0);
  return { sessions: packer.sessions(learn, reviews), fits: complete && packer.withinNights() };
}

type Item = {
  type: SessionType;
  sectionIndex: number;
  sectionId: string;
  minutes: number;
  left: number;
  firstConcept: number | null;
  lastConcept: number | null;
  /** Night index each piece went on, with its minutes. */
  pieces: { night: number; minutes: number }[];
};
type LearnItem = Item & { type: "learn"; lastOfSection: boolean };
type ReviewItem = Item & { type: "review"; due?: number | undefined; dueOn?: string; learnedOn?: number };

/**
 * Each section as Learn sessions: as many as it has concepts, but none
 * shorter than LEARN_SESSION_MIN, so a short section with many concepts
 * takes them a few at a time. Concepts and minutes are shared out evenly,
 * the first sessions taking any remainder.
 */
function learnItems(sections: readonly PlanSection[]): LearnItem[] {
  return sections.flatMap((section, sectionIndex) => {
    if (section.reviewOnly) return [];
    const concepts = section.conceptCount;
    const count = Math.max(1, Math.min(Math.max(concepts, 1), Math.floor(section.estimatedMinutes / LEARN_SESSION_MIN)));
    const minutes = shareOut(section.estimatedMinutes, count);
    const conceptShares = concepts > 0 ? shareOut(concepts, count) : [];
    let firstConcept = section.conceptOffset ?? 0;
    return minutes.map((m, i): LearnItem => {
      const span = conceptShares[i] ?? 0;
      const item: LearnItem = {
        type: "learn",
        sectionIndex,
        sectionId: section.id,
        minutes: m,
        left: m,
        firstConcept: concepts > 0 ? firstConcept : null,
        lastConcept: concepts > 0 ? firstConcept + span - 1 : null,
        pieces: [],
        lastOfSection: i === count - 1,
      };
      firstConcept += span;
      return item;
    });
  });
}

/**
 * One Review per section, sharing the extra work (`needed` less the
 * estimates) in proportion to each section's estimate, so the plan's
 * minutes add up to `needed` exactly. A share under MIN_PIECE joins the
 * next section's review (the last one's joins the one before), so no
 * review is a two-minute stub.
 */
function reviewItems(sections: readonly PlanSection[], needed: number): ReviewItem[] {
  const learnTotal = sections.reduce((sum, s) => sum + (s.reviewOnly ? 0 : s.estimatedMinutes), 0);
  const shares = shareByWeight(
    needed - learnTotal,
    sections.map((s) => s.estimatedMinutes),
  );

  for (let i = 0; i < shares.length - 1; i++) {
    if (shares[i]! < MIN_PIECE) {
      shares[i + 1]! += shares[i]!;
      shares[i] = 0;
    }
  }
  const last = shares.length - 1;
  if (shares[last]! > 0 && shares[last]! < MIN_PIECE) {
    const before = shares.slice(0, last).findLastIndex((s) => s > 0);
    if (before >= 0) {
      shares[before]! += shares[last]!;
      shares[last] = 0;
    }
  }

  return sections.flatMap((section, sectionIndex) => {
    const minutes = shares[sectionIndex]!;
    if (minutes === 0) return [];
    const item: ReviewItem = {
      type: "review",
      sectionIndex,
      sectionId: section.id,
      minutes,
      left: minutes,
      firstConcept: null,
      lastConcept: null,
      pieces: [],
    };
    return [item];
  });
}

/** Fills nights up to their minutes, and turns what went where into sessions. */
class Packer {
  private readonly used: number[];

  constructor(
    private readonly nights: string[],
    private readonly perNight: number,
    private readonly minPiece: number,
  ) {
    this.used = nights.map(() => 0);
  }

  /** No night more than a stub over its minutes. */
  withinNights(): boolean {
    return this.used.every((used) => used < this.perNight + this.minPiece);
  }

  /**
   * Puts as much of `item` on `night` as goes in whole pieces: all of it
   * when it fits, or would fit but for a stub under the minimum piece
   * (finishing a few minutes over); otherwise what the night has room for,
   * if that is a piece's worth. Nothing, on a night that's full.
   */
  place(item: Item, night: number) {
    const room = this.perNight - this.used[night]!;
    if (room <= 0 || item.left === 0) return;
    const take = item.left < room + this.minPiece ? item.left : room >= this.minPiece ? room : 0;
    this.put(item, night, take);
  }

  /**
   * Puts what is left of `item` into any room: on nights from `from` on,
   * then back from `from` as far as `earliest`, and failing all of those,
   * on the least loaded of them. Only reached for minutes the nights'
   * leftovers (each under the minimum piece) couldn't take as whole pieces.
   */
  fillAnywhere(item: Item, from: number, earliest: number) {
    const last = this.nights.length - 1;
    const order = [
      ...Array.from({ length: last - from + 1 }, (_, i) => from + i),
      ...Array.from({ length: from - earliest }, (_, i) => from - 1 - i),
    ];
    for (const night of order) {
      if (item.left === 0) return;
      const room = this.perNight - this.used[night]!;
      if (room > 0) this.put(item, night, Math.min(room, item.left));
    }
    if (item.left > 0) {
      const lightest = order.reduce((best, night) => (this.used[night]! < this.used[best]! ? night : best), order[0]!);
      this.put(item, lightest, item.left);
    }
  }

  private put(item: Item, night: number, minutes: number) {
    if (minutes <= 0) return;
    const last = item.pieces.at(-1);
    if (last?.night === night) last.minutes += minutes;
    else item.pieces.push({ night, minutes });
    item.left -= minutes;
    this.used[night]! += minutes;
  }

  /** Every piece as a session, night by night: reviews first, then new material, each in reading order. */
  sessions(learn: readonly Item[], reviews: readonly Item[]): PlannedSession[] {
    const all = [...reviews, ...learn].flatMap((item, order) =>
      item.pieces.map((piece, i) => ({
        night: piece.night,
        order,
        session: {
          on: this.nights[piece.night]!,
          type: item.type,
          sectionId: item.sectionId,
          minutes: piece.minutes,
          part: i + 1,
          parts: item.pieces.length,
          firstConcept: item.firstConcept,
          lastConcept: item.lastConcept,
          notBefore: item.type === "review" ? reviewNotBefore(item as ReviewItem, this.nights[item.pieces[0]!.night]!) : null,
        },
      })),
    );
    return all.sort((a, b) => a.night - b.night || a.order - b.order).map((s) => s.session);
  }
}

/**
 * A review's due date, or the night it went on when that's earlier (the
 * plan was tight, and it was fitted where there was room): packing again
 * must never move a review that nothing else moved.
 */
function reviewNotBefore(review: ReviewItem, firstNight: string): string {
  return review.dueOn !== undefined && review.dueOn < firstNight ? review.dueOn : firstNight;
}

/** `total` split into `count` whole shares as even as they go, the first ones taking the remainder. */
function shareOut(total: number, count: number): number[] {
  const base = Math.floor(total / count);
  return Array.from({ length: count }, (_, i) => base + (i < total % count ? 1 : 0));
}

/** `total` split in proportion to `weights`, in whole minutes that add up to `total` (largest remainder). */
function shareByWeight(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (total * w) / sum);
  const shares = exact.map(Math.floor);
  let left = total - shares.reduce((a, b) => a + b, 0);
  const byRemainder = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    shares[i]! += 1;
    left -= 1;
  }
  return shares;
}

/** The index of the first night on or after `date`, or undefined when there's none before the deadline. */
function firstNightFrom(nights: readonly string[], date: string): number | undefined {
  const index = nights.findIndex((n) => n >= date);
  return index === -1 ? undefined : index;
}

/** 0 = Sunday. */
function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}
