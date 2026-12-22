import type { Env } from "../config/env.js";
import { logger } from "./logger.js";

export type Email = { to: string; subject: string; text: string };

/** Sends one email. Implementations must not throw for a bad address; log instead. */
export type Mailer = { send(email: Email): Promise<void> };

/**
 * Development only: writes each email, code included, to the server log
 * instead of sending it, so you can sign up locally without an email provider.
 */
export const logMailer: Mailer = {
  async send(email) {
    logger.info({ to: email.to, subject: email.subject, text: email.text }, "email (development: logged, not sent)");
  },
};

/**
 * The mailer the server starts with. Fails closed: logging codes takes an
 * explicit MAILER=log, and is refused in production even then, because a code
 * in a log is a way into someone's account. A forgotten NODE_ENV can't turn it
 * on by accident.
 */
export function mailerFor(config: Pick<Env, "MAILER" | "NODE_ENV">): Mailer {
  if (config.MAILER === "log" && config.NODE_ENV !== "production") {
    return logMailer;
  }
  throw new Error(
    config.MAILER === "log"
      ? "Invalid environment:\n  MAILER: \"log\" prints sign-in codes to the log and is refused in production"
      : "Invalid environment:\n  MAILER: no email provider is configured. For local development set MAILER=log (see .env.example)",
  );
}
