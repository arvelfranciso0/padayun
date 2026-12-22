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
 * What's kept on this phone only, laid over the signed-in user: the photo,
 * which never leaves the phone. Names and email live on the account (Edit
 * profile and Change email save them there). For now the photo is kept in
 * memory only, so it's gone after the app restarts.
 *
 * The edits carry the id of the user who made them and are shown only to
 * that user. A session can end without a tap on Log out (expired, or a
 * password reset logs out everywhere), so clearing on logout alone could let
 * the next person to sign in on this phone see them.
 */
type LocalOnly = Pick<Profile, 'photo'>;
type Edits = { owner: string | null; patch: Partial<LocalOnly> };
const edits = createStore<Edits>({ owner: null, patch: {} });

/** The signed-in profile: Better Auth's session user, plus what this phone keeps for them. */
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

  return (patch: Partial<LocalOnly>) => {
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
