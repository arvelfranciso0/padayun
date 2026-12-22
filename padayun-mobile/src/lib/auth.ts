import { expoClient } from '@better-auth/expo/client';
import { emailOTPClient, inferAdditionalFields } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import * as SecureStore from 'expo-secure-store';

/**
 * Where padayun-backend is reachable. Set EXPO_PUBLIC_API_URL in .env.local
 * (see .env.example). It is inlined into the bundle, so it must be read as
 * this literal `process.env.EXPO_PUBLIC_API_URL`, and it is public: never put
 * a secret in an EXPO_PUBLIC_ variable.
 *
 * In development it falls back to localhost, which reaches the API from a
 * simulator or the web build but not from a phone: a phone needs the
 * computer's LAN address. A release build refuses anything but HTTPS (§6).
 */
export const API_URL = resolveApiUrl(process.env.EXPO_PUBLIC_API_URL);

function resolveApiUrl(configured: string | undefined): string {
  const url = configured?.trim().replace(/\/+$/, '');
  if (!url) {
    if (__DEV__) return 'http://localhost:3000';
    throw new Error('EXPO_PUBLIC_API_URL is not set. A release build needs the API’s HTTPS address.');
  }
  if (!__DEV__ && !url.startsWith('https://')) {
    throw new Error('EXPO_PUBLIC_API_URL must be an https:// address in a release build.');
  }
  return url;
}

/**
 * The Better Auth client, the only way the app talks to /api/auth.
 *
 * On iOS and Android the Expo plugin keeps the session cookie in
 * expo-secure-store (Keychain / Keystore), never AsyncStorage (§6, §8d), under
 * `padayun_cookie` and `padayun_session_data`, and sends it with every request
 * along with the `expo-origin` header the server trusts. On web it stays out
 * of the way and the browser keeps the cookie.
 */
export const authClient = createAuthClient({
  baseURL: `${API_URL}/api/auth`,
  plugins: [
    expoClient({ scheme: 'padayunmobile', storagePrefix: 'padayun', storage: SecureStore }),
    emailOTPClient(),
    // The server's user.additionalFields, so `session.user.preferredName` is typed.
    inferAdditionalFields({ user: { preferredName: { type: 'string', required: false } } }),
  ],
});

export type SessionUser = NonNullable<ReturnType<typeof authClient.useSession>['data']>['user'];
