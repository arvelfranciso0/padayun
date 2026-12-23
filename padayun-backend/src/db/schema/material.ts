import { sql } from "drizzle-orm";
import { check, index, integer, pgEnum, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { topic } from "./topic.js";

/** Analysis progress. A material that hasn't been sent for analysis has no status at all. */
export const materialStatus = pgEnum("material_status", ["queued", "reading", "mapping", "ready", "failed"]);

export const sourceType = pgEnum("source_type", ["pdf", "slides", "scan_notes", "link", "paste_text", "photo"]);

/**
 * A file, link or pasted text the user chose to upload. Picking a file on the
 * phone creates nothing here (§8d): a row exists only once it is uploaded, and
 * analysis is a second, separate consent recorded in `analysisRequestedAt`.
 */
export const material = snakeCase.table(
  "material",
  {
    id: uuid().primaryKey().defaultRandom(),
    topicId: uuid()
      .notNull()
      .references(() => topic.id, { onDelete: "cascade" }),
    sourceType: sourceType().notNull(),
    /** Original file name, shown in the app. Null for links and pasted text. */
    fileName: text(),
    /** The URL for the `link` source type. */
    sourceUrl: text(),
    /** Sniffed from the bytes, never trusted from the extension (§6). */
    mimeType: text(),
    sizeBytes: integer(),
    /** Object-storage key. Null until the upload completes. */
    storageKey: text(),
    pageCount: integer(),
    /** When the user asked for this file to be analysed. Null means it hasn't been. */
    analysisRequestedAt: timestamp({ withTimezone: true }),
    status: materialStatus(),
    /** The human, actionable fix shown when analysis fails (§2). */
    failMessage: text(),
    /**
     * Which failure it was (src/analysis/failure.ts), for the app to act on:
     * `free_pages` offers Plus. The message is what the student reads.
     */
    failCode: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index().on(t.topicId),
    // No analysis state without the user's consent to analyse, and consent always starts one.
    check("material_status_needs_consent", sql`(${t.analysisRequestedAt} is null) = (${t.status} is null)`),
    // A failure must say how to fix it. Never a bare "failed". (coalesce: a check
    // whose expression is NULL passes, so a missing message must evaluate to false.)
    check(
      "material_failed_has_message",
      sql`${t.status} is distinct from 'failed' or coalesce(length(trim(${t.failMessage})), 0) > 0`,
    ),
    check("material_fail_code_only_failed", sql`${t.failCode} is null or ${t.status} = 'failed'`),
    check("material_link_has_url", sql`${t.sourceType} <> 'link' or ${t.sourceUrl} is not null`),
    check("material_size_positive", sql`${t.sizeBytes} is null or ${t.sizeBytes} > 0`),
    check("material_page_count_positive", sql`${t.pageCount} is null or ${t.pageCount} > 0`),
  ],
);
