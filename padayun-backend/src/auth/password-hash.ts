import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import { verifyPassword as verifyScrypt } from "better-auth/crypto";

/**
 * Password storage: Argon2id, with Node's built-in implementation (no native
 * add-on). Every password Better Auth hashes or checks comes through here
 * (`emailAndPassword.password` in auth/index.ts), and so does the password
 * claimed on email verification.
 *
 * Parameters: OWASP's Password Storage Cheat Sheet's Argon2id baseline,
 * 19 MiB of memory, 2 passes, 1 lane, which is about 30 ms here: cheap
 * enough that a burst of logins doesn't starve the API of memory, and the
 * same strength as OWASP's other recommended settings. Raising them later
 * is safe: a hash made with older parameters still verifies, and is made
 * again with the new ones the next time its owner logs in (`needsRehash`).
 *
 * Accounts from before this change hold Better Auth's scrypt hashes
 * ("salt:key" in hex). They still verify, and become Argon2id at their
 * owner's next login, so nobody has to reset a password for the change.
 */
export const ARGON2ID = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32, saltLength: 16 } as const;

/** Both formats NFKC-normalise first, as Better Auth's scrypt did: the same password typed on two keyboards is one password. */
const normalise = (text: string) => text.normalize("NFKC");

const argon2Async = promisify(argon2);

type Params = { memory: number; passes: number; parallelism: number };

async function derive(password: string, salt: Buffer, params: Params, tagLength: number): Promise<Buffer> {
  return argon2Async("argon2id", {
    message: normalise(password),
    nonce: salt,
    memory: params.memory,
    passes: params.passes,
    parallelism: params.parallelism,
    tagLength,
  });
}

const b64 = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

/** A new hash, in the standard PHC string form: `$argon2id$v=19$m=…,t=…,p=…$salt$hash`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(ARGON2ID.saltLength);
  const key = await derive(password, salt, ARGON2ID, ARGON2ID.tagLength);
  return `$argon2id$v=19$m=${ARGON2ID.memory},t=${ARGON2ID.passes},p=${ARGON2ID.parallelism}$${b64(salt)}$${b64(key)}`;
}

const PHC = /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,3})\$([A-Za-z0-9+/]{16,})\$([A-Za-z0-9+/]{16,})$/;

/** The parts of an Argon2id hash, or undefined when it isn't one (an older scrypt hash, or junk). */
function parse(hash: string) {
  const m = PHC.exec(hash);
  if (!m) return undefined;
  const [, memory, passes, parallelism, salt, key] = m;
  return {
    params: { memory: Number(memory), passes: Number(passes), parallelism: Number(parallelism) },
    salt: Buffer.from(salt!, "base64"),
    key: Buffer.from(key!, "base64"),
  };
}

/**
 * Whether `password` is the one `hash` was made from, in constant time.
 * A hash in neither format answers false, never throws: a broken row is a
 * failed login, not a 500.
 */
export async function verifyPassword({ hash, password }: { hash: string; password: string }): Promise<boolean> {
  const parsed = parse(hash);
  if (parsed) {
    // Refuse parameters far outside anything we ever wrote, so a tampered row can't make one check eat the server.
    const { memory, passes, parallelism } = parsed.params;
    if (memory > 262_144 || passes > 10 || parallelism > 8 || parsed.key.length < 16 || parsed.key.length > 64) return false;
    const key = await derive(password, parsed.salt, parsed.params, parsed.key.length);
    return timingSafeEqual(key, parsed.key);
  }
  if (/^[0-9a-f]+:[0-9a-f]+$/.test(hash)) {
    return verifyScrypt({ hash, password }).catch(() => false);
  }
  return false;
}

/** Whether a stored hash should be made again: an older algorithm, or Argon2id with other parameters than today's. */
/**
 * How long a refused sign-in takes, at least. The three ways to be refused
 * cost different amounts: an unknown email hashes a dummy password (about
 * 65 ms here), a wrong password checks an Argon2id hash (about 80 ms), and a
 * wrong password on an account not upgraded yet checks a scrypt hash (about
 * 160 ms). Without a floor, those gaps tell an attacker which emails have
 * accounts. Waiting rather than doing dummy work keeps the floor cheap for
 * the server. A server too busy to finish a scrypt check inside the floor
 * leaks the gap again, so the floor sits well above the slowest path.
 */
export const REFUSAL_FLOOR_MS = 400;

/**
 * The hasher Better Auth uses: every hash (sign-up, and the dummy hash for an
 * unknown email) and every failed check takes at least `floorMs`. A
 * successful check isn't padded; the caller learns it succeeded anyway.
 */
export function paddedHasher(floorMs: number = REFUSAL_FLOOR_MS) {
  return {
    hash: async (password: string) => (await Promise.all([hashPassword(password), sleep(floorMs)]))[0],
    verify: async (input: { hash: string; password: string }) => {
      const started = performance.now();
      const ok = await verifyPassword(input);
      if (!ok) await sleep(Math.max(0, floorMs - (performance.now() - started)));
      return ok;
    },
  };
}

export function needsRehash(hash: string): boolean {
  const parsed = parse(hash);
  if (!parsed) return true;
  const { memory, passes, parallelism } = parsed.params;
  return (
    memory !== ARGON2ID.memory ||
    passes !== ARGON2ID.passes ||
    parallelism !== ARGON2ID.parallelism ||
    parsed.key.length !== ARGON2ID.tagLength ||
    parsed.salt.length !== ARGON2ID.saltLength
  );
}
