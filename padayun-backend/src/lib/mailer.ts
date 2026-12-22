import { logger } from "./logger.js";

export type Email = { to: string; subject: string; text: string };

/** Sends one email. Implementations must not throw for a bad address; log instead. */
export type Mailer = { send(email: Email): Promise<void> };

/**
 * Development only: writes each email, code included, to the server log
 * instead of sending it, so you can sign up locally without an email provider.
 * `index.ts` refuses to use it in production.
 */
export const logMailer: Mailer = {
  async send(email) {
    logger.info({ to: email.to, subject: email.subject, text: email.text }, "email (development: logged, not sent)");
  },
};
