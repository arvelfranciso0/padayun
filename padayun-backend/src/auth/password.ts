/**
 * The password rules, enforced here because the app's checks can be skipped by
 * anyone calling the API directly. Mirrors PASSWORD_RULES in the mobile app's
 * auth-screen.tsx: at least 8 characters, a letter and a number. The upper
 * bound keeps a huge password from making hashing expensive.
 */
export const PASSWORD_LENGTH = { min: 8, max: 128 } as const;

export const WEAK_PASSWORD_MESSAGE = "Use at least 8 characters, with a letter and a number.";

export function isStrongEnough(password: string): boolean {
  return (
    password.length >= PASSWORD_LENGTH.min &&
    password.length <= PASSWORD_LENGTH.max &&
    /[A-Za-z]/.test(password) &&
    /\d/.test(password)
  );
}
