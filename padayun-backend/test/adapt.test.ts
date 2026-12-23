import { describe, expect, it } from "vitest";

import {
  ABSORBED,
  type FutureSession,
  MADE_ROOM,
  OVERFLOWED,
  type PlanFrame,
  type Rated,
  SHAKY_TWICE,
  absorbMinutes,
  adapt,
  dayWord,
  loads,
  nextStanding,
  practiceMinutes,
  repack,
} from "../src/scheduler/adapt.js";

// Mon 4 Jan 2027 is today; Sunday 10 Jan is a rest day; the exam is Mon 18 Jan.
const TODAY = "2027-01-04";
const frame: PlanFrame = { today: TODAY, deadline: "2027-01-18", restWeekdays: [0], minutesPerNight: 40 };

let n = 0;
const session = (on: string, type: FutureSession["type"], sectionId: string, minutes: number, extra: Partial<FutureSession> = {}): FutureSession => ({
  id: `s${++n}`,
  on,
  type,
  sectionId,
  sectionTitle: `Section ${sectionId}`,
  label: `${sectionId} ${type}`,
  minutes,
  part: 1,
  parts: 1,
  firstConcept: type === "review" ? null : 0,
  lastConcept: type === "review" ? null : 2,
  notBefore: type === "review" ? on : null,
  ...extra,
});

const rated = (level: Rated["level"], over: Partial<Rated> = {}, s: Partial<Rated["session"]> = {}): Rated => ({
  session: {
    type: "learn",
    sectionId: "A",
    sectionTitle: "Section A",
    label: "Neurons",
    minutes: 40,
    part: 1,
    parts: 1,
    firstConcept: 0,
    lastConcept: 2,
    ...s,
  },
  level,
  streak: level === "lost_me" || level === "shaky" ? 1 : 0,
  gap: level === "getting_it" ? 3 : level === "solid" ? 6 : 0,
  previousGap: 0,
  ...over,
});

/** A light plan: one 20-minute session a night, Tue to Sat, with A's review on Fri. */
function light(): FutureSession[] {
  return [
    session("2027-01-05", "learn", "B", 20),
    session("2027-01-06", "learn", "C", 20),
    session("2027-01-07", "learn", "D", 20),
    session("2027-01-08", "review", "A", 20),
    session("2027-01-09", "learn", "E", 20),
  ];
}

/** A full plan: 40 minutes on every night to the exam. */
function full(): FutureSession[] {
  const nights = ["2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15", "2027-01-16"];
  return nights.map((on, i) => session(on, "learn", `L${i}`, 40));
}

const on = <T extends { on: string }>(sessions: T[], night: string) => sessions.filter((s) => s.on === night);

describe("a concept's standing", () => {
  it("counts Shaky-or-worse in a row, and starts again on a better rating", () => {
    const one = nextStanding(undefined, "shaky");
    expect(one).toEqual({ confidence: "shaky", shakyStreak: 1, gapDays: 0 });
    expect(nextStanding(one, "lost_me").shakyStreak).toBe(2);
    expect(nextStanding(one, "getting_it").shakyStreak).toBe(0);
  });

  it("reviews Getting it in 3 days and Solid in 6 (§2)", () => {
    expect(nextStanding(undefined, "getting_it").gapDays).toBe(3);
    expect(nextStanding(undefined, "solid").gapDays).toBe(6);
    expect(nextStanding({ confidence: "shaky", shakyStreak: 2, gapDays: 0 }, "getting_it").gapDays).toBe(3);
  });

  it("grows the gap while the ratings hold up: a Getting it at 4 days moves to 6", () => {
    expect(nextStanding({ confidence: "getting_it", shakyStreak: 0, gapDays: 4 }, "getting_it").gapDays).toBe(6);
    expect(nextStanding({ confidence: "solid", shakyStreak: 0, gapDays: 6 }, "solid").gapDays).toBe(12);
    expect(nextStanding({ confidence: "solid", shakyStreak: 0, gapDays: 18 }, "solid").gapDays).toBe(21);
  });

  it("drops the gap back on a Shaky or Lost me", () => {
    expect(nextStanding({ confidence: "solid", shakyStreak: 0, gapDays: 12 }, "shaky").gapDays).toBe(0);
  });
});

