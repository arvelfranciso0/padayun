import { lt, sql } from "drizzle-orm";

import { CODE_LIMITS } from "../auth/account-limits.js";
import type { Database } from "../db/index.js";
import { authCodeFailure, authCodeSend, rateLimit, session, uploadGrant, verification } from "../db/schema/index.js";

const DAY_SECONDS = 24 * 60 * 60;

/**
 * Deletes rows that no longer mean anything, so these tables don't grow
 * forever. Every rule here matches what the code already ignores, so a purge
 * never changes an answer:
 *
 * - code sends whose window is over (the next send starts a new one);
 * - wrong-code streaks old enough to be forgotten;
 * - codes a day past their expiry (the extra day keeps "that code expired",
 *   rather than "that code isn't right", for someone who comes back late);
 * - sessions past their expiry, which Better Auth refuses anyway;
 * - per-IP rate-limit counters untouched for a day (the longest window is a
 *   minute);
 * - upload grants issued over a day ago (the upload caps look back one day).
 */
export async function purgeExpired(db: Database) {
  const ago = (seconds: number) => sql`now() - make_interval(secs => ${sql.raw(String(seconds))})`;
  const count = (result: { rowCount: number | null }) => result.rowCount ?? 0;

  return {
    codeSends: count(
      await db.delete(authCodeSend).where(lt(authCodeSend.windowStart, ago(CODE_LIMITS.sends.windowSeconds))),
    ),
    codeFailures: count(
      await db
        .delete(authCodeFailure)
        .where(lt(authCodeFailure.lastFailedAt, ago(CODE_LIMITS.wrongCodes.forgetAfterSeconds))),
    ),
    codes: count(await db.delete(verification).where(lt(verification.expiresAt, ago(DAY_SECONDS)))),
    sessions: count(await db.delete(session).where(lt(session.expiresAt, sql`now()`))),
    rateLimits: count(await db.delete(rateLimit).where(lt(rateLimit.lastRequest, Date.now() - DAY_SECONDS * 1000))),
    uploadGrants: count(await db.delete(uploadGrant).where(lt(uploadGrant.issuedAt, ago(DAY_SECONDS)))),
  };
}
