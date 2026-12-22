import { sql } from "drizzle-orm";
import { check, integer, snakeCase, text, unique, uuid } from "drizzle-orm/pg-core";

import { section } from "./section.js";

/**
 * One idea a section teaches, as analysis found it: the concept card's name,
 * a one-line lede, up to three focus points, and the pages it comes from
 * ("Handout 3 · p. 12–14"). Extracted from untrusted material: escape on
 * render, never use for control flow (CLAUDE.md §6).
 */
export const concept = snakeCase.table(
  "concept",
  {
    id: uuid().primaryKey().defaultRandom(),
    sectionId: uuid()
      .notNull()
      .references(() => section.id, { onDelete: "cascade" }),
    sortOrder: integer().notNull(),
    name: text().notNull(),
    lede: text().notNull(),
    focusPoints: text().array().notNull(),
    pageStart: integer(),
    pageEnd: integer(),
  },
  (t) => [
    unique().on(t.sectionId, t.sortOrder),
    check("concept_focus_points_count", sql`cardinality(${t.focusPoints}) between 1 and 3`),
    check("concept_page_range", sql`${t.pageStart} is null or ${t.pageEnd} is null or ${t.pageEnd} >= ${t.pageStart}`),
    check("concept_page_start_positive", sql`${t.pageStart} is null or ${t.pageStart} >= 1`),
  ],
);
