import { describe, expect, it } from "vitest";

import { addDays } from "../src/lib/calendar-date.js";
import {
  FIRST_REVIEW_DAYS,
  MIN_PIECE,
  type PlanInput,
  type PlanSection,
  type PlannedSession,
  neededMinutes,
  schedule,
  studyNights,
} from "../src/scheduler/schedule.js";

// Mon 4 Jan 2027. Sundays are 2027-01-03, -10, -17.
const MONDAY = "2027-01-04";

const sec = (id: string, estimatedMinutes: number, conceptCount = 3): PlanSection => ({ id, estimatedMinutes, conceptCount });

function plan(input: Partial<PlanInput> & Pick<PlanInput, "sections">) {
  const result = schedule({ from: MONDAY, deadline: "2027-01-18", restWeekdays: [0], minutesPerNight: 40, ...input });
  if (!result.ok) throw new Error(`expected a plan, got ${result.reason}`);
  return result;
}

const minutesOn = (sessions: PlannedSession[], night: string) =>
  sessions.filter((s) => s.on === night).reduce((sum, s) => sum + s.minutes, 0);

describe("study nights", () => {
  it("counts every day before the deadline that isn't a rest day, from today", () => {
    // Mon 4 to Sat 9: six nights; Sunday off; the deadline Monday is the exam.
    expect(studyNights(MONDAY, "2027-01-11", [0])).toEqual([
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
      "2027-01-07",
      "2027-01-08",
      "2027-01-09",
    ]);
    expect(studyNights(MONDAY, "2027-01-11", [])).toHaveLength(7);
    expect(studyNights(MONDAY, "2027-01-11", [0, 6])).toHaveLength(5);
  });

  it("has none on or after the deadline", () => {
    expect(studyNights(MONDAY, MONDAY, [])).toEqual([]);
    expect(studyNights(MONDAY, "2027-01-01", [])).toEqual([]);
  });
});