describe("rating Lost me", () => {
  it("relearns it tomorrow, before anything new", () => {
    const out = adapt(frame, light(), rated("lost_me"));
    const tomorrow = on(out.sessions, "2027-01-05");
    expect(tomorrow[0]).toMatchObject({ id: null, type: "learn", sectionId: "A", firstConcept: 0, lastConcept: 2, minutes: 40 });
    expect(out.changes[0]).toEqual({ tag: "added", what: "Relearn Neurons, tomorrow", why: "Lost me, so it comes back before anything new." });
    expect(out.fits).toBe(true);
  });

  it("pushes the night's new material on to make room, and says so", () => {
    const out = adapt(frame, light(), rated("lost_me"));
    // Tomorrow holds the 40-minute relearn: B's 20 minutes go to Wednesday, after which there's room.
    expect(on(out.sessions, "2027-01-05").map((s) => s.sectionId)).toEqual(["A"]);
    expect(on(out.sessions, "2027-01-06").map((s) => s.sectionId)).toEqual(["B", "C"]);
    expect(out.changes).toContainEqual({ tag: "pushed", what: "B learn moves to Wed 6 Jan", why: MADE_ROOM });
  });

  it("never moves new material ahead of the material before it", () => {
    const out = adapt(frame, full(), rated("lost_me"));
    const learns = out.sessions.filter((s) => s.id !== null);
    const nights = learns.map((s) => s.on);
    expect(nights).toEqual([...nights].sort());
    expect(learns.map((s) => s.sectionId)).toEqual(full().map((s) => s.sectionId));
  });
});

describe("rating Shaky", () => {
  it("adds a short practice tomorrow, after the night's reviews and before new material", () => {
    const future = [session("2027-01-05", "review", "Z", 10), session("2027-01-05", "learn", "B", 10)];
    const out = adapt(frame, future, rated("shaky"));
    expect(on(out.sessions, "2027-01-05").map((s) => s.type)).toEqual(["review", "practice", "learn"]);
    expect(on(out.sessions, "2027-01-05")[1]).toMatchObject({ id: null, minutes: 20, firstConcept: 0, lastConcept: 2 });
    expect(out.changes[0]).toMatchObject({ tag: "added", what: "Extra practice on Neurons, tomorrow" });
  });

  it("sizes the practice at half the session, in 5s, 5 to 20 minutes", () => {
    expect(practiceMinutes(10)).toBe(5);
    expect(practiceMinutes(25)).toBe(15);
    expect(practiceMinutes(60)).toBe(20);
    expect(practiceMinutes(4)).toBe(5);
  });

  it("twice in a row turns the section's coming review into a practice, first thing tomorrow", () => {
    const future = light();
    const out = adapt(frame, future, rated("shaky", { streak: 2 }));
    const review = out.sessions.find((s) => s.id === future[3]!.id);
    expect(review).toMatchObject({ type: "practice", on: "2027-01-05", sectionId: "A" });
    expect(on(out.sessions, "2027-01-05")[0]!.sectionId).toBe("A");
    expect(out.changes[0]).toEqual({ tag: "moved", what: "Section A becomes a practice session tomorrow", why: SHAKY_TWICE });
    expect(out.sessions).toHaveLength(5);
  });

  it("twice in a row adds the practice ahead of new material when there's no review to move", () => {
    const future = [session("2027-01-05", "learn", "B", 20)];
    const out = adapt(frame, future, rated("shaky", { streak: 2 }));
    expect(on(out.sessions, "2027-01-05").map((s) => s.type)).toEqual(["practice", "learn"]);
    expect(out.changes[0]).toMatchObject({ tag: "added", why: SHAKY_TWICE });
  });

  it("leaves the review alone while the section still has new material to learn", () => {
    const future = [session("2027-01-05", "learn", "A", 20, { part: 2, parts: 2 }), session("2027-01-08", "review", "A", 10)];
    const out = adapt(frame, future, rated("shaky", { streak: 2 }));
    expect(out.sessions.find((s) => s.id === future[1]!.id)).toMatchObject({ type: "review", on: "2027-01-08" });
    expect(out.sessions.filter((s) => s.id === null)).toHaveLength(1);
  });
});

