import { sql } from "drizzle-orm";
import { check, date, index, integer, pgEnum, smallint, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { user } from "./auth.js";

export const topicKind = pgEnum("topic_kind", [
  "exam",
  "discussion",
  "presentation",
  "assignment",
  "certification",
  "personal",
]);

/** Minutes a night: 5-minute steps, 10 to 120 (CLAUDE.md §2 scheduling rules). */
export const MINUTES_PER_NIGHT = { min: 10, max: 120, step: 5, default: 40 } as const;

/**
 * A deadline the user is working toward. Every row belongs to one user, and
 * every query must filter by `userId`: this column is the IDOR guard (§6).
 */
export const topic = snakeCase.table(
  "topic",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Better Auth's user id (text, not uuid). Deleting the account deletes its topics. */
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text().notNull(),
    kind: topicKind().notNull(),
    /** A calendar date, never a moment: the deadline doesn't shift with time zones. */
    deadline: date({ mode: "string" }).notNull(),
    minutesPerNight: integer().notNull().default(MINUTES_PER_NIGHT.default),
    /** Weekdays off, 0 = Sunday. Sundays by default; the plan routes around them. */
    restWeekdays: smallint().array().notNull().default(sql`'{0}'::smallint[]`),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // "Soonest deadline first" for one user is the main read.
    index().on(t.userId, t.deadline),
    check("topic_name_not_blank", sql`length(trim(${t.name})) between 1 and 120`),
    check(
      "topic_minutes_per_night",
      sql`${t.minutesPerNight} between ${sql.raw(String(MINUTES_PER_NIGHT.min))} and ${sql.raw(String(MINUTES_PER_NIGHT.max))} and ${t.minutesPerNight} % ${sql.raw(String(MINUTES_PER_NIGHT.step))} = 0`,
    ),
    check("topic_rest_weekdays", sql`${t.restWeekdays} <@ '{0,1,2,3,4,5,6}'::smallint[]`),
  ],
);
