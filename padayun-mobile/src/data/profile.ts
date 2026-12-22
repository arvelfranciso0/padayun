import { authClient } from '@/lib/auth';

import { createStore } from './store';

export type Profile = {
  name: string;
  /** What Home calls them: "Hello, Mika". */
  preferredName: string;
  email: string;
  /** Local file URI of the chosen photo, or null for the initial. */
  photo: string | null;
};

/**
 * Edits made on Edit profile and the change-email screen, laid over the
 * signed-in user for this session only. Those screens aren't wired to the
 * backend yet (`updateUser` / `changeEmail` come with the account flows), so
 * an edit shows at once on Account and Home but isn't saved. The photo never
 * leaves the phone.
 */
const edits = createStore<Partial<Profile>>({});

/** The signed-in profile: Better Auth's session user, plus this session's unsaved edits. */
export function useProfile(): Profile {
  const { data } = authClient.useSession();
  const local = edits.use();
  const user = data?.user;
  const name = user?.name ?? '';

  return {
    name,
    preferredName: user?.preferredName || firstName(name),
    email: user?.email ?? '',
    photo: null,
    ...local,
  };
}

export const updateProfile = edits.update;

/** On logout: the next person to sign in on this phone must not see these. */
export const clearProfileEdits = () => edits.set({});

/** Home's fallback greeting when no preferred name was given. */
function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** The avatar letter. */
export function initialOf(name: string) {
  return name.trim().charAt(0).toUpperCase() || '?';
}
