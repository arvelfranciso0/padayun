import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Small JSON values kept on this device across restarts: tonight's sessions
 * for studying offline, and finished sessions waiting to reach the server
 * (CLAUDE.md §8c). AsyncStorage is not encrypted, so nothing sensitive goes
 * here: no tokens (those live in SecureStore, §6), no email, only the
 * student's study notes and session ids.
 *
 * Keys are `padayun:<area>:<userId>`, so one account never reads another's.
 */

export type Area = 'tonight' | 'outbox';

const PREFIX = 'padayun:';
const key = (area: Area, userId: string) => `${PREFIX}${area}:${userId}`;

export async function loadJson<T>(area: Area, userId: string): Promise<T | undefined> {
  try {
    const text = await AsyncStorage.getItem(key(area, userId));
    return text === null ? undefined : (JSON.parse(text) as T);
  } catch {
    // Unreadable (a half-written value from a crash): as good as nothing saved.
    return undefined;
  }
}

export async function saveJson(area: Area, userId: string, value: unknown): Promise<void> {
  await AsyncStorage.setItem(key(area, userId), JSON.stringify(value));
}

export async function removeJson(area: Area, userId: string): Promise<void> {
  await AsyncStorage.removeItem(key(area, userId));
}

/**
 * Deletes what `area` holds for every account but `keep` (every account,
 * when `keep` is undefined, as on logging out): the next person on this
 * phone mustn't find someone else's study notes.
 */
export async function forgetOtherUsersIn(area: Area, keep: string | undefined): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  const prefix = `${PREFIX}${area}:`;
  const doomed = keys.filter((k) => k.startsWith(prefix) && k !== (keep === undefined ? undefined : key(area, keep)));
  if (doomed.length) await AsyncStorage.multiRemove(doomed);
}
