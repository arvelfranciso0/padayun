/**
 * The password typed on sign-up or login, held in memory until the email is
 * verified.
 *
 * padayun-backend makes whoever proves the email choose the password:
 * verify-email must carry it (see claimPasswordOnVerify in its src/auth).
 * The verify screen gets it from here rather than a route param, because a
 * param is part of the URL on web and survives in navigation state. It is
 * never stored: a reload drops it, and the verify screen then asks again.
 */
let held: { email: string; password: string } | null = null;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function holdPassword(email: string, password: string) {
  held = { email, password };
}

/** The password held for `email`, if this session still has it. */
export function heldPasswordFor(email: string | undefined): string | undefined {
  return held && email && same(held.email, email) ? held.password : undefined;
}

export function dropHeldPassword() {
  held = null;
}
