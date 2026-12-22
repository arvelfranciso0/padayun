import { createHmac } from "node:crypto";

import { and, eq, gt, sql } from "drizzle-orm";

import type { Database } from "../db/index.js";
import { authLimit } from "../db/schema/index.js";

/**
 * Per-account limits on codes, independent of IP.
 *
 * The email-otp plugin allows 3 guesses per code, but asking for a new code
 * starts that over, and Better Auth's rate limits are per IP. Someone with
 * enough addresses could keep guessing at one account's codes forever. These
 * count per email instead, across every code sent to it.
 */
const HOUR = 60 * 60;
const WRONG_CODES = { max: 10, windowSeconds: 24 * HOUR } as const;

/**
 * Wrong codes are counted per kind of code (the plugin keeps one code per
 * kind and email), so every guess at a given code counts against the same
 * limit, but guesses at one kind can't use up another's.
 */
export const ACCOUNT_LIMITS = {
  /** Codes emailed to one address, of any kind. */
  code_sent: { max: 5, windowSeconds: HOUR },
  /** Wrong (or expired) email-verification codes: verify-email, and the current-address step of changing email. */
  wrong_verification_code: WRONG_CODES,
  /** Wrong password-reset codes. */
  wrong_reset_code: WRONG_CODES,
  /** Wrong codes sent to a new address when changing email. */
  wrong_email_change_code: WRONG_CODES,
} as const;

export type LimitAction = keyof typeof ACCOUNT_LIMITS;
export type WrongCodeAction = Exclude<LimitAction, "code_sent">;

/** One counted attempt, so it can be given back if it turns out not to count. */
export type Held = { action: LimitAction; emailKey: string; windowStart: Date };

export type TakeResult = { ok: true; held: Held } | { ok: false; retryAfterSeconds: number };

/** How Better Auth stores an email: lowercased. Trimmed too, so " Mika@uni.edu" can't dodge the count. */
export const normaliseEmail = (email: string) => email.trim().toLowerCase();

export function createAccountLimits(db: Database, secret: string) {
  const keyFor = (email: string) =>
    createHmac("sha256", secret).update(`auth-limit:${normaliseEmail(email)}`).digest("base64url");

  return {
    /**
     * Counts one attempt against `email`, or refuses if its window is full.
     * One statement, so concurrent requests can't all slip under the limit:
     * the update only happens while there's room (or the window is over), and
     * a refused attempt isn't counted.
     */
    async take(action: LimitAction, email: string): Promise<TakeResult> {
      const { max, windowSeconds } = ACCOUNT_LIMITS[action];
      const emailKey = keyFor(email);
      const now = sql`date_trunc('milliseconds', now())`;
      const expired = sql`${authLimit.windowStart} <= now() - make_interval(secs => ${windowSeconds})`;

      const [counted] = await db
        .insert(authLimit)
        .values({ emailKey, action, windowStart: now, count: 1 })
        .onConflictDoUpdate({
          target: [authLimit.emailKey, authLimit.action],
          set: {
            count: sql`case when ${expired} then 1 else ${authLimit.count} + 1 end`,
            windowStart: sql`case when ${expired} then ${now} else ${authLimit.windowStart} end`,
          },
          setWhere: sql`${expired} or ${authLimit.count} < ${max}`,
        })
        .returning({ windowStart: authLimit.windowStart });
      if (counted) return { ok: true, held: { action, emailKey, windowStart: counted.windowStart } };

      const windowEnd = sql`${authLimit.windowStart} + make_interval(secs => ${windowSeconds})`;
      const [row] = await db
        .select({ seconds: sql<string>`ceil(extract(epoch from ${windowEnd} - now()))` })
        .from(authLimit)
        .where(and(eq(authLimit.emailKey, emailKey), eq(authLimit.action, action)));
      return { ok: false, retryAfterSeconds: Math.max(1, Number(row?.seconds ?? windowSeconds)) };
    },

    /** Gives back an attempt that didn't count after all. Only within its own window. */
    async release(held: Held): Promise<void> {
      await db
        .update(authLimit)
        .set({ count: sql`${authLimit.count} - 1` })
        .where(
          and(
            eq(authLimit.emailKey, held.emailKey),
            eq(authLimit.action, held.action),
            eq(authLimit.windowStart, held.windowStart),
            gt(authLimit.count, 0),
          ),
        );
    },
  };
}

export type AccountLimits = ReturnType<typeof createAccountLimits>;

/** Plain-language wait, for the refusal message. */
export function waitFor(seconds: number): string {
  if (seconds < 90) return "a minute";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `${minutes} minutes`;
  return `${Math.ceil(minutes / 60)} hours`;
}