describe("the plan", () => {
  it("is the sections' work × 1.25, every minute of it on a night", () => {
    const result = plan({ sections: [sec("a", 60), sec("b", 45), sec("c", 30)] });

    expect(result.needed).toBe(Math.round(135 * 1.25));
    expect(result.sessions.reduce((sum, s) => sum + s.minutes, 0)).toBe(result.needed);
    expect(result.capacity).toBe(12 * 40);
  });

  it("never plans a rest day or the deadline's own day", () => {
    const result = plan({ sections: [sec("a", 180), sec("b", 180)], deadline: "2027-01-18" });

    const days = new Set(result.sessions.map((s) => s.on));
    expect([...days].some((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0)).toBe(false);
    expect([...days].every((d) => d >= MONDAY && d < "2027-01-18")).toBe(true);
  });

  it("learns the sections in reading order, and a section's concepts in order", () => {
    const result = plan({ sections: [sec("a", 60, 4), sec("b", 40, 2)] });
    // Each session once (a session split over two nights shows as its parts).
    const learn = result.sessions.filter((s) => s.type === "learn" && s.part === 1);

    expect(learn.map((s) => s.sectionId)).toEqual(["a", "a", "a", "a", "b", "b"]);
    expect(learn.slice(0, 4).map((s) => [s.firstConcept, s.lastConcept])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
  });

  it("takes a short section's concepts a few at a time, never in sessions under 10 minutes", () => {
    const result = plan({ sections: [sec("a", 25, 5)] });
    const learn = result.sessions.filter((s) => s.type === "learn");

    // 25 minutes allows two sessions: concepts 0–2 and 3–4.
    expect(learn.map((s) => [s.minutes, s.firstConcept, s.lastConcept])).toEqual([
      [13, 0, 2],
      [12, 3, 4],
    ]);
  });

  it("learns a section analysis found no concepts in as one whole session", () => {
    const result = plan({ sections: [sec("a", 30, 0)] });

    expect(result.sessions.filter((s) => s.type === "learn")).toEqual([
      expect.objectContaining({ minutes: 30, firstConcept: null, lastConcept: null }),
    ]);
  });

  it("fills a night up to the minutes a night, splitting a session that's too long into parts", () => {
    // One 90-minute section with one concept: a single 90-minute session over three 40-minute nights.
    const result = plan({ sections: [sec("a", 90, 1)] });
    const learn = result.sessions.filter((s) => s.type === "learn");

    expect(learn.map((s) => [s.on, s.minutes, s.part, s.parts])).toEqual([
      ["2027-01-04", 40, 1, 3],
      ["2027-01-05", 40, 2, 3],
      ["2027-01-06", 10, 3, 3],
    ]);
  });

  it("finishes a session a few minutes over rather than leave a stub for the next night", () => {
    // 43 minutes in one session at 40 a night: 40 + 3 would leave a 3-minute piece.
    const result = plan({ sections: [sec("a", 43, 1)] });

    expect(result.sessions.filter((s) => s.type === "learn")).toEqual([
      expect.objectContaining({ on: MONDAY, minutes: 43, part: 1, parts: 1 }),
    ]);
  });

  it("reviews a section three days after it is learned, ahead of that night's new material", () => {
    const result = plan({ sections: [sec("a", 40, 2), sec("b", 120, 6)] });
    const reviewA = result.sessions.find((s) => s.type === "review" && s.sectionId === "a")!;

    // "a" is learned on Monday; its review is due Thursday.
    expect(reviewA.on).toBe(addDays(MONDAY, FIRST_REVIEW_DAYS));
    const thursday = result.sessions.filter((s) => s.on === reviewA.on);
    expect(thursday[0]).toBe(reviewA);
    expect(thursday.slice(1).every((s) => s.type === "learn")).toBe(true);
  });

  it("folds a review too short to be worth a session into the next section's", () => {
    // 8 minutes of work has 2 of review: that joins the next section's.
    const result = plan({ sections: [sec("a", 8, 1), sec("b", 40, 2)] });
    const reviews = result.sessions.filter((s) => s.type === "review");

    expect(reviews.map((s) => [s.sectionId, s.minutes])).toEqual([["b", 12]]);
    expect(reviews.every((s) => s.minutes >= MIN_PIECE)).toBe(true);
  });

  it("is the same plan every time for the same input", () => {
    const input = { sections: [sec("a", 70), sec("b", 35, 2), sec("c", 55, 5)] };

    expect(plan(input)).toEqual(plan(input));
  });

  it("still uses the few minutes each night leaves over, when the plan has no room to spare", () => {
    // 13-minute sessions at 40 a night: three fill 39, and the 1 left is too little for a piece.
    // 14 × 13 + 10 = 192 minutes, × 1.25 = 240: exactly 6 nights × 40, so those minutes are needed.
    const sections = [...Array.from({ length: 14 }, (_, i) => sec(`s${i}`, 13, 1)), sec("s14", 10, 1)];
    const result = schedule({ from: MONDAY, deadline: "2027-01-11", restWeekdays: [0], minutesPerNight: 40, sections });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sessions.reduce((sum, s) => sum + s.minutes, 0)).toBe(240);
    for (const night of result.nights) expect(minutesOn(result.sessions, night)).toBeLessThan(40 + MIN_PIECE);
    const learnOrder = result.sessions.filter((s) => s.type === "learn" && s.part === 1).map((s) => s.sectionId);
    expect(learnOrder).toEqual(sections.map((s) => s.id));
  });
});

describe("a plan that can't be built", () => {
  it("doesn't fit: more work than the nights hold, with the numbers to say so", () => {
    const result = schedule({
      from: MONDAY,
      deadline: "2027-01-08",
      restWeekdays: [0],
      minutesPerNight: 20,
      sections: [sec("a", 60), sec("b", 30)],
    });

    expect(result).toEqual(expect.objectContaining({ ok: false, reason: "wont_fit", needed: 113, capacity: 80 }));
    expect(result.nights).toHaveLength(4);
  });

  it("has no nights left when the deadline is today", () => {
    const result = schedule({ from: MONDAY, deadline: MONDAY, restWeekdays: [], minutesPerNight: 40, sections: [sec("a", 30)] });

    expect(result).toEqual(expect.objectContaining({ ok: false, reason: "no_nights" }));
  });

  it("has nothing to plan when every section was dropped", () => {
    const result = schedule({ from: MONDAY, deadline: "2027-01-18", restWeekdays: [0], minutesPerNight: 40, sections: [] });

    expect(result).toEqual(expect.objectContaining({ ok: false, reason: "nothing_to_plan" }));
  });

  it("fits exactly when the work is exactly what the nights hold", () => {
    // 6 nights × 40 = 240 = 192 × 1.25.
    const result = schedule({
      from: MONDAY,
      deadline: "2027-01-11",
      restWeekdays: [0],
      minutesPerNight: 40,
      sections: [sec("a", 100, 4), sec("b", 92, 4)],
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.sessions.reduce((sum, s) => sum + s.minutes, 0)).toBe(240);
  });
});

/** A small seeded generator, so a failure here can be replayed. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("any plan that fits", () => {
  /**
   * Random topics. Half have nights chosen at random; the other half only
   * just enough nights for the work, so every leftover minute is needed.
   */
  function randomInput(seed: number): PlanInput {
    const r = random(seed);
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    const sections = Array.from({ length: int(1, 12) }, (_, i) => sec(`s${i}`, int(5, 180), int(0, 8)));
    const minutesPerNight = int(2, 24) * 5;
    const from = addDays(MONDAY, int(0, 6));
    if (seed % 2 === 0) {
      const restWeekdays = [0, 1, 2, 3, 4, 5, 6].filter(() => r() < 0.2).slice(0, 6);
      return { from, deadline: addDays(MONDAY, int(1, 90)), restWeekdays, minutesPerNight, sections };
    }
    const nights = Math.ceil(neededMinutes(sections) / minutesPerNight);
    return { from, deadline: addDays(from, nights), restWeekdays: [], minutesPerNight, sections };
  }

  it("holds to every rule, across 1,000 random topics", () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const input = randomInput(seed);
      const { sections } = input;
      const result = schedule(input);
      const context = `seed ${seed}`;
      if (seed % 2 === 1) expect(result.ok, context).toBe(true);

      expect(result.needed, context).toBe(neededMinutes(sections));
      if (!result.ok) {
        if (result.reason === "wont_fit") expect(result.needed, context).toBeGreaterThan(result.capacity);
        continue;
      }
      const { sessions, nights } = result;

      // Every minute is planned, on a study night.
      expect(sessions.reduce((sum, s) => sum + s.minutes, 0), context).toBe(result.needed);
      expect(sessions.every((s) => nights.includes(s.on)), context).toBe(true);

      // No night goes more than a stub over.
      for (const night of nights) expect(minutesOn(sessions, night), context).toBeLessThan(input.minutesPerNight + MIN_PIECE);

      // Sections are learned in order, and each is reviewed only once it's learned.
      const learn = sessions.filter((s) => s.type === "learn");
      const order = learn.map((s) => Number(s.sectionId.slice(1)));
      expect(order, context).toEqual(order.toSorted((a, b) => a - b));
      for (const review of sessions.filter((s) => s.type === "review")) {
        const learnedBy = learn.filter((s) => s.sectionId === review.sectionId).at(-1)!.on;
        expect(review.on >= learnedBy, context).toBe(true);
      }

      // A split session's parts are numbered in night order.
      for (const s of sessions) expect(s.part >= 1 && s.part <= s.parts, context).toBe(true);
    }
  });
});
