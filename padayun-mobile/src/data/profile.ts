import { USER } from './fixtures';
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
 * The signed-in profile, in memory for this session so an edit shows up on
 * Account and Home at once. Static stand-in: it resets on reload. With the
 * backend this becomes a TanStack Query read of Better Auth's session user,
 * and `updateProfile` becomes `updateUser` (name, image) / `changeEmail` (email).
 * The photo would then be uploaded on save; until then it never leaves the phone.
 */
const store = createStore<Profile>({
  name: USER.name,
  preferredName: USER.preferredName,
  email: USER.email,
  photo: null,
});

export const useProfile = store.use;
export const updateProfile = store.update;

/** The avatar letter. */
export function initialOf(name: string) {
  return name.trim().charAt(0).toUpperCase() || '?';
}
