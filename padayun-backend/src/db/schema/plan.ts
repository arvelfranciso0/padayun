import { sql } from "drizzle-orm";
import { check, date, integer, pgEnum, smallint, snakeCase, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

import { section } from "./section.js";
import { topic } from "./topic.js";

/** Learn is new material, Review is recall, Practice is drilling what went badly (the feedback loop adds those). */
export const sessionType = pgEnum("session_type", ["learn", "practice", "review"]);

/**
 * A topic's plan: what the scheduler built from the sections kept, the
 * minutes a night and the rest days at the time. One per topic; building
 * again replaces it. Owned through its topic, like a material.
 */
export const plan = snakeCase.table(
  "plan",
  {
    id: uuid().primaryKey().defaultRandom(),
    topicId: uuid()
      .notNull()
      .unique()
      .references(() => topic.id, { onDelete: "cascade" }),
    /** The student's today when it was built: its first night. */
    startsOn: date({ mode: "string" }).notNull(),
    /** The topic's settings it was built with, so the app can say when they've changed since. */
    minutesPerNight: integer().notNull(),
    restWeekdays: smallint().array().notNull(),
    /** Total work, review included: the sections' estimates × 1.25 (§2). */
    neededMinutes: integer().notNull(),
    /** The kept sections and their estimates, as one hash: a different one means the plan is out of date. */
    sectionsKey: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("plan_needed_positive", sql`${t.neededMinutes} > 0`)],
);

/**
 * One session on one night. A Learn session covers concepts `firstConcept`
 * to `lastConcept` of its section (indexes in the section's concept order),
 * or the whole section when it has none; a Review covers the whole section.
 * A session split across nights is one row per part.
 */
export const sessionBlock = snakeCase.table(
  "session_block",
  {
    id: uuid().primaryKey().defaultRandom(),
    planId: uuid()
      .notNull()
      .references(() => plan.id, { onDelete: "cascade" }),
    sectionId: uuid()
      .notNull()
      .references(() => section.id, { onDelete: "cascade" }),
    /** The night it's planned for. */
    on: date({ mode: "string" }).notNull(),
    /** Its place in the night's order. */
    sortOrder: integer().notNull(),
    type: sessionType().notNull(),
    minutes: integer().notNull(),
    part: integer().notNull().default(1),
    parts: integer().notNull().default(1),
    firstConcept: integer(),
    lastConcept: integer(),
    /**
     * The earliest night it may move to when the plan is packed again: a
     * review's spacing, a practice's "not before tomorrow". Null for new
     * material, which may move to any night after the material before it.
     */
    notBefore: date({ mode: "string" }),
    /** When the student finished it, and their own date then. Set once: finishing again changes nothing. */
    completedAt: timestamp({ withTimezone: true }),
    completedOn: date({ mode: "string" }),
  },
  (t) => [
    // Also the index for reading a plan night by night.
    unique().on(t.planId, t.on, t.sortOrder),
    check("session_block_minutes_positive", sql`${t.minutes} > 0`),
    check("session_block_part", sql`${t.part} between 1 and ${t.parts}`),
    check(
      "session_block_concepts",
      sql`(${t.firstConcept} is null) = (${t.lastConcept} is null) and (${t.firstConcept} is null or (${t.firstConcept} >= 0 and ${t.lastConcept} >= ${t.firstConcept}))`,
    ),
    check("session_block_completed", sql`(${t.completedAt} is null) = (${t.completedOn} is null)`),
  ],
);
