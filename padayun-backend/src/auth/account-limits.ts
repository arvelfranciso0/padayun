import { createHmac } from "node:crypto";

import { and, eq, gt, type SQL, sql } from "drizzle-orm";

import type { Database } from "../db/index.js";
import { authCodeFailure, type authCodeKind, authCodeSend } from "../db/schema/index.js";

/**
 * Per-account limits on codes, independent of IP.
 *
 * The email-otp plugin allows 3 guesses per code, but asking for a new code
 * starts that over, and Better Auth's rate limits are per IP. Someone with
 * enough addresses could keep guessing at one account's codes forever. These
 * count per email instead, across every code sent to it, and per kind of
 * code, so using up one kind can't lock the owner out of another.
 *
 * Anyone who knows an address can spend its limits, so they are built to
 * slow guessing down without locking the owner out for long:
 *
 * - Sends: a fixed window per kind.
 * - Wrong codes: no hard cap. Past the first few, each wrong code in a row
 *   doubles the wait before the next guess, up to an hour. Brute force stays
 *   slow (about 30 guesses a day at a million codes, and every 3 need a new
 *   code, which emails the owner), while someone who only wants to lock the
 *   owner out gets at most an hour after they stop. A right code clears the
 *   streak, and a day without a wrong code forgets it.
 *
 * A refused guess or send isn't counted, so hammering at a paused address
 * doesn't make the pause longer.
 *
 * Wrong passwords use the same streak, with more room for typos and a
 * lower cap: a password has far more guesses to get through than a code,
 * and being kept out of your own account is worse than waiting for a code.
 * Past 10 in a row the waits double from a minute up to 15 minutes, so an
 * attacker spreading guesses over many IPs gets about a hundred a day,
 * against a 12-character password that isn't on any breach list, while the
 * owner is never paused for more than 15 minutes after the attacker stops.
 * A right password clears the streak, and so does resetting it by email.
 *
 * They are two streaks, not one. Kind "password" is logging in, which anyone
 * who knows the address can try. Kind "session_password" is the current
 * password asked for by changing it or deleting the account, which only a
 * signed-in session can try. Kept apart, a stranger failing to log in can't
 * stop the owner changing their password from a phone that's still signed
 * in, which is just when they'd want to; and someone holding an unlocked
 * phone can't pause the owner's logins by guessing there.
 */
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A streak rule: how many wrong in a row are free, then how the wait grows, and when the streak is forgotten. */
export type StreakRule = { free: number; firstDelaySeconds: number; maxDelaySeconds: number; forgetAfterSeconds: number };

export const CODE_LIMITS = {
  /** Codes emailed to one address, per kind. */
  sends: { max: 5, windowSeconds: HOUR },
  wrongCodes: {
    /** Wrong codes in a row before any wait. One code allows 3, so this covers a typo or two across a resend. */
    free: 5,
    /** The wait after the first wrong code past `free`. Each one after doubles it. */
    firstDelaySeconds: MINUTE,
    maxDelaySeconds: HOUR,
    /** A streak is forgotten this long after its latest wrong code. */
    forgetAfterSeconds: DAY,
  },
  wrongPasswords: { free: 10, firstDelaySeconds: MINUTE, maxDelaySeconds: 15 * MINUTE, forgetAfterSeconds: DAY },
} as const satisfies { wrongCodes: StreakRule; wrongPasswords: StreakRule; sends: object };

export type CodeKind = (typeof authCodeKind.enumValues)[number];

/** The kinds whose attempts are passwords, not emailed codes. */
export const PASSWORD_KINDS: readonly CodeKind[] = ["password", "session_password"];

/** The streak rule for a kind of attempt. */
export const streakRule = (kind: CodeKind): StreakRule =>
  PASSWORD_KINDS.includes(kind) ? CODE_LIMITS.wrongPasswords : CODE_LIMITS.wrongCodes;

/** One counted attempt, so it can be given back (or, for a right code, cleared). */
export type Held = { limit: "send" | "failure"; kind: CodeKind; emailKey: string; stamp: Date };

export type TakeResult = { ok: true; held: Held } | { ok: false; retryAfterSeconds: number };

/** How Better Auth stores an email: lowercased. Trimmed too, so " Mika@uni.edu" can't dodge the count. */
export const normaliseEmail = (email: string) => email.trim().toLowerCase();

/** Past this, the doubling would only overflow: 2^12 minutes is far over the cap. */
const MAX_DOUBLINGS = 12;

/**
 * Seconds a guess must wait after `failures` wrong ones in a row. The same
 * rule as `waitAfter` below, which is what's enforced; this is for messages
 * and tests.
 */
export function delayAfter(failures: number, kind: CodeKind = "verification"): number {
  const { free, firstDelaySeconds, maxDelaySeconds } = streakRule(kind);
  if (failures < free) return 0;
  return Math.min(maxDelaySeconds, firstDelaySeconds * 2 ** Math.min(failures - free, MAX_DOUBLINGS));
}

/** A constant of ours, inlined so Postgres knows its type. Never user input. */
const num = (n: number) => sql.raw(String(n));

/** `delayAfter` in SQL, for a row's failure count. Only meaningful once `failures >= free`. */
const waitAfter = (failures: SQL, rule: StreakRule) =>
  sql`least(${num(rule.maxDelaySeconds)}, ${num(rule.firstDelaySeconds)} * power(2, least(${failures} - ${num(rule.free)}, ${num(MAX_DOUBLINGS)})))`;

