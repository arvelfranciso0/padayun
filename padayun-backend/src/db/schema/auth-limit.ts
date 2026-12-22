import { sql } from "drizzle-orm";
import { check, integer, pgEnum, primaryKey, snakeCase, text, timestamp } from "drizzle-orm/pg-core";

/**
 * What is counted per email: codes sent to it, and wrong guesses at each kind
 * of code, counted apart so guessing at one kind can't lock the owner out of
 * another (wrong verify-email codes don't block a password reset).
 */
export const authLimitAction = pgEnum("auth_limit_action", [
  "code_sent",
  "wrong_verification_code",
  "wrong_reset_code",
  "wrong_email_change_code",
]);

/**
 * Per-account auth limits (src/auth/account-limits.ts). Better Auth's own
 * `rate_limit` counts per IP; this counts per email, so spreading guesses
 * over many addresses doesn't help. One fixed window per email and action.
 *
 * Not tied to `user`: the limit applies just the same to an email with no
 * account, or the answers would tell an attacker which emails have one.
 */
export const authLimit = snakeCase.table(
  "auth_limit",
  {
    /**
     * HMAC-SHA256 of the normalised email, keyed with the auth secret, so the
     * table holds no list of addresses (including ones that never signed up).
     */
    emailKey: text().notNull(),
    action: authLimitAction().notNull(),
    /** When this window began. Stored to the millisecond, so a JS Date round-trips exactly. */
    windowStart: timestamp({ withTimezone: true }).notNull(),
    count: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.emailKey, t.action] }),
    check("auth_limit_count_not_negative", sql`${t.count} >= 0`),
  ],
);
