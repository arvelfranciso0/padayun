import { Platform } from 'react-native';

import { API_URL, authClient } from './auth';
import { OFFLINE } from './auth-errors';

/**
 * A request the API refused, or one that never got there (status 0). The
 * message is the server's own plain-language one, safe to show as is: the API
 * never sends stack traces (CLAUDE.md §2).
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Figures that come with some refusals, such as how far a plan is from fitting. */
    readonly details: Readonly<Record<string, number | null>> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Only the numbers (or nulls) in an error's details: nothing else from the body is trusted to render. */
function numbersOnly(value: unknown): Record<string, number | null> {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v === null || (typeof v === 'number' && Number.isFinite(v))),
  ) as Record<string, number | null>;
}

const SIGNED_OUT = 'You’ve been signed out. Log in again to carry on.';
const SERVER_TROUBLE = 'Padayon is having trouble right now. Try again in a minute.';

/**
 * Calls padayun-backend as the signed-in user.
 *
 * On iOS and Android the session cookie lives in expo-secure-store, so it is
 * read from there and sent by hand, with `credentials: 'omit'` keeping the
 * platform's own cookie jar out of it (Better Auth's Expo guide). On web the
 * browser holds the cookie and sends it for `credentials: 'include'`.
 */
export async function api<T>(path: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (Platform.OS !== 'web') {
    const cookie = await authClient.getCookie();
    if (cookie) headers.Cookie = cookie;
  }

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      credentials: Platform.OS === 'web' ? 'include' : 'omit',
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'offline', OFFLINE);
  }

  if (res.status === 401) {
    // The session is gone on the server: re-check it, and the root layout's
    // guard sends the user to login.
    authClient.$store.notify('$sessionSignal');
    throw new ApiError(401, 'unauthenticated', SIGNED_OUT);
  }
  if (!res.ok) {
    const error = await res
      .json()
      .then((json: { error?: { code?: unknown; message?: unknown; details?: unknown } }) => json.error)
      .catch(() => undefined);
    const code = typeof error?.code === 'string' ? error.code : 'http_error';
    const message = typeof error?.message === 'string' && res.status < 500 ? error.message : SERVER_TROUBLE;
    throw new ApiError(res.status, code, message, numbersOnly(error?.details));
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** What to show for a failed request: the API's message, or a plain one for anything else. */
export function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : SERVER_TROUBLE;
}
