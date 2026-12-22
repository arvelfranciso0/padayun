import { integer, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { material } from "./material.js";

export const materialPage = pgTable("material_page", {
    id:uuid().primaryKey().defaultRandom(),
    material_id:uuid().notNull().references(() => material.id, {onDelete:"cascade"}),
    page_number:integer().notNull(),
    extractedText:text()
})