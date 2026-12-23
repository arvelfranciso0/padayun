import { sql } from "drizzle-orm";
import { check, integer, pgEnum, primaryKey, snakeCase, text, timestamp } from "drizzle-orm/pg-core";

/**
 * The kinds of code the app emails. Each is limited apart, so using up one
 * kind can't lock the owner out of another: a burst of verification codes or
 * wrong guesses at them doesn't block a password reset.
 */
export const authCodeKind = pgEnum("auth_code_kind", ["verification", "reset", "email_change", "password", "session_password"]);

/**
 * Per-account code limits (src/auth/account-limits.ts). Better Auth's own
 * `rate_limit` counts per IP; these count per email, so spreading requests
 * over many addresses doesn't help.
 *
 * Neither table is tied to `user`: the limits apply just the same to an email
 * with no account, or the answers would tell an attacker which emails have
 * one. `emailKey` is an HMAC-SHA256 of the normalised email, keyed with the
 * auth secret, so neither table holds a list of addresses.
 */

/** Codes emailed to one address, per kind, in a fixed window. */
export const authCodeSend = snakeCase.table(
  "auth_code_send",
  {
    emailKey: text().notNull(),
    kind: authCodeKind().notNull(),
    /** When this window began. Stored to the millisecond, so a JS Date round-trips exactly. */
    windowStart: timestamp({ withTimezone: true }).notNull(),
    count: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.emailKey, t.kind] }),
    check("auth_code_send_count_not_negative", sql`${t.count} >= 0`),
  ],
);

/**
 * Wrong codes (or, for the two password kinds, wrong passwords) in a row for one
 * address, per kind. Past the first few, each one makes the next guess wait
 * longer. A right one clears the row, and a day without a wrong one forgets
 * it.
 */
export const authCodeFailure = snakeCase.table(
  "auth_code_failure",
  {
    emailKey: text().notNull(),
    kind: authCodeKind().notNull(),
    failures: integer().notNull(),
    /** The latest wrong code. Stored to the millisecond, so a JS Date round-trips exactly. */
    lastFailedAt: timestamp({ withTimezone: true }).notNull(),
    /** The one before it, so a guess that turns out not to count can be given back exactly. */
    previousFailedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.emailKey, t.kind] }),
    check("auth_code_failure_failures_not_negative", sql`${t.failures} >= 0`),
  ],
);
