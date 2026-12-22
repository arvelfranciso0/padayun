/**
 * The password policy, enforced here because the app's checks can be
 * skipped by anyone calling the API directly. Follows NIST SP 800-63B and
 * OWASP's Authentication Cheat Sheet:
 *
 * - 12 to 128 characters, counted as characters people see (Unicode code
 *   points after NFKC), never silently cut short.
 * - Any characters: letters, digits, spaces, symbols, any script, emoji.
 *   No "one uppercase, one symbol" rules: they push people to Password1!.
 * - Not a password that's common, a run or a repetition, or built from the
 *   person's own email or name, or "padayon".
 * - Not one known from breaches (breached.ts), checked last and on the
 *   server only.
 *
 * Mirrored in the app's password-policy.ts for live feedback. This file is
 * the authority.
 */
export const PASSWORD_LENGTH = { min: 12, max: 128 } as const;

/**
 * Better Auth checks lengths itself, in UTF-16 units. Ours (code points)
 * is the real limit; these just keep its own checks from refusing
 * something ours allows: a code point is at most 2 units.
 */
export const BETTER_AUTH_LENGTH = { min: PASSWORD_LENGTH.min, max: PASSWORD_LENGTH.max * 2 } as const;

export type PasswordContext = { email?: string | undefined; name?: string | undefined };

export type PasswordProblem = { code: "WEAK_PASSWORD" | "BREACHED_PASSWORD"; message: string };

/** The same text the app and the server measure: what the hasher hashes. */
export const normalisePassword = (text: string) => text.normalize("NFKC");

/** Characters as people count them: code points, so an emoji is one, not two. */
export const passwordLength = (password: string) => [...normalisePassword(password)].length;

/**
 * Passwords long enough to pass the length rule that are still among the
 * most used. Breach checking (breached.ts) catches the rest; this list is
 * the offline floor, so the obvious ones are refused even if that service
 * can't be reached.
 */
const COMMON = new Set([
  "passwordpassword",
  "password1234",
  "password12345",
  "password123456",
  "password123!",
  "passw0rd1234",
  "123456789012",
  "1234567890123",
  "12345678901234",
  "qwertyuiop12",
  "qwertyuiop123",
  "qwertyuiopasdf",
  "qwertyuiopasdfghjkl",
  "qwertyuiopasdfghjklzxcvbnm",
  "1q2w3e4r5t6y",
  "1qaz2wsx3edc",
  "1qaz2wsx3edc4rfv",
  "q1w2e3r4t5y6",
  "zaq12wsxcde3",
  "iloveyou1234",
  "iloveyouiloveyou",
  "letmeinletmein",
  "welcome12345",
  "welcome123456",
  "changeme1234",
  "administrator",
  "administrator1",
  "abc123abc123",
  "trustno1trustno1",
  "football1234",
  "baseball1234",
  "basketball12",
  "superman1234",
  "sunshine1234",
  "princess1234",
  "monkey123456",
  "dragon123456",
  "starwars1234",
  "computer1234",
  "whatever1234",
  "correcthorsebatterystaple",
  "correct horse battery staple",
  "mahalkita1234",
  "iloveyoumahal",
]);

/** Words too tied to this app or this service to protect anything. */
const SERVICE_WORDS = ["padayon", "padayun"];

/** Lowercased, with spaces and the usual separators taken out: "Pass word-1234" and "password1234" are one password. */
/** Characters left once spaces and "- _ ." are taken out: the same 8 that `mostlyMadeOf` asks to remain. */
const MEANINGFUL_MIN = 8;

const fold = (s: string) => s.toLowerCase().replace(/[\s\-_.]+/g, "");

/** One character, or one short chunk, over and over: "aaaaaaaaaaaa", "abcabcabcabc", "ha ha ha ha ha ". */
function isRepetition(folded: string): boolean {
  for (let size = 1; size <= 4; size++) {
    const unit = folded.slice(0, size);
    if (unit.length === size && unit.repeat(Math.ceil(folded.length / size)).slice(0, folded.length) === folded) return true;
  }
  return false;
}

