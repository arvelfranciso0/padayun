import { sql } from "drizzle-orm";
import { check, index, integer, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { user } from "./auth.js";

/**
 * One call to Claude, with what it cost: the outbound budget guard
 * (CLAUDE.md §7, layer 3) adds these up per user and overall for the day.
 * Kept when the material is deleted, so deleting a file can't win back
 * budget; the user id goes when the account does, the spend stays in the
 * day's total.
 */
export const analysisRun = snakeCase.table(
  "analysis_run",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text().references(() => user.id, { onDelete: "set null" }),
    /** No foreign key: the run outlives the material. */
    materialId: uuid(),
    /** "sections" or "concepts". */
    pass: text().notNull(),
    model: text().notNull(),
    inputTokens: integer().notNull(),
    outputTokens: integer().notNull(),
    cacheReadTokens: integer().notNull().default(0),
    cacheWriteTokens: integer().notNull().default(0),
    /** In millionths of a dollar, from the model's list price. */
    costMicros: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.createdAt),
    index().on(t.userId, t.createdAt),
    check("analysis_run_tokens_not_negative", sql`least(${t.inputTokens}, ${t.outputTokens}, ${t.cacheReadTokens}, ${t.cacheWriteTokens}, ${t.costMicros}) >= 0`),
  ],
);