describe("rating Getting it or Solid", () => {
  it("pushes the section's review out to the new gap, and says why", () => {
    const future = [session("2027-01-06", "review", "A", 10)];
    const out = adapt(frame, future, rated("getting_it", { gap: 6, previousGap: 4 }));
    // Today + 6 is Sun 10 Jan, a rest day: the next study night is Mon 11.
    expect(out.sessions[0]!.on).toBe("2027-01-11");
    expect(out.changes).toEqual([{ tag: "pushed", what: "Section A review moves to Mon 11 Jan", why: "It was at 4 days; a 6-day gap holds it better." }]);
  });

  it("moves a far review in when the rating says sooner", () => {
    const future = [session("2027-01-14", "review", "A", 10)];
    const out = adapt(frame, future, rated("getting_it"));
    expect(out.sessions[0]!.on).toBe("2027-01-07");
    expect(out.changes[0]).toMatchObject({ tag: "moved", why: "Getting it, so it's reviewed in 3 days." });
  });

  it("reports nothing when the review is already where the rating puts it", () => {
    const future = [session("2027-01-07", "review", "A", 10)];
    expect(adapt(frame, future, rated("getting_it")).changes).toEqual([]);
  });

  it("adds the next review when none is left, if it falls before the exam", () => {
    const out = adapt(frame, [], rated("solid", {}, { type: "review", minutes: 10 }));
    expect(out.sessions).toEqual([expect.objectContaining({ id: null, type: "review", on: "2027-01-11", minutes: 10, firstConcept: null })]);
    expect(out.changes[0]).toMatchObject({ tag: "added", what: "Another Section A review, Mon 11 Jan", why: "Solid, so it can wait 6 days." });

    const late = adapt({ ...frame, deadline: "2027-01-08" }, [], rated("solid"));
    expect(late.sessions).toEqual([]);
    expect(late.changes).toEqual([]);
  });
});

describe("when the nights fill up", () => {
  it("takes a few extra minutes a night before saying it doesn't fit", () => {
    // Every night is full at 60: a 5-minute practice fits only by going 5 over, inside the 6 a night may absorb.
    const sixty = { ...frame, minutesPerNight: 60 };
    const future = full().map((f) => ({ ...f, minutes: 60 }));
    const out = adapt(sixty, future, rated("shaky", {}, { minutes: 10 }));
    expect(absorbMinutes(60)).toBe(6);
    expect(out.fits).toBe(true);
    expect(on(out.sessions, "2027-01-05").map((s) => s.minutes)).toEqual([5, 60]);
    expect(out.changes.at(-1)).toEqual({ tag: "added", what: "5 extra minutes a night until Tue 5 Jan", why: ABSORBED });
  });

  it("says a night over by a stub is a minute or so extra", () => {
    const future = [session("2027-01-05", "learn", "B", 36)];
    const out = adapt(frame, future, rated("shaky", {}, { minutes: 10 }));
    expect(out.changes.at(-1)).toEqual({ tag: "added", what: "1 extra minute a night until Tue 5 Jan", why: ABSORBED });
  });

  it("says it doesn't fit, and by how much, when even that isn't enough", () => {
    const out = adapt(frame, full(), rated("lost_me"));
    expect(out.fits).toBe(false);
    expect(out.shortBy).toBeGreaterThan(0);
    // Nothing is dropped: the overflow sits on the last night, and the deadline stays.
    expect(out.sessions).toHaveLength(full().length + 1);
    expect(out.sessions.every((s) => s.on < frame.deadline)).toBe(true);
    // And it doesn't claim the extra minutes absorbed it.
    expect(out.changes.map((c) => c.why)).not.toContain(ABSORBED);
    expect(out.changes.at(-1)).toMatchObject({ tag: "added", why: OVERFLOWED });
  });

  it("names a few pushed sessions, and counts many", () => {
    const out = adapt(frame, full(), rated("lost_me"));
    expect(out.changes.filter((c) => c.tag === "pushed")).toEqual([expect.objectContaining({ what: expect.stringMatching(/^\d+ sessions move/) })]);
  });
});

