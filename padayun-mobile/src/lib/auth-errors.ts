/**
 * What an auth call can come back with: Better Auth's `{ code, message, status }`.
 * The codes are padayun-backend's (src/auth) and Better Auth's own.
 */
export type AuthError = { code?: string; message?: string; status?: number } | null | undefined;

/**
 * Codes whose message the backend writes for people to read. Their message is
 * shown as it is; it already says what to do next.
 */
const SERVER_WORDED = new Set([
  'WEAK_PASSWORD',
  'BREACHED_PASSWORD',
  'SAME_PASSWORD',
  'TOO_MANY_WRONG_PASSWORDS',
  'PASSWORD_REQUIRED',
  'TOO_MANY_CODES',
  'TOO_MANY_WRONG_CODES',
  'BODY_TOO_LARGE',
]);

/** Better Auth's codes, in the app's words. Its own messages are terse English meant for developers. */
const WORDS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'That email and password don’t match. Check both, or reset your password.',
  INVALID_EMAIL: 'That email looks incomplete, like name@school.edu.',
  INVALID_OTP: 'That code isn’t right. Check the latest email and try again.',
  OTP_EXPIRED: 'That code has expired. Ask for a new one below.',
  TOO_MANY_ATTEMPTS: 'That code has had too many tries. Ask for a new one below.',
  // Change password and delete account: the current password didn't match.
  INVALID_PASSWORD: 'That isn’t your current password. Check it, or reset it by email.',
  // Changing email or password, or deleting, needs a recent login.
  SESSION_EXPIRED: 'For your safety, log in again before changing this.',
};

export const OFFLINE = 'We can’t reach Padayon right now. Check your connection and try again.';
const OUR_SIDE = 'Something went wrong on our side. Try again in a moment.';
const TOO_FAST = 'That’s a lot of tries in a short time. Wait a minute, then try again.';
const GENERIC = 'That didn’t work. Check what you entered and try again.';

/**
 * A sentence for any failed auth call: never a raw server error, never "an
 * error occurred" (CLAUDE.md §2).
 */
export function authMessage(error: AuthError): string {
  const code = error?.code;
  if (code && SERVER_WORDED.has(code) && error?.message) return error.message;
  if (code && WORDS[code]) return WORDS[code];
  const status = error?.status ?? 0;
  if (status === 429) return TOO_FAST;
  if (status >= 500) return OUR_SIDE;
  if (status === 0) return OFFLINE;
  return GENERIC;
}

/**
 * Runs an auth call and returns its error, or null when it worked. Better
 * Auth's client answers HTTP errors as `{ error }` but rejects when the
 * request never gets an answer (offline, wrong API_URL); that becomes
 * `status: 0`, which reads as "can't reach Padayon".
 */
export async function attempt(call: () => Promise<{ error: AuthError }>): Promise<AuthError> {
  try {
    const { error } = await call();
    return error ?? null;
  } catch {
    return { status: 0 };
  }
}
