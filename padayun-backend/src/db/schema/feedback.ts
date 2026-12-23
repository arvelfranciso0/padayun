import { sql } from "drizzle-orm";
import { boolean, check, date, integer, jsonb, pgEnum, snakeCase, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

import { concept } from "./concept.js";
import { plan, sessionBlock } from "./plan.js";

/**
 * The four confidence levels (§2), each with its consequence: Lost me →
 * relearn tomorrow, Shaky → extra practice, Getting it → review in 3 days,
 * Solid → review in 6 days.
 */
export const confidence = pgEnum("confidence", ["lost_me", "shaky", "getting_it", "solid"]);

/**
 * Where a concept stands for the student: the heart of the adaptive plan
 * (CLAUDE.md §4). Written each time a session covering it is rated. Owned
 * through its concept's section, material and topic.
 */
export const conceptState = snakeCase.table(
  "concept_state",
  {
    conceptId: uuid()
      .primaryKey()
      .references(() => concept.id, { onDelete: "cascade" }),
    confidence: confidence().notNull(),
    /** Ratings of Shaky or worse in a row: at two, practice comes ahead of new material. */
    shakyStreak: integer().notNull().default(0),
    /** Days to its next review, as the last rating set it: it grows while the ratings hold up. */
    gapDays: integer().notNull().default(0),
    /** The student's date of the last rating. */
    ratedOn: date({ mode: "string" }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("concept_state_streak", sql`${t.shakyStreak} >= 0`),
    check("concept_state_gap", sql`${t.gapDays} between 0 and 21`),
  ],
);

/** One change an adaptation made, in the words the app shows. */
export type AdaptationChange = { tag: "moved" | "pushed" | "added"; what: string; why: string };

export const adaptationCause = pgEnum("adaptation_cause", ["feedback", "raise", "cut"]);

/**
 * What the scheduler changed in a plan, and why, computed on the server and
 * only shown by the app (§8c: the app must not invent it). `fits` false
 * means the work no longer fits the nights left: the Won't-fit options
 * follow.
 */
export const adaptation = snakeCase.table(
  "adaptation",
  {
    id: uuid().primaryKey().defaultRandom(),
    planId: uuid()
      .notNull()
      .references(() => plan.id, { onDelete: "cascade" }),
    cause: adaptationCause().notNull(),
    /** One line on what led to it: "You marked Michaelis–Menten shaky twice." */
    headline: text().notNull(),
    changes: jsonb().$type<AdaptationChange[]>().notNull(),
    fits: boolean().notNull(),
    /** Minutes with no night to go on, when it doesn't fit. */
    shortBy: integer().notNull().default(0),
    minutesBefore: integer().notNull(),
    minutesAfter: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adaptation_short_by", sql`${t.shortBy} >= 0 and (${t.fits} = (${t.shortBy} = 0))`),
    check("adaptation_minutes", sql`${t.minutesBefore} between 10 and 120 and ${t.minutesAfter} between 10 and 120`),
  ],
);

/**
 * A rating of one finished session: its level, and what was hard about it.
 * One per session. `key` is the app's idempotency key: a replay with the
 * same key gets the same answer; a second rating with another key is
 * refused.
 */
export const feedback = snakeCase.table(
  "feedback",
  {
    id: uuid().primaryKey().defaultRandom(),
    sessionId: uuid()
      .notNull()
      .references(() => sessionBlock.id, { onDelete: "cascade" }),
    key: text().notNull(),
    level: confidence().notNull(),
    hardTags: text().array().notNull().default(sql`'{}'::text[]`),
    adaptationId: uuid().references(() => adaptation.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.sessionId),
    check("feedback_key_length", sql`length(${t.key}) between 8 and 100`),
    check("feedback_hard_tags", sql`cardinality(${t.hardTags}) <= 4`),
  ],
);