describe("reviews keep their place behind new material", () => {
  it("moves a review on with the material it reviews", () => {
    // B is learned Tue and reviewed three days later, Fri. A relearn pushes B to Wed: the review follows to Sat.
    const future = [session("2027-01-05", "learn", "B", 40), session("2027-01-08", "review", "B", 10), session("2027-01-08", "learn", "C", 30)];
    const out = adapt(frame, future, rated("lost_me"));
    expect(out.sessions.find((s) => s.id === future[0]!.id)!.on).toBe("2027-01-06");
    expect(out.sessions.find((s) => s.id === future[1]!.id)!.on).toBe("2027-01-09");
  });

  it("never puts a review on or before its section's last new material", () => {
    const future = [session("2027-01-05", "learn", "B", 40), session("2027-01-06", "review", "B", 10)];
    const out = repack(frame, [session("2027-01-05", "learn", "X", 40), ...future], "push");
    const learnOn = out.sessions.find((s) => s.id === future[0]!.id)!.on;
    const reviewOn = out.sessions.find((s) => s.id === future[1]!.id)!.on;
    expect(reviewOn > learnOn).toBe(true);
  });
});

describe("packing again with nothing rated", () => {
  it("keeps a plan that fits as it is", () => {
    const out = repack(frame, light(), "push");
    expect(out.fits).toBe(true);
    expect(out.moved).toEqual([]);
    expect(out.heaviest).toEqual({ on: "2027-01-05", minutes: 20 });
  });

  it("pulls work earlier into free nights, never ahead of a review's spacing", () => {
    const future = [session("2027-01-12", "learn", "B", 20), session("2027-01-15", "review", "A", 10, { notBefore: "2027-01-08" })];
    const out = repack(frame, future, "pull");
    expect(out.sessions.find((s) => s.id === future[0]!.id)!.on).toBe("2027-01-05");
    expect(out.sessions.find((s) => s.id === future[1]!.id)!.on).toBe("2027-01-08");
  });

  it("fits a plan at more minutes a night that doesn't at fewer", () => {
    const over = [...full(), session("2027-01-16", "learn", "late", 60)];
    expect(repack(frame, over, "push").fits).toBe(false);
    // At 80 a night, two of the 40s share a night: everything fits, pulled earlier.
    const raised = repack({ ...frame, minutesPerNight: 80 }, over, "pull");
    expect(raised.fits).toBe(true);
    expect(raised.heaviest!.minutes).toBeLessThanOrEqual(84);
  });

  it("has nothing to pack after the deadline", () => {
    const out = repack({ ...frame, deadline: "2027-01-05" }, [], "push");
    expect(out).toMatchObject({ sessions: [], fits: true, shortBy: 0 });
  });
});

describe("the words for a night", () => {
  it("says tomorrow, or the weekday and date", () => {
    expect(dayWord("2027-01-05", TODAY)).toBe("tomorrow");
    expect(dayWord("2027-01-05", TODAY, false)).toBe("Tue 5 Jan");
    expect(dayWord("2027-09-04", TODAY)).toBe("Sat 4 Sep");
  });
});
