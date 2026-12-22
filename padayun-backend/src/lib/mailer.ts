import { createTransport } from "nodemailer";

import type { Env } from "../config/env.js";
import { logger } from "./logger.js";

export type Email = { to: string; subject: string; text: string };

/**
 * Sends one email. It may reject, and the caller logs the failure, so the
 * rejection must not carry the message or the address: see mailError.
 */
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

export type SmtpSettings = {
  /** smtp://user:password@host:587 (upgraded with STARTTLS) or smtps://user:password@host:465. */
  url: string;
  /** The From header, e.g. "Padayon <no-reply@padayon.app>". */
  from: string;
  /** Refuse to send over an unencrypted connection. See mustEncrypt. */
  requireTls: boolean;
};

/** Mail servers that never leave this machine or its compose network. */
const LOCAL_SMTP_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "mailpit"]);

/**
 * Whether sending must be encrypted. Fails closed: always in production, and
 * otherwise for any server but a local one, so a staging box that forgot
 * NODE_ENV=production still can't send codes, or the SMTP password, in the
 * clear. Only Mailpit on this machine is exempt; it offers no TLS.
 */
export function mustEncrypt(smtpUrl: string, nodeEnv: Env["NODE_ENV"]): boolean {
  return nodeEnv === "production" || !LOCAL_SMTP_HOSTS.has(new URL(smtpUrl).hostname);
}

/**
 * Sends through an SMTP server: Mailpit in development (docker-compose), a
 * provider such as Resend, Postmark or SES in production.
 *
 * The URL is taken apart here rather than handed to nodemailer, which would
 * also read options from its query string: `?requireTLS=false` must not be a
 * way to send codes in the clear.
 */
export function smtpMailer({ url, from, requireTls }: SmtpSettings): Mailer {
  const parsed = new URL(url);
  const secure = parsed.protocol === "smtps:";
  const transport = createTransport({
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : secure ? 465 : 587,
    secure,
    // smtps:// is encrypted from the first byte; smtp:// must upgrade first.
    requireTLS: requireTls && !secure,
    ...(parsed.username && {
      auth: { user: decodeURIComponent(parsed.username), pass: decodeURIComponent(parsed.password) },
    }),
    // A stalled server must not pile up open sends: nodemailer waits minutes by default.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

  return {
    async send(email) {
      try {
        await transport.sendMail({ from, to: email.to, subject: email.subject, text: email.text });
      } catch (err) {
        throw mailError(err);
      }
    },
  };
}

/** What an SMTP error may keep: its kind, never its words. */
const COMMAND = /^[A-Z]+( [A-Z]+)?$/;

/**
 * Why a send failed, safe to log. An SMTP error's message and the server's
 * reply often quote the recipient ("550 <mika@uni.edu>: no such user"), so
 * only nodemailer's code, the SMTP status and the command are kept.
 */
export function mailError(err: unknown): Error {
  const fields = (typeof err === "object" && err !== null ? err : {}) as Record<string, unknown>;
  const out = Object.assign(new Error("Sending email failed (the server's reply is omitted from logs)"), {
    name: "MailError",
  });
  if (typeof fields.code === "string") Object.assign(out, { code: fields.code });
  if (typeof fields.responseCode === "number") Object.assign(out, { responseCode: fields.responseCode });
  if (typeof fields.command === "string" && COMMAND.test(fields.command)) Object.assign(out, { command: fields.command });
  return out;
}

/**
 * The mailer the server starts with. Fails closed: with no MAILER the server
 * won't start. Logging codes takes an explicit MAILER=log, and is refused in
 * production even then, because a code in a log is a way into someone's
 * account. A forgotten NODE_ENV can't turn it on by accident.
 */
export function mailerFor(config: Pick<Env, "MAILER" | "NODE_ENV" | "SMTP_URL" | "MAIL_FROM">): Mailer {
  if (config.MAILER === "smtp") {
    const missing = (["SMTP_URL", "MAIL_FROM"] as const).filter((key) => !config[key]);
    if (missing.length > 0) {
      const lines = missing.map((key) => `  ${key}: required when MAILER=smtp (see .env.example)`);
      throw new Error(`Invalid environment:\n${lines.join("\n")}`);
    }
    const url = config.SMTP_URL!;
    return smtpMailer({ url, from: config.MAIL_FROM!, requireTls: mustEncrypt(url, config.NODE_ENV) });
  }
  if (config.MAILER === "log" && config.NODE_ENV !== "production") {
    return logMailer;
  }
  throw new Error(
    config.MAILER === "log"
      ? "Invalid environment:\n  MAILER: \"log\" prints sign-in codes to the log and is refused in production"
      : "Invalid environment:\n  MAILER: no email provider is configured. Set MAILER=smtp with SMTP_URL and MAIL_FROM, or MAILER=log for local development (see .env.example)",
  );
}
