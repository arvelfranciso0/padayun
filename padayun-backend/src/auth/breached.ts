import { createHash } from "node:crypto";

import { logger } from "../lib/logger.js";
import { normalisePassword } from "./password.js";

/**
 * Whether a password is known from breaches. `undefined` means the answer
 * couldn't be had (the service is down or slow): the caller lets the
 * password through, so an outage elsewhere never stops anyone signing up.
 */
export type BreachCheck = (password: string) => Promise<boolean | undefined>;

/** Times a password must have turned up in breaches to be refused. Once is enough: it's on every attacker's list. */
const SEEN_AT_LEAST = 1;

/**
 * Have I Been Pwned's Pwned Passwords, by k-anonymity: only the first 5
 * hex characters of the password's SHA-1 leave the server, and the answer
 * is every breached hash with that prefix (hundreds), which is compared
 * here. Padding is asked for, so the answer's size says nothing either.
 * Neither the password, nor its hash, nor the prefix is logged.
 */
export function pwnedPasswords({
  fetchImpl = fetch,
  timeoutMs = 2_000,
}: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): BreachCheck {
  return async (password) => {
    const sha1 = createHash("sha1").update(normalisePassword(password), "utf8").digest("hex").toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    try {
      const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { "Add-Padding": "true", "User-Agent": "padayun-api" },
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        logger.warn({ status: res.status }, "auth: breached-password check unavailable; allowing the password");
        return undefined;
      }
      const body = await res.text();
      for (const line of body.split("\n")) {
        const [hash, count] = line.trim().split(":");
        if (hash === suffix) return Number(count) >= SEEN_AT_LEAST;
      }
      return false;
    } catch (err) {
      logger.warn({ reason: err instanceof Error ? err.name : "unknown" }, "auth: breached-password check unavailable; allowing the password");
      return undefined;
    }
  };
}

/** No breach checking: for tests, and for a server where PWNED_PASSWORDS_CHECK turns it off. */
export const noBreachCheck: BreachCheck = async () => false;
