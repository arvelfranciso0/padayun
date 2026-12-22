import { boolean, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { material } from "./material.js";

export const section = pgTable("section", {
    id:uuid().primaryKey().defaultRandom(),
    materialId:uuid().notNull().references(() => material.id, {onDelete:"cascade"}),
    title:text().notNull(),
    sortOrder:integer().notNull(),
    estimatedMinutes:integer().notNull(),
     pageStart:integer(),
     pageEnd:integer(),
     examWeight:integer(),
     dropped:boolean().notNull().default(false)
})