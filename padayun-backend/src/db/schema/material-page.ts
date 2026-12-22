import { sql } from "drizzle-orm";
import { check, integer, snakeCase, text, unique, uuid } from "drizzle-orm/pg-core";

import { material } from "./material.js";

/** Text extracted from one page, kept so concept cards can cite "p. 12–14". */
export const materialPage = snakeCase.table(
  "material_page",
  {
    id: uuid().primaryKey().defaultRandom(),
    materialId: uuid()
      .notNull()
      .references(() => material.id, { onDelete: "cascade" }),
    /** 1-based, as printed on the page. */
    pageNumber: integer().notNull(),
    extractedText: text(),
  },
  (t) => [
    unique().on(t.materialId, t.pageNumber),
    check("material_page_number_positive", sql`${t.pageNumber} >= 1`),
  ],
);