/** A straight run up or down the alphabet or the digits: "abcdefghijkl", "987654321098". */
function isRun(folded: string): boolean {
  const codes = [...folded].map((c) => c.codePointAt(0)!);
  const step = codes[1]! - codes[0]!;
  if (Math.abs(step) !== 1) return false;
  // Digits may wrap ("890123"): compare modulo 10 for them.
  for (let i = 1; i < codes.length; i++) {
    const a = codes[i - 1]!;
    const b = codes[i]!;
    const digits = a >= 48 && a <= 57 && b >= 48 && b <= 57;
    const d = digits ? (b - a + 10) % 10 : b - a;
    if (d !== (digits ? (step + 10) % 10 : step)) return false;
  }
  return true;
}

/** The person's own details, as words worth checking for: the email's name part and domain name, and their name's parts. */
function personalWords(context: PasswordContext): string[] {
  const words = new Set<string>();
  const email = context.email?.trim().toLowerCase();
  if (email) {
    words.add(fold(email));
    const [local, domain] = email.split("@");
    if (local) {
      words.add(fold(local));
      for (const part of local.split(/[^\p{L}\p{N}]+/u)) words.add(fold(part));
    }
    const site = domain?.split(".")[0];
    if (site) words.add(fold(site));
  }
  for (const part of context.name?.split(/\s+/) ?? []) words.add(fold(part));
  // Short pieces would refuse too much ("li", "ed"): only words of 4 or more.
  return [...words].filter((w) => [...w].length >= 4);
}

/**
 * The first rule `password` breaks, worded for the person typing it, or
 * null when it passes. Local rules only: breach checking is separate,
 * since it goes over the network.
 */
export function passwordProblem(password: string, context: PasswordContext = {}): PasswordProblem | null {
  const weak = (message: string): PasswordProblem => ({ code: "WEAK_PASSWORD", message });
  const length = passwordLength(password);
  if (length < PASSWORD_LENGTH.min) {
    return weak(`Use at least ${PASSWORD_LENGTH.min} characters. A few words together is easy to remember and hard to guess.`);
  }
  if (length > PASSWORD_LENGTH.max) return weak(`Use ${PASSWORD_LENGTH.max} characters or fewer.`);
  // Control characters (tabs, line breaks, invisible codes) can't be typed back reliably on another device.
  if (/[\p{Cc}]/u.test(normalisePassword(password))) {
    return weak("Use letters, numbers, spaces and symbols only: no tabs or line breaks.");
  }

  const folded = fold(normalisePassword(password));
  // Spaces and the separators fold drops ("- _ .") are welcome between words, but they aren't the password.
  if ([...folded].length < MEANINGFUL_MIN) {
    return weak("Most of that is spaces or dashes. Put words, letters or numbers in it too.");
  }
  if (COMMON.has(normalisePassword(password).toLowerCase()) || COMMON.has(folded) || isRepetition(folded) || isRun(folded)) {
    return weak("That password is too common or too easy to guess. Try a few words that mean something only to you.");
  }
  if (mostlyMadeOf(folded, SERVICE_WORDS)) {
    return weak("Don’t build your password around the app’s name. Try a few words that mean something only to you.");
  }
  if (mostlyMadeOf(folded, personalWords(context))) {
    return weak("Don’t build your password around your name or email. Try a few words that mean something only to you.");
  }
  return null;
}

/** Fewer characters than this left once the given words are taken out, and the words are most of the password. */
const MIN_REST = 8;

/** Whether `folded` holds any of `words` and, without them, is under MIN_REST characters: "Mika Larsen 2027" is mostly a name. */
function mostlyMadeOf(folded: string, words: readonly string[]): boolean {
  let rest = folded;
  for (const w of [...words].sort((a, b) => b.length - a.length)) rest = rest.split(w).join("");
  return rest !== folded && [...rest].length < MIN_REST;
}
