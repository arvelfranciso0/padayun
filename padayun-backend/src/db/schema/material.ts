import { defineRelations } from "drizzle-orm";
import { integer, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { topic } from "./topic.js";

export const materialStatus = pgEnum("material_status",[
    "queued",
    "reading",
    "mapping",
    "ready",
    "failed"
])

export const sourceType = pgEnum("source_type", [
    "pdf", "slides", "scan_notes","link","paste_text", "photo"
])

export const material = pgTable("material",{
    id: uuid("id").primaryKey().defaultRandom(),
    topicId: uuid().notNull().references(() =>topic.id, {onDelete: "cascade"}),
    sourceType:sourceType().notNull(),
    fileName:text(),
    storageKey:text().notNull(),
    pageCount:integer(),
    status:materialStatus().notNull(),
    failMessage:text(),
    createdAt:timestamp("created_at").notNull().defaultNow(),
})