export function createAccountLimits(db: Database, secret: string) {
  const keyFor = (email: string) =>
    createHmac("sha256", secret)
      .update(`auth-limit:${normaliseEmail(email)}`)
      .digest("base64url");
  const now = sql`date_trunc('milliseconds', now())`;
  const refusal = (seconds: string | undefined, fallback: number): TakeResult => ({
    ok: false,
    retryAfterSeconds: Math.max(1, Math.ceil(Number(seconds ?? fallback))),
  });

  return {
    /**
     * Counts one code sent to `email`, or refuses if its window is full. One
     * statement, so concurrent requests can't all slip under the limit: the
     * update only happens while there's room (or the window is over), and a
     * refused send isn't counted.
     */
    async takeSend(kind: CodeKind, email: string): Promise<TakeResult> {
      const { max, windowSeconds } = CODE_LIMITS.sends;
      const t = authCodeSend;
      const emailKey = keyFor(email);
      const expired = sql`${t.windowStart} <= now() - make_interval(secs => ${num(windowSeconds)})`;

      const [counted] = await db
        .insert(t)
        .values({ emailKey, kind, windowStart: now, count: 1 })
        .onConflictDoUpdate({
          target: [t.emailKey, t.kind],
          set: {
            count: sql`case when ${expired} then 1 else ${t.count} + 1 end`,
            windowStart: sql`case when ${expired} then ${now} else ${t.windowStart} end`,
          },
          setWhere: sql`${expired} or ${t.count} < ${num(max)}`,
        })
        .returning({ windowStart: t.windowStart });
      if (counted) return { ok: true, held: { limit: "send", kind, emailKey, stamp: counted.windowStart } };

      const windowEnd = sql`${t.windowStart} + make_interval(secs => ${num(windowSeconds)})`;
      const [row] = await db
        .select({ seconds: sql<string>`extract(epoch from ${windowEnd} - now())` })
        .from(t)
        .where(and(eq(t.emailKey, emailKey), eq(t.kind, kind)));
      return refusal(row?.seconds, windowSeconds);
    },

    /**
     * Counts one guess at a `kind` code for `email` as wrong, before it is
     * compared, or refuses if the streak says to wait. Counted first and given
     * back once it passes, so concurrent guesses can't all start under the
     * limit. The previous time is kept so `release` can undo it exactly.
     */
    async takeFailure(kind: CodeKind, email: string): Promise<TakeResult> {
      const t = authCodeFailure;
      const rule = streakRule(kind);
      const { free, firstDelaySeconds, forgetAfterSeconds } = rule;
      const emailKey = keyFor(email);
      const forgotten = sql`${t.lastFailedAt} <= now() - make_interval(secs => ${num(forgetAfterSeconds)})`;
      const due = sql`${t.lastFailedAt} + make_interval(secs => ${waitAfter(sql`${t.failures}`, rule)})`;

      const [counted] = await db
        .insert(t)
        .values({ emailKey, kind, failures: 1, lastFailedAt: now })
        .onConflictDoUpdate({
          target: [t.emailKey, t.kind],
          // Postgres evaluates every SET against the row as it was, so
          // previousFailedAt gets the old lastFailedAt.
          set: {
            failures: sql`case when ${forgotten} then 1 else ${t.failures} + 1 end`,
            previousFailedAt: sql`${t.lastFailedAt}`,
            lastFailedAt: now,
          },
          setWhere: sql`${forgotten} or ${t.failures} < ${num(free)} or ${due} <= now()`,
        })
        .returning({ lastFailedAt: t.lastFailedAt });
      if (counted) return { ok: true, held: { limit: "failure", kind, emailKey, stamp: counted.lastFailedAt } };

      const [row] = await db
        .select({ seconds: sql<string>`extract(epoch from ${due} - now())` })
        .from(t)
        .where(and(eq(t.emailKey, emailKey), eq(t.kind, kind)));
      return refusal(row?.seconds, firstDelaySeconds);
    },

    /**
     * Gives back an attempt that didn't count after all. Only if nothing was
     * counted since, so it never undoes someone else's: at worst it leaves
     * one extra.
     */
    async release(held: Held): Promise<void> {
      if (held.limit === "send") {
        const t = authCodeSend;
        await db
          .update(t)
          .set({ count: sql`${t.count} - 1` })
          .where(
            and(eq(t.emailKey, held.emailKey), eq(t.kind, held.kind), eq(t.windowStart, held.stamp), gt(t.count, 0)),
          );
        return;
      }
      const t = authCodeFailure;
      await db
        .update(t)
        .set({
          failures: sql`${t.failures} - 1`,
          lastFailedAt: sql`coalesce(${t.previousFailedAt}, ${t.lastFailedAt})`,
          previousFailedAt: null,
        })
        .where(
          and(eq(t.emailKey, held.emailKey), eq(t.kind, held.kind), eq(t.lastFailedAt, held.stamp), gt(t.failures, 0)),
        );
    },

    /** A right code: the streak of wrong ones for that kind is over. */
    async clearFailures(held: Held): Promise<void> {
      await db
        .delete(authCodeFailure)
        .where(and(eq(authCodeFailure.emailKey, held.emailKey), eq(authCodeFailure.kind, held.kind)));
    },

    /** Ends an address's streak of one kind: a password reset ends a streak of wrong passwords. */
    async clearStreak(kind: CodeKind, email: string): Promise<void> {
      await db.delete(authCodeFailure).where(and(eq(authCodeFailure.emailKey, keyFor(email)), eq(authCodeFailure.kind, kind)));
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
