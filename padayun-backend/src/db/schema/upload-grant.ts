import { sql } from "drizzle-orm";
import { check, index, integer, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { user } from "./auth.js";

/**
 * Every signed upload URL the server has handed out, for the upload caps
 * (src/services/material-service.ts). Tied to the user, not the material:
 * a signed URL keeps working until it expires even if its material is
 * deleted, so deleting one mustn't give its place back. A row means nothing
 * a day after it was issued, and the nightly purge deletes it.
 */
export const uploadGrant = snakeCase.table(
  "upload_grant",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The exact size the URL was signed for: the most it can put in storage. */
    sizeBytes: integer().notNull(),
    issuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When the URL stops working, with a margin past the signature's own expiry. */
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    index().on(t.userId, t.issuedAt),
    check("upload_grant_size_positive", sql`${t.sizeBytes} > 0`),
    check("upload_grant_expires_after_issue", sql`${t.expiresAt} > ${t.issuedAt}`),
  ],
);
