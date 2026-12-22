import type { Email } from "../lib/mailer.js";

export type CodePurpose = "sign-in" | "email-verification" | "forget-password" | "change-email";

/** Codes expire in 10 minutes: the app's verify and reset screens say so. */
export const CODE_EXPIRES_IN_SECONDS = 10 * 60;

const COPY: Record<CodePurpose, { action: string; ignore: string }> = {
  "email-verification": {
    action: "confirm your email",
    // Also sent as the first step of changing email (verifyCurrentEmail).
    ignore: "If you didn’t ask for this code, you can ignore this email.",
  },
  "forget-password": {
    action: "set a new password",
    ignore: "If you didn’t ask to reset your password, you can ignore this email. Your password hasn’t changed.",
  },
  "change-email": {
    action: "confirm this email for your account",
    ignore: "If you didn’t ask to change your email, you can ignore this email.",
  },
  // Sign-in by code is switched off (see auth/index.ts); kept so the map is complete.
  "sign-in": {
    action: "log in",
    ignore: "If you didn’t try to log in, you can ignore this email.",
  },
};

/** The email that carries a one-time code. Plain text: nothing to render, nothing to inject. */
export function codeEmail(to: string, code: string, purpose: CodePurpose): Email {
  const { action, ignore } = COPY[purpose];
  return {
    to,
    subject: `Your Padayon code: ${code}`,
    text: [
      `Enter ${code} in Padayon to ${action}.`,
      `It expires in ${CODE_EXPIRES_IN_SECONDS / 60} minutes.`,
      "",
      ignore,
      "",
      "Padayon lang.",
    ].join("\n"),
  };
}
