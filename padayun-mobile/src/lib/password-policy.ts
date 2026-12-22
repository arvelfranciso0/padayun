/**
 * The password policy, for live feedback as someone types. A mirror of
 * padayun-backend's src/auth/password.ts, which is the authority: the
 * server checks every new password again, and also against passwords known
 * from breaches, which only it can do. Keep the two in step.
 *
 * 12 to 128 characters, any characters at all (spaces, symbols, any script,
 * emoji), no "one uppercase and a symbol" rules; not common, not a run or a
 * repetition, not mostly the person's own name or email.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export type PasswordContext = { email?: string; name?: string };

/** NFKC, as the server measures and hashes. Hermes builds without Intl may lack normalize: then as typed. */
const normalise = (v: string) => (typeof v.normalize === 'function' ? v.normalize('NFKC') : v);

/** Characters as people count them: code points, so an emoji is one. */
export const passwordLength = (v: string) => [...normalise(v)].length;

/** The offline floor of the server's list; the server's breach check catches the rest. */
const COMMON = new Set([
  'passwordpassword',
  'password1234',
  'password12345',
  'password123456',
  'password123!',
  'passw0rd1234',
  '123456789012',
  '1234567890123',
  '12345678901234',
  'qwertyuiop12',
  'qwertyuiop123',
  'qwertyuiopasdf',
  'qwertyuiopasdfghjkl',
  'qwertyuiopasdfghjklzxcvbnm',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  '1qaz2wsx3edc4rfv',
  'q1w2e3r4t5y6',
  'zaq12wsxcde3',
  'iloveyou1234',
  'iloveyouiloveyou',
  'letmeinletmein',
  'welcome12345',
  'welcome123456',
  'changeme1234',
  'administrator',
  'administrator1',
  'abc123abc123',
  'trustno1trustno1',
  'football1234',
  'baseball1234',
  'basketball12',
  'superman1234',
  'sunshine1234',
  'princess1234',
  'monkey123456',
  'dragon123456',
  'starwars1234',
  'computer1234',
  'whatever1234',
  'correcthorsebatterystaple',
  'correct horse battery staple',
  'mahalkita1234',
  'iloveyoumahal',
]);

const SERVICE_WORDS = ['padayon', 'padayun'];

const fold = (s: string) => s.toLowerCase().replace(/[\s\-_.]+/g, '');

function isRepetition(folded: string): boolean {
  for (let size = 1; size <= 4; size++) {
    const unit = folded.slice(0, size);
    if (unit.length === size && unit.repeat(Math.ceil(folded.length / size)).slice(0, folded.length) === folded) return true;
  }
  return false;
}

function isRun(folded: string): boolean {
  const codes = [...folded].map((c) => c.codePointAt(0)!);
  if (codes.length < 2) return false;
  const step = codes[1]! - codes[0]!;
  if (Math.abs(step) !== 1) return false;
  for (let i = 1; i < codes.length; i++) {
    const a = codes[i - 1]!;
    const b = codes[i]!;
    const digits = a >= 48 && a <= 57 && b >= 48 && b <= 57;
    const d = digits ? (b - a + 10) % 10 : b - a;
    if (d !== (digits ? (step + 10) % 10 : step)) return false;
  }
  return true;
}

function personalWords({ email, name }: PasswordContext): string[] {
  const words = new Set<string>();
  const address = email?.trim().toLowerCase();
  if (address) {
    words.add(fold(address));
    const [local, domain] = address.split('@');
    if (local) {
      words.add(fold(local));
      for (const part of local.split(/[^\p{L}\p{N}]+/u)) words.add(fold(part));
    }
    const site = domain?.split('.')[0];
    if (site) words.add(fold(site));
  }
  for (const part of name?.split(/\s+/) ?? []) words.add(fold(part));
  return [...words].filter((w) => [...w].length >= 4);
}

function mostlyMadeOf(folded: string, words: readonly string[]): boolean {
  let rest = folded;
  for (const w of [...words].sort((a, b) => b.length - a.length)) rest = rest.split(w).join('');
  return rest !== folded && [...rest].length < 8;
}

/** Whether it's long enough and short enough. */
export const longEnough = (v: string) => passwordLength(v) >= PASSWORD_MIN && passwordLength(v) <= PASSWORD_MAX;

/** Whether it's not common, a run, a repetition, or mostly the person's name, email or the app's name. */
export function hardToGuess(v: string, context: PasswordContext = {}): boolean {
  const n = normalise(v);
  if (/[\p{Cc}]/u.test(n)) return false;
  const folded = fold(n);
  // Mirrors the server: at least 8 characters besides spaces and "- _ .".
  if ([...folded].length < 8) return false;
  if (COMMON.has(n.toLowerCase()) || COMMON.has(folded) || isRepetition(folded) || isRun(folded)) return false;
  return !mostlyMadeOf(folded, SERVICE_WORDS) && !mostlyMadeOf(folded, personalWords(context));
}

/** What the field says when the password breaks a rule, or undefined when it passes. */
export function passwordIssue(v: string, context: PasswordContext = {}): string | undefined {
  const length = passwordLength(v);
  if (length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters. A few words together works well.`;
  if (length > PASSWORD_MAX) return `Use ${PASSWORD_MAX} characters or fewer.`;
  if (/[\p{Cc}]/u.test(normalise(v))) return 'Use letters, numbers, spaces and symbols only: no tabs or line breaks.';
  if (!hardToGuess(v, context)) return 'That’s too easy to guess. Try a few words that mean something only to you.';
  return undefined;
}

export type Strength = { score: 0 | 1 | 2 | 3; label: 'Too weak' | 'Fair' | 'Good' | 'Strong' };

/**
 * A rough guide to how hard it is to guess, for the meter: length counts
 * most, then several words, then a mix of kinds of character. Not a promise:
 * the server also refuses passwords known from breaches.
 */
export function passwordStrength(v: string, context: PasswordContext = {}): Strength {
  if (passwordIssue(v, context)) return { score: 0, label: 'Too weak' };
  const length = passwordLength(v);
  const words = normalise(v).trim().split(/\s+/).filter((w) => w.length >= 3).length;
  const kinds = [/\p{Ll}/u, /\p{Lu}/u, /\p{N}/u, /[^\p{L}\p{N}\s]/u, /\s/].filter((r) => r.test(v)).length;
  if (length >= 20 || words >= 4 || (length >= 16 && kinds >= 3)) return { score: 3, label: 'Strong' };
  if (length >= 16 || words >= 3 || kinds >= 3) return { score: 2, label: 'Good' };
  return { score: 1, label: 'Fair' };
}
