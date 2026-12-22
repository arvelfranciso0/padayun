import { sql } from "drizzle-orm";
import { boolean, check, integer, snakeCase, text, unique, uuid } from "drizzle-orm/pg-core";

import { material } from "./material.js";

/** A part of a material, found by analysis, with the minutes it needs. */
export const section = snakeCase.table(
  "section",
  {
    id: uuid().primaryKey().defaultRandom(),
    materialId: uuid()
      .notNull()
      .references(() => material.id, { onDelete: "cascade" }),
    /** Extracted from untrusted material: escape on render, never use for control flow (§6). */
    title: text().notNull(),
    sortOrder: integer().notNull(),
    /** Before the 1.25 review multiplier; the scheduler applies that. */
    estimatedMinutes: integer().notNull(),
    pageStart: integer(),
    pageEnd: integer(),
    /** Share of the exam, 0–100, when the material says. Shown as the risk of cutting it. */
    examWeight: integer(),
    /** Dropped on the Analysis screen; kept so it can be restored. */
    dropped: boolean().notNull().default(false),
  },
  (t) => [
    unique().on(t.materialId, t.sortOrder),
    check("section_minutes_positive", sql`${t.estimatedMinutes} > 0`),
    check("section_page_range", sql`${t.pageStart} is null or ${t.pageEnd} is null or ${t.pageEnd} >= ${t.pageStart}`),
    check("section_page_start_positive", sql`${t.pageStart} is null or ${t.pageStart} >= 1`),
    check("section_exam_weight", sql`${t.examWeight} is null or ${t.examWeight} between 0 and 100`),
  ],
);
