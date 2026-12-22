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
 *
 * The edits carry the id of the user who made them and are shown only to
 * that user. A session can end without a tap on Log out (expired, or a
 * password reset logs out everywhere), so clearing on logout alone could let
 * the next person to sign in on this phone see them.
 */
type Edits = { owner: string | null; patch: Partial<Profile> };
const edits = createStore<Edits>({ owner: null, patch: {} });

/** The signed-in profile: Better Auth's session user, plus this user's unsaved edits. */
export function useProfile(): Profile {
  const { data } = authClient.useSession();
  const local = edits.use();
  const user = data?.user;
  const name = user?.name ?? '';
  const mine = user && local.owner === user.id ? local.patch : {};

  return {
    name,
    preferredName: user?.preferredName || firstName(name),
    email: user?.email ?? '',
    photo: null,
    ...mine,
  };
}

/** Records an edit for the user signed in now. With no session it does nothing. */
export function useUpdateProfile() {
  const { data } = authClient.useSession();
  const owner = data?.user.id ?? null;

  return (patch: Partial<Profile>) => {
    if (!owner) return;
    const current = edits.get();
    edits.set({ owner, patch: current.owner === owner ? { ...current.patch, ...patch } : patch });
  };
}

/** On logout: drop the edits straight away, not only hide them. */
export const clearProfileEdits = () => edits.set({ owner: null, patch: {} });

/** Home's fallback greeting when no preferred name was given. */
function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** The avatar letter. */
export function initialOf(name: string) {
  return name.trim().charAt(0).toUpperCase() || '?';
}
