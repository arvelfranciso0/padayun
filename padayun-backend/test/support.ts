import request from "supertest";

import type { createApp } from "../src/app.js";
import { APP_ORIGIN, createAuth } from "../src/auth/index.js";
import type { Database } from "../src/db/index.js";
import { createDatabase } from "../src/db/index.js";
import type { Email, Mailer } from "../src/lib/mailer.js";

/** Set in CI and optionally locally; the database tests skip without it. */
export const testDatabaseUrl = process.env.TEST_DATABASE_URL;

export const TEST_SECRET = "test-secret-not-used-anywhere-real-0123456789";
export const TEST_BASE_URL = "http://localhost:3000";
export const WEB_ORIGIN = "http://localhost:8081";

/** A mailer that keeps what it was asked to send, so tests can read the codes. */
export function captureMailer() {
  const sent: Email[] = [];
  const mailer: Mailer = {
    async send(email) {
      sent.push(email);
    },
  };
  return {
    mailer,
    sent,
    /** The code in the newest email to `to`. Fails the test if there isn't one. */
    codeFor(to: string): string {
      const email = sent.findLast((e) => e.to === to);
      const code = email?.text.match(/Enter (\d{6})/)?.[1];
      if (!code) throw new Error(`no code was emailed to ${to}`);
      return code;
    },
  };
}

export function testAuth(db: Database, mailer: Mailer, { trustExpoGo = false } = {}) {
  return createAuth({
    db,
    settings: { secret: TEST_SECRET, baseURL: TEST_BASE_URL, webOrigins: [WEB_ORIGIN], trustExpoGo },
    mailer,
  });
}

/**
 * For tests that never reach an auth route or the database: a pool that
 * would only fail when something actually queries it.
 */
export function offlineAuth() {
  return testAuth(createDatabase("postgresql://localhost:1/none").db, captureMailer().mailer);
}

/** What the Expo client sends with every auth request (@better-auth/expo). */
export const FROM_APP = { "expo-origin": APP_ORIGIN };

/** A password that passes the strength rules, for accounts made by signedIn(). */
export const TEST_PASSWORD = ["topics", "2027"].join("-");

/**
 * A client signed in as a new, verified account, the way the app gets there:
 * sign up, then enter the emailed code with the password (see the verify step
 * in src/auth). The returned agent keeps the session cookie.
 */
export async function signedIn(
  app: ReturnType<typeof createApp>,
  mail: ReturnType<typeof captureMailer>,
  email: string,
  name = "Test Student",
) {
  const signUp = await request(app)
    .post("/api/auth/sign-up/email")
    .set(FROM_APP)
    .send({ name, email, password: TEST_PASSWORD });
  if (signUp.status !== 200) throw new Error(`sign-up for ${email} answered ${signUp.status}`);

  const agent = request.agent(app);
  const verified = await agent
    .post("/api/auth/email-otp/verify-email")
    .set(FROM_APP)
    .send({ email, otp: mail.codeFor(email), password: TEST_PASSWORD });
  if (verified.status !== 200) throw new Error(`verifying ${email} answered ${verified.status}`);

  return agent;
}
