import { createHash } from "node:crypto";
import { once } from "node:events";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

import { and, eq, sql } from "drizzle-orm";
import { hashPassword as scryptHash } from "better-auth/crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { APP_ORIGIN } from "../src/auth/index.js";
import { REFUSAL_FLOOR_MS } from "../src/auth/password-hash.js";
import { createDatabase } from "../src/db/index.js";
import { CODE_LIMITS, createAccountLimits, delayAfter } from "../src/auth/account-limits.js";
import { account, authCodeFailure, authCodeSend, session, topic, user, verification } from "../src/db/schema/index.js";
import { AUTH_BODY_LIMIT_BYTES } from "../src/middleware/auth-body.js";
import { captureMailer, offlineAuth, TEST_SECRET, testAuth, testDatabaseUrl as url, WEB_ORIGIN } from "./support.js";

/**
 * The account flows the app's auth screens depend on, end to end against a
 * real Postgres: sign up → code → verified and signed in, forgot password,
 * change password, change email, delete account. Plus the hardening around
 * them. Skipped without TEST_DATABASE_URL.
 */

/** What the Expo client sends with every auth request (@better-auth/expo). */
const FROM_APP = { "expo-origin": APP_ORIGIN };
/** What Expo Go sends instead: exp://<this machine>:<Metro port>. */
const EXPO_GO = "exp://192.168.1.20:8081";
const EMAIL = "mika@uni.edu";
const PASSWORD = "biology-notes-101";
/** A password that isn't the account's, for the refusals. */
const WRONG_PASSWORD = `x${PASSWORD}`;

type Client = ReturnType<typeof request.agent>;

describe.skipIf(!url)("auth", () => {
  let database: ReturnType<typeof createDatabase>;
  let mail: ReturnType<typeof captureMailer>;
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    database = createDatabase(url!);
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await database.db.execute(
      sql`truncate "user", verification, rate_limit, auth_code_send, auth_code_failure cascade`,
    );
    mail = captureMailer();
    app = createApp({
      config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
      checks: { database: database.ping },
      auth: testAuth(database.db, mail.mailer),
    });
  });

  const signUp = (body: Record<string, unknown> = {}) =>
    request(app)
      .post("/api/auth/sign-up/email")
      .set(FROM_APP)
      .send({ name: "Mika Larsen", email: EMAIL, password: PASSWORD, ...body });

  /** Log in with `client`: a fresh request, or an agent that keeps the session cookie. */
  const signIn = (client: Client = request(app), password = PASSWORD) =>
    client.post("/api/auth/sign-in/email").set(FROM_APP).send({ email: EMAIL, password });

  /**
   * Enter a code on the verify screen. The app sends the password the person
   * just typed along with it (see claimPasswordOnVerify in src/auth).
   */
  const verify = (client: Client, otp: string, password = PASSWORD) =>
    client.post("/api/auth/email-otp/verify-email").set(FROM_APP).send({ email: EMAIL, otp, password });

  /** Sign up and enter the emailed code: the app's signup → verify path. Returns a signed-in client. */
  async function signedUpAndVerified(body: Record<string, unknown> = {}) {
    expect((await signUp(body)).status).toBe(200);
    const agent = request.agent(app);
    expect((await verify(agent, mail.codeFor(EMAIL))).status).toBe(200);
    return agent;
  }

  /** A code that is certainly not `code`. */
  const wrong = (code: string) => code.slice(0, 5) + String((Number(code[5]) + 1) % 10);

  describe("sign up and verify", () => {
    it("creates the account without a session and emails a 6-digit code", async () => {
      const res = await signUp();

      expect(res.status).toBe(200);
      expect(String(res.headers["set-cookie"] ?? "")).not.toMatch(/session_token=[^;]+/);
      expect(mail.sent).toHaveLength(1);
      expect(mail.sent[0]!.subject).toMatch(/^Your Padayon code: \d{6}$/);
      expect(mail.sent[0]!.text).toContain("It expires in 10 minutes.");
    });

    it("won't log in until the email is confirmed", async () => {
      await signUp();

      const res = await signIn();

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("EMAIL_NOT_VERIFIED");
    });

    it("refuses a wrong code, then accepts the right one and signs you in", async () => {
      await signUp();
      const code = mail.codeFor(EMAIL);
      const agent = request.agent(app);

      const bad = await verify(agent, wrong(code));
      const good = await verify(agent, code);
      const me = await agent.get("/api/me");

      expect(bad.status).toBe(400);
      expect(good.status).toBe(200);
      expect(me.status).toBe(200);
      expect(me.body.user).toMatchObject({ email: EMAIL, emailVerified: true });
    });

    it("stores codes keyed-hashed: neither as emailed nor as a plain SHA-256 anyone could reverse", async () => {
      await signUp();
      const code = mail.codeFor(EMAIL);
      const plainHash = createHash("sha256").update(code).digest("base64url");

      const rows = await database.db.select({ value: verification.value }).from(verification);

      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.value).not.toContain(code);
        expect(row.value).not.toContain(plainHash);
      }
    });

    it("needs the password with the code", async () => {
      await signUp();

      const res = await request(app)
        .post("/api/auth/email-otp/verify-email")
        .set(FROM_APP)
        .send({ email: EMAIL, otp: mail.codeFor(EMAIL) });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("PASSWORD_REQUIRED");
    });

    it("answers a sign-up for a taken email like a new one, so it can't reveal who has an account", async () => {
      const first = await signUp();
      const again = await signUp({ name: "Someone Else", password: "a different plan 99" });

      expect(again.status).toBe(first.status);
      expect(Object.keys(again.body).sort()).toEqual(Object.keys(first.body).sort());
      expect(await database.db.select().from(user)).toHaveLength(1);
    });

    it.each(["password", "12345678", "short1"])("refuses the weak password %j", async (password) => {
      const res = await signUp({ password });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("WEAK_PASSWORD");
      expect(await database.db.select().from(user)).toHaveLength(0);
    });

    it("keeps the preferred name Home greets you with", async () => {
      const agent = await signedUpAndVerified({ preferredName: "Mika" });

      const me = await agent.get("/api/me");

      expect(me.body.user.preferredName).toBe("Mika");
    });
  });

  describe("who owns an account", () => {
    const SEND_CODE = "/api/auth/email-otp/send-verification-otp";

    it("is whoever proves the email: a password set before that stops working", async () => {
      const earlierPassword = `someone${PASSWORD}`;
      await signUp({ name: "Not Mika", password: earlierPassword }); // someone else, first, with Mika's email
      await signUp(); // Mika: answered like any sign-up
      const mika = request.agent(app);

      expect((await verify(mika, mail.codeFor(EMAIL))).status).toBe(200); // the code is in Mika's inbox

      expect((await signIn(undefined, earlierPassword)).status).toBe(401);
      expect((await signIn()).status).toBe(200);
    });

    it("won't sign in a verified account with a code alone", async () => {
      const mika = await signedUpAndVerified();
      // Mika's own session may ask for a code to her address: the first step of changing email.
      await mika.post(SEND_CODE).set(FROM_APP).send({ email: EMAIL, type: "email-verification" });
      const stranger = request.agent(app);

      const res = await verify(stranger, mail.codeFor(EMAIL), `x${PASSWORD}2`);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_OTP");
      expect((await stranger.get("/api/me")).status).toBe(401);
      expect((await signIn()).status).toBe(200); // her password is untouched
    });

    it("won't email a code to a verified address unless its owner asks while logged in", async () => {
      await signedUpAndVerified();
      mail.sent.length = 0;

      const res = await request(app).post(SEND_CODE).set(FROM_APP).send({ email: EMAIL, type: "email-verification" });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true });
      expect(mail.sent).toHaveLength(0);
    });

    it("signing up again before confirming sends a new code, and only that one works", async () => {
      await signUp();
      const first = mail.codeFor(EMAIL);

      const again = await signUp(); // the first code never arrived, say

      expect(again.status).toBe(200);
      await vi.waitFor(() => expect(mail.sent).toHaveLength(2));
      const second = mail.codeFor(EMAIL);
      expect(mail.sent[1]!.subject).toBe(`Your Padayon code: ${second}`);
      if (first !== second) expect((await verify(request(app), first)).status).toBe(400);
      expect((await verify(request.agent(app), second)).status).toBe(200);
    });

    it("signing up again with a confirmed email sends nothing", async () => {
      await signedUpAndVerified();
      mail.sent.length = 0;

      const again = await signUp();

      expect(again.status).toBe(200); // answered like any sign-up
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(mail.sent).toHaveLength(0);
    });

    it("still resends to an unverified address, for the verify screen", async () => {
      await signUp();
      mail.sent.length = 0;

      const res = await request(app).post(SEND_CODE).set(FROM_APP).send({ email: EMAIL, type: "email-verification" });

      expect(res.status).toBe(200);
      expect(mail.sent).toHaveLength(1);
    });
  });

  describe("sessions", () => {
    it("serves Better Auth under /api/auth", async () => {
      const res = await request(app).get("/api/auth/ok");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true });
    });

    it("GET /api/me returns exactly the profile fields", async () => {
      const agent = await signedUpAndVerified();

      const me = await agent.get("/api/me");

      expect(Object.keys(me.body.user).sort()).toEqual(
        ["createdAt", "email", "emailVerified", "id", "image", "name", "preferredName"].sort(),
      );
    });

    it("logging out ends the session", async () => {
      const agent = await signedUpAndVerified();

      await agent.post("/api/auth/sign-out").set(FROM_APP).send({});

      expect((await agent.get("/api/me")).status).toBe(401);
    });
  });

  describe("forgot password", () => {
    const requestCode = (email = EMAIL) =>
      request(app).post("/api/auth/email-otp/request-password-reset").set(FROM_APP).send({ email });
    // This endpoint takes the new password as `password` (change-password calls it `newPassword`).
    const reset = (password: string) =>
      request(app)
        .post("/api/auth/email-otp/reset-password")
        .set(FROM_APP)
        .send({ email: EMAIL, otp: mail.codeFor(EMAIL), password });

    it("resets with the emailed code, and logs out every device", async () => {
      const phone = await signedUpAndVerified();

      expect((await requestCode()).status).toBe(200);
      expect((await reset("chemistry202")).status).toBe(200);

      expect((await phone.get("/api/me")).status).toBe(401);
      expect((await signIn()).status).toBe(401);
      expect((await signIn(undefined, "chemistry202")).status).toBe(200);
    });

    it("answers an unknown email the same way, and sends nothing", async () => {
      const res = await requestCode("nobody@uni.edu");

      expect(res.status).toBe(200);
      expect(mail.sent).toHaveLength(0);
    });

    it("won't reset to a weak password", async () => {
      await signedUpAndVerified();
      await requestCode();

      const res = await reset("weak pass");

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("WEAK_PASSWORD");
      expect((await signIn()).status).toBe(200); // the old password still works
    });
  });

  describe("change password", () => {
    it("needs the current password, and can log out other devices", async () => {
      const phone = await signedUpAndVerified();
      const laptop = request.agent(app);
      expect((await signIn(laptop)).status).toBe(200);

      const wrongCurrent = await phone
        .post("/api/auth/change-password")
        .set(FROM_APP)
        .send({ currentPassword: WRONG_PASSWORD, newPassword: "chemistry202", revokeOtherSessions: true });
      const changed = await phone
        .post("/api/auth/change-password")
        .set(FROM_APP)
        .send({ currentPassword: PASSWORD, newPassword: "chemistry202", revokeOtherSessions: true });

      expect(wrongCurrent.status).toBe(400);
      expect(changed.status).toBe(200);
      expect((await laptop.get("/api/me")).status).toBe(401);
      expect((await phone.get("/api/me")).status).toBe(200);
    });

    it("won't change to a weak password", async () => {
      const phone = await signedUpAndVerified();

      const res = await phone
        .post("/api/auth/change-password")
        .set(FROM_APP)
        .send({ currentPassword: PASSWORD, newPassword: "weak pass" });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("WEAK_PASSWORD");
      expect((await signIn()).status).toBe(200);
    });
  });

  describe("change email", () => {
    const NEW_EMAIL = "mika.larsen@uni.edu";

    it("needs a code from the current address first", async () => {
      const agent = await signedUpAndVerified();

      const res = await agent.post("/api/auth/email-otp/request-email-change").set(FROM_APP).send({ newEmail: NEW_EMAIL });

      expect(res.status).toBe(400);
      expect(mail.sent.filter((e) => e.to === NEW_EMAIL)).toHaveLength(0);
    });

    it("changes after a code from the current address, then one from the new address", async () => {
      const agent = await signedUpAndVerified();

      const sentToCurrent = await agent
        .post("/api/auth/email-otp/send-verification-otp")
        .set(FROM_APP)
        .send({ email: EMAIL, type: "email-verification" });
      const sentToNew = await agent
        .post("/api/auth/email-otp/request-email-change")
        .set(FROM_APP)
        .send({ newEmail: NEW_EMAIL, otp: mail.codeFor(EMAIL) });
      const changed = await agent
        .post("/api/auth/email-otp/change-email")
        .set(FROM_APP)
        .send({ newEmail: NEW_EMAIL, otp: mail.codeFor(NEW_EMAIL) });

      expect([sentToCurrent.status, sentToNew.status, changed.status]).toEqual([200, 200, 200]);
      expect((await agent.get("/api/me")).body.user.email).toBe(NEW_EMAIL);
    });
  });

  describe("delete account", () => {
    const remove = (agent: Client, body: Record<string, unknown>) =>
      agent.post("/api/auth/delete-user").set(FROM_APP).send(body);

    it("needs the password, even on a fresh session", async () => {
      const agent = await signedUpAndVerified();

      const none = await remove(agent, {});
      const bad = await remove(agent, { password: WRONG_PASSWORD });

      expect(none.status).toBe(400);
      expect(none.body.code).toBe("PASSWORD_REQUIRED");
      expect(bad.status).toBe(400);
      expect(await database.db.select().from(user)).toHaveLength(1);
    });

    it("deletes the user, their sessions and their topics", async () => {
      const agent = await signedUpAndVerified();
      const [me] = await database.db.select().from(user);
      await database.db
        .insert(topic)
        .values({ userId: me!.id, name: "BIO 101 midterm", kind: "exam", deadline: "2026-09-05" });

      const res = await remove(agent, { password: PASSWORD });

      expect(res.status).toBe(200);
      expect(await database.db.select().from(user)).toEqual([]);
      expect(await database.db.select().from(session).where(eq(session.userId, me!.id))).toEqual([]);
      expect(await database.db.select().from(topic)).toEqual([]);
    });
  });

  describe("hardening", () => {
    it.each(["/sign-in/email-otp", "/request-password-reset", "/reset-password", "/change-email", "/verify-password"])(
      "switches off the unused endpoint %s",
      async (path) => {
        const res = await request(app).post(`/api/auth${path}`).set(FROM_APP).send({ email: EMAIL });

        expect(res.status).toBe(404);
      },
    );

    it("won't email a sign-in code", async () => {
      await signedUpAndVerified();
      mail.sent.length = 0;

      const res = await request(app)
        .post("/api/auth/email-otp/send-verification-otp")
        .set(FROM_APP)
        .send({ email: EMAIL, type: "sign-in" });

      expect(res.status).toBe(400);
      expect(mail.sent).toHaveLength(0);
    });

    it("refuses an untrusted origin and accepts the web app's", async () => {
      await signedUpAndVerified();

      const evil = await request(app)
        .post("/api/auth/sign-in/email")
        .set("Origin", "https://evil.example")
        .send({ email: EMAIL, password: PASSWORD });
      const web = await request(app)
        .post("/api/auth/sign-in/email")
        .set("Origin", WEB_ORIGIN)
        .send({ email: EMAIL, password: PASSWORD });

      expect(evil.status).toBe(403);
      expect(web.status).toBe(200);
    });

    it("lets Expo Go sign up in development, and sends it the code", async () => {
      // Start auth the way development does: the Expo plugin reads NODE_ENV
      // when auth starts. Trusting exp:// through the plugin alone let this
      // sign-up answer 200 while the code email was refused as "Invalid origin".
      const previous = process.env.NODE_ENV;
      process.env.NODE_ENV = "development";
      const auth = testAuth(database.db, mail.mailer, { trustExpoGo: true });
      try {
        await auth.$context;
      } finally {
        process.env.NODE_ENV = previous;
      }
      const devApp = createApp({
        config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
        checks: { database: database.ping },
        auth,
      });

      const res = await request(devApp)
        .post("/api/auth/sign-up/email")
        .set({ "expo-origin": EXPO_GO })
        .send({ name: "Mika Larsen", email: EMAIL, password: PASSWORD });

      expect(res.status).toBe(200);
      await vi.waitFor(() => expect(mail.codeFor(EMAIL)).toMatch(/^\d{6}$/));
    });

    it("refuses Expo Go when it isn't trusted, as in production", async () => {
      const res = await request(app)
        .post("/api/auth/sign-up/email")
        .set({ "expo-origin": EXPO_GO })
        .send({ name: "Mika Larsen", email: EMAIL, password: PASSWORD });

      expect(res.status).toBe(403);
      expect(mail.sent).toHaveLength(0);
    });

    it("limits login attempts per client, and a forged IP header doesn't reset the count", async () => {
      const attempt = (n: number) =>
        request(app)
          .post("/api/auth/sign-in/email")
          .set(FROM_APP)
          .set("X-Forwarded-For", `203.0.113.${n}`)
          .set("X-Padayun-Client-Ip", `198.51.100.${n}`)
          .send({ email: EMAIL, password: WRONG_PASSWORD });

      for (let n = 1; n <= 10; n++) {
        expect((await attempt(n)).status).toBe(401);
      }
      const limited = await attempt(11);

      expect(limited.status).toBe(429);
    });

    it("passes a chunked body under the size limit through to Better Auth", async () => {
      await signedUpAndVerified();
      // Valid JSON padded with whitespace to just under the limit, sent without a Content-Length.
      const json = JSON.stringify({ email: EMAIL, password: PASSWORD });
      const padded = json + " ".repeat(AUTH_BODY_LIMIT_BYTES - json.length - 1);

      const res = await rawPost(app, "/api/auth/sign-in/email", {
        headers: FROM_APP,
        chunks: [padded.slice(0, 30_000), padded.slice(30_000)],
      });

      expect(res.status).toBe(200);
    });
  });

  /**
   * Better Auth's limits are per IP. These are per email, so they hold when
   * every request comes from a different address: this app trusts one proxy
   * hop, and each request sets its own X-Forwarded-For.
   */
  describe("per-account code limits", () => {
    const SEND_CODE = "/api/auth/email-otp/send-verification-otp";
    const { sends: SENDS, wrongCodes: WRONG } = CODE_LIMITS;
    let spread: ReturnType<typeof createApp>;
    let ip = 0;
    /** A different client address for every request. */
    const elsewhere = () => ({ ...FROM_APP, "X-Forwarded-For": `198.51.${Math.floor(++ip / 250)}.${ip % 250}` });

    beforeEach(() => {
      spread = createApp({
        config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 1 },
        checks: { database: database.ping },
        auth: testAuth(database.db, mail.mailer),
      });
    });

    const signUpFromAnywhere = () =>
      request(spread)
        .post("/api/auth/sign-up/email")
        .set(elsewhere())
        .send({ name: "Mika Larsen", email: EMAIL, password: PASSWORD });
    const resend = (email = EMAIL) =>
      request(spread).post(SEND_CODE).set(elsewhere()).send({ email, type: "email-verification" });
    const requestReset = (email: string) =>
      request(spread).post("/api/auth/email-otp/request-password-reset").set(elsewhere()).send({ email });
    const guess = (otp: string) =>
      request(spread)
        .post("/api/auth/email-otp/verify-email")
        .set(elsewhere())
        .send({ email: EMAIL, otp, password: PASSWORD });
    /** Wrong guesses until the next one has to wait. Past a code's 3 guesses they still count. */
    const guessWrongUntilPaused = async () => {
      for (let n = 0; n < WRONG.free; n++) expect([400, 403]).toContain((await guess("000000")).status);
    };
    /** As if `seconds` had passed since the latest wrong code. */
    const waitSince = (seconds: number) =>
      database.db.execute(
        sql`update auth_code_failure set last_failed_at = last_failed_at - make_interval(secs => ${seconds})`,
      );
    const streak = async () => (await database.db.select().from(authCodeFailure)).map((r) => [r.kind, r.failures]);

    it(`sends at most ${SENDS.max} codes an hour to one email, from any number of IPs`, async () => {
      expect((await signUpFromAnywhere()).status).toBe(200); // the first code
      for (let n = 2; n <= SENDS.max; n++) expect((await resend()).status).toBe(200);
      expect(mail.sent).toHaveLength(SENDS.max);

      const refused = await resend();

      expect(refused.status).toBe(429);
      expect(refused.body.code).toBe("TOO_MANY_CODES");
      expect(refused.body.message).toBe(
        "We've sent this email several codes in the last hour. Use the newest one, or ask again in 60 minutes.",
      );
      const retryAfter = Number(refused.headers["retry-after"]);
      expect(retryAfter).toBeGreaterThan(SENDS.windowSeconds - 120);
      expect(retryAfter).toBeLessThanOrEqual(SENDS.windowSeconds);
      expect(mail.sent).toHaveLength(SENDS.max); // no sixth email
      // Another email is counted separately.
      expect((await resend("jo@uni.edu")).status).toBe(200);
    });

    it("counts each kind of send apart: verification codes don't use up the reset budget", async () => {
      expect((await signUpFromAnywhere()).status).toBe(200);
      for (let n = 2; n <= SENDS.max; n++) expect((await resend()).status).toBe(200);
      expect((await resend()).status).toBe(429);

      const reset = await requestReset(EMAIL);

      expect(reset.status).toBe(200);
      expect((await requestReset(EMAIL)).status).toBe(200);
    });

    it("answers an email with no account exactly like one with an account", async () => {
      await signedUpAndVerified();
      await database.db.delete(authCodeSend); // the sign-up's code: start both emails from zero
      const statuses = async (email: string) => {
        const out: number[] = [];
        for (let n = 0; n <= SENDS.max; n++) out.push((await requestReset(email)).status);
        return out;
      };

      const known = await statuses(EMAIL);
      const unknown = await statuses("nobody@uni.edu");

      expect(known).toEqual([...Array(SENDS.max).fill(200), 429]);
      expect(unknown).toEqual(known);
    });

    it(`pauses codes after ${WRONG.free} wrong ones in a row, even across new codes, for a minute`, async () => {
      await signUpFromAnywhere();
      // Three wrong guesses use up a code (the plugin's limit), so ask for a
      // new one and go on, the way an attacker would.
      let failures = 0;
      while (failures < WRONG.free) {
        const code = mail.codeFor(EMAIL);
        for (let n = 0; n < 3 && failures < WRONG.free; n++, failures++) {
          const res = await guess(wrong(code));
          expect(res.status).toBe(400);
          expect(res.body.code).toBe("INVALID_OTP");
        }
        if (failures < WRONG.free) expect((await resend()).status).toBe(200);
      }

      const paused = await guess(mail.codeFor(EMAIL));

      expect(paused.status).toBe(429);
      expect(paused.body.code).toBe("TOO_MANY_WRONG_CODES");
      expect(paused.body.message).toBe(
        "That's several wrong codes in a row, so we've paused codes for this email to keep the account safe. " +
          "Try again in a minute.",
      );
      const retryAfter = Number(paused.headers["retry-after"]);
      expect(retryAfter).toBeGreaterThan(WRONG.firstDelaySeconds - 10);
      expect(retryAfter).toBeLessThanOrEqual(WRONG.firstDelaySeconds);
      expect(await streak()).toEqual([["verification", WRONG.free]]); // the refusal didn't count

      // Once the minute is up, the owner's right code goes through and ends the streak.
      await waitSince(WRONG.firstDelaySeconds);
      expect((await guess(mail.codeFor(EMAIL))).status).toBe(200);
      expect(await streak()).toEqual([]);
    });

    it("doubles the wait with each wrong code after that, up to an hour", async () => {
      await signUpFromAnywhere();
      await guessWrongUntilPaused();
      const waits: number[] = [];

      for (let failures = WRONG.free; failures < WRONG.free + 9; failures++) {
        const paused = await guess("000000");
        expect(paused.status).toBe(429);
        waits.push(Number(paused.headers["retry-after"]));
        await waitSince(delayAfter(failures));
        expect([400, 403]).toContain((await guess("000000")).status); // counted: the next wait doubles
      }

      const minutes = [1, 2, 4, 8, 16, 32, 60, 60, 60];
      waits.forEach((wait, n) => {
        expect(wait).toBeGreaterThan(minutes[n]! * 60 - 10);
        expect(wait).toBeLessThanOrEqual(minutes[n]! * 60);
      });
    });

    it("forgets a streak after a day without wrong codes", async () => {
      await signUpFromAnywhere();
      await guessWrongUntilPaused();
      expect((await guess("000000")).status).toBe(429);

      await waitSince(WRONG.forgetAfterSeconds);

      expect((await guess("000000")).status).toBe(400); // allowed again: an ordinary wrong code
      expect(await streak()).toEqual([["verification", 1]]);
    });

    it("clears the streak on a right code, so the owner starts again from zero", async () => {
      await signUpFromAnywhere();
      const code = mail.codeFor(EMAIL);
      for (let n = 0; n < 2; n++) expect((await guess(wrong(code))).status).toBe(400);
      expect(await streak()).toEqual([["verification", 2]]);

      const right = await request(spread)
        .post("/api/auth/email-otp/check-verification-otp")
        .set(elsewhere())
        .send({ email: EMAIL, type: "email-verification", otp: code });

      expect(right.status).toBe(200);
      expect(await streak()).toEqual([]);
    });

    it("counts each kind of code apart: wrong verification codes don't block a password reset", async () => {
      await signedUpAndVerified();
      // verify-email on a verified account is refused as a wrong code, and counted as one.
      await guessWrongUntilPaused();
      // Every endpoint that checks a verification code shares that count.
      const check = await request(spread)
        .post("/api/auth/email-otp/check-verification-otp")
        .set(elsewhere())
        .send({ email: EMAIL, type: "email-verification", otp: "000000" });
      expect(check.status).toBe(429);
      expect(check.body.code).toBe("TOO_MANY_WRONG_CODES");

      expect((await requestReset(EMAIL)).status).toBe(200);
      const reset = await request(spread)
        .post("/api/auth/email-otp/reset-password")
        .set(elsewhere())
        .send({ email: EMAIL, otp: mail.codeFor(EMAIL), password: "chemistry202" });

      expect(reset.status).toBe(200);
      expect((await signIn(undefined, "chemistry202")).status).toBe(200);
    });

    it("counts email-change requests only from a session, so nobody can spend another's limits", async () => {
      const mika = await signedUpAndVerified();
      await database.db.delete(authCodeSend); // the sign-up's code
      const anonymous = (path: string, body: Record<string, unknown>) =>
        request(spread).post(`/api/auth/email-otp/${path}`).set(elsewhere()).send(body);

      for (let n = 0; n <= WRONG.free; n++) {
        expect((await anonymous("request-email-change", { newEmail: EMAIL, otp: "000000" })).status).toBe(401);
        expect((await anonymous("change-email", { newEmail: EMAIL, otp: "000000" })).status).toBe(401);
      }
      expect(await database.db.select().from(authCodeSend)).toEqual([]);
      expect(await database.db.select().from(authCodeFailure)).toEqual([]);

      // From Mika's own session, a wrong current-address code still counts.
      const own = await mika
        .post("/api/auth/email-otp/request-email-change")
        .set(FROM_APP)
        .send({ newEmail: "mika.larsen@uni.edu", otp: "000000" });

      expect(own.status).toBe(400);
      const sends = await database.db.select().from(authCodeSend);
      expect(sends.map((r) => [r.kind, r.count])).toEqual([["email_change", 1]]);
      expect(await streak()).toEqual([["verification", 1]]);
    });

    it("doesn't count a right code", async () => {
      await signUpFromAnywhere();
      const code = mail.codeFor(EMAIL);
      const check = () =>
        request(spread)
          .post("/api/auth/email-otp/check-verification-otp")
          .set(elsewhere())
          .send({ email: EMAIL, type: "email-verification", otp: code });

      for (let n = 0; n <= WRONG.free; n++) expect((await check()).status).toBe(200);

      expect((await guess(code)).status).toBe(200);
    });

    it("holds under concurrent guesses: no more than the free ones reach a code", async () => {
      await signUpFromAnywhere();
      const code = wrong(mail.codeFor(EMAIL));

      const answers = await Promise.all(Array.from({ length: WRONG.free + 5 }, () => guess(code)));

      expect(answers.filter((r) => r.status === 429)).toHaveLength(5);
    });

    it("starts a new send window once the old one is over", async () => {
      await signUpFromAnywhere();
      for (let n = 2; n <= SENDS.max; n++) await resend();
      expect((await resend()).status).toBe(429);

      await database.db.execute(
        sql`update auth_code_send set window_start = window_start - make_interval(secs => ${SENDS.windowSeconds})`,
      );

      expect((await resend()).status).toBe(200);
    });

    it("keeps no email addresses in its tables", async () => {
      await signUpFromAnywhere();
      await guess("000000");
      const sends = await database.db.select().from(authCodeSend);
      const failures = await database.db.select().from(authCodeFailure);

      const keys = [...sends, ...failures].map((r) => r.emailKey);

      expect(keys).toHaveLength(2);
      for (const key of keys) {
        expect(key).not.toContain(EMAIL);
        expect(key).not.toBe(createHash("sha256").update(EMAIL).digest("base64url"));
      }
    });

    it("gives back a guess that didn't count exactly, without undoing a later one", async () => {
      const limits = createAccountLimits(database.db, TEST_SECRET);
      const first = await limits.takeFailure("reset", EMAIL);
      const second = await limits.takeFailure("reset", EMAIL);
      if (!first.ok || !second.ok) throw new Error("expected both guesses to be counted");

      await limits.release(first.held); // not the latest: left alone
      expect(await streak()).toEqual([["reset", 2]]);

      await limits.release(second.held);
      const [row] = await database.db.select().from(authCodeFailure);
      expect(row).toMatchObject({ failures: 1, lastFailedAt: first.held.stamp });
    });
  });

  describe("password security", () => {
    const storedHash = async () => {
      const [row] = await database.db
        .select({ password: account.password })
        .from(account)
        .innerJoin(user, eq(user.id, account.userId))
        .where(and(eq(user.email, EMAIL), eq(account.providerId, "credential")));
      return row?.password ?? null;
    };
    const changePassword = (client: Client, body: Record<string, unknown>) =>
      client.post("/api/auth/change-password").set(FROM_APP).send(body);

    it("stores an Argon2id hash, never the password, and never sends the hash back", async () => {
      const agent = await signedUpAndVerified();

      const hash = await storedHash();
      expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(hash).not.toContain(PASSWORD);
      const signedIn = await signIn();
      const me = await agent.get("/api/me");
      for (const res of [signedIn, me]) {
        expect(JSON.stringify(res.body)).not.toContain("$argon2id$");
        expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
      }
    });

    it("takes a long passphrase with spaces, symbols and accents, however the accent is typed", async () => {
      const phrase = "café con leche bago ang exam ☕";
      expect((await signUp({ password: phrase })).status).toBe(200);
      expect((await verify(request.agent(app), mail.codeFor(EMAIL), phrase)).status).toBe(200);
      // The same words with the accent typed as e + a combining mark: one password.
      expect((await signIn(undefined, phrase.replace("é", "e\u0301"))).status).toBe(200);
      expect((await signIn(undefined, phrase.replace("é", "e"))).status).toBe(401);
    });

    it.each([
      ["too short", "eleven char", "WEAK_PASSWORD"],
      ["common", "Password 1234", "WEAK_PASSWORD"],
      ["mostly the person's name", "Mika Larsen 2027", "WEAK_PASSWORD"],
      ["mostly the person's email", "mika@uni.edu 2027", "WEAK_PASSWORD"],
    ])("refuses a password that's %s at sign-up", async (_why, password, code) => {
      const res = await signUp({ password });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe(code);
      expect(await database.db.select().from(user)).toHaveLength(0);
    });

    it("refuses a password known from breaches, and lets one through when the check can't answer", async () => {
      const breached = vi.fn(async (password: string) => (password === "known from a breach" ? true : undefined));
      app = createApp({
        config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
        checks: { database: database.ping },
        auth: testAuth(database.db, mail.mailer, { breached }),
      });

      const refused = await signUp({ password: "known from a breach" });
      expect(refused.status).toBe(400);
      expect(refused.body.code).toBe("BREACHED_PASSWORD");
      expect(await database.db.select().from(user)).toHaveLength(0);

      // The checker couldn't answer (undefined): an outage elsewhere mustn't stop sign-up.
      expect((await signUp({ password: "service is down today" })).status).toBe(200);
      // And it's asked about the new password only, never at login.
      breached.mockClear();
      await signIn(undefined, "service is down today");
      expect(breached).not.toHaveBeenCalled();
    });

    it("logs in an account still on the old scrypt hash, and upgrades it to Argon2id", async () => {
      await signedUpAndVerified();
      const legacy = await scryptHash(PASSWORD);
      await database.db.update(account).set({ password: legacy }).where(eq(account.providerId, "credential"));

      expect((await signIn(undefined, WRONG_PASSWORD)).status).toBe(401);
      expect(await storedHash()).toBe(legacy); // a wrong password changes nothing
      expect((await signIn()).status).toBe(200);

      const upgraded = await storedHash();
      expect(upgraded).toMatch(/^\$argon2id\$/);
      expect((await signIn()).status).toBe(200); // and it still opens the account
    });

    it("takes as long to refuse an unknown email as a wrong password, on an old hash or a new one", async () => {
      await signedUpAndVerified();
      const refusedIn = async (email: string) => {
        const started = performance.now();
        const res = await request(app).post("/api/auth/sign-in/email").set(FROM_APP).send({ email, password: WRONG_PASSWORD });
        expect(res.status).toBe(401);
        return performance.now() - started;
      };

      expect(await refusedIn("nobody-here@example.test")).toBeGreaterThanOrEqual(REFUSAL_FLOOR_MS - 2);
      expect(await refusedIn(EMAIL)).toBeGreaterThanOrEqual(REFUSAL_FLOOR_MS - 2);
      await database.db.update(account).set({ password: await scryptHash(PASSWORD) }).where(eq(account.providerId, "credential"));
      expect(await refusedIn(EMAIL)).toBeGreaterThanOrEqual(REFUSAL_FLOOR_MS - 2);
    });

    it("won't change the password to the current one", async () => {
      const phone = await signedUpAndVerified();

      const res = await changePassword(phone, { currentPassword: PASSWORD, newPassword: PASSWORD });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("SAME_PASSWORD");
    });

    it("logs every other device out on a change, even when the request didn't ask", async () => {
      const phone = await signedUpAndVerified();
      const laptop = request.agent(app);
      expect((await signIn(laptop)).status).toBe(200);

      const res = await changePassword(phone, { currentPassword: PASSWORD, newPassword: "chemistry lab 202", revokeOtherSessions: false });

      expect(res.status).toBe(200);
      expect((await laptop.get("/api/me")).status).toBe(401);
      expect((await phone.get("/api/me")).status).toBe(200);
    });

    it("emails the owner when the password is changed or reset, without the password", async () => {
      const phone = await signedUpAndVerified();
      await changePassword(phone, { currentPassword: PASSWORD, newPassword: "chemistry lab 202" });
      await vi.waitFor(() => expect(mail.sent.at(-1)?.subject).toBe("Your Padayon password was changed"));
      expect(mail.sent.at(-1)).toMatchObject({ to: EMAIL, text: expect.stringContaining("from the Account screen") });

      await request(app).post("/api/auth/email-otp/request-password-reset").set(FROM_APP).send({ email: EMAIL });
      const reset = await request(app)
        .post("/api/auth/email-otp/reset-password")
        .set(FROM_APP)
        .send({ email: EMAIL, otp: mail.codeFor(EMAIL), password: "physics notes 303" });
      expect(reset.status).toBe(200);
      await vi.waitFor(() => expect(mail.sent.at(-1)?.text).toContain("reset with a code"));

      for (const email of mail.sent) {
        for (const password of [PASSWORD, "chemistry lab 202", "physics notes 303"]) expect(email.text).not.toContain(password);
      }
    });

    it("won't reset with a used or wrong code, and keeps the old password", async () => {
      await signedUpAndVerified();
      await request(app).post("/api/auth/email-otp/request-password-reset").set(FROM_APP).send({ email: EMAIL });
      const otp = mail.codeFor(EMAIL);
      const send = (code: string, password: string) =>
        request(app).post("/api/auth/email-otp/reset-password").set(FROM_APP).send({ email: EMAIL, otp: code, password });

      expect((await send(wrong(otp), "physics notes 303")).status).toBe(400);
      expect((await send(otp, "physics notes 303")).status).toBe(200);
      // Used once: the same code can't set a password again.
      const again = await send(otp, "someone else's pick");
      expect(again.status).toBe(400);
      expect((await signIn(undefined, "physics notes 303")).status).toBe(200);
    });

    // Each refused sign-in takes REFUSAL_FLOOR_MS, and these make a dozen or more.
    describe("wrong passwords, per account", { timeout: 30_000 }, () => {
      const { wrongPasswords: RULE } = CODE_LIMITS;
      let spread: ReturnType<typeof createApp>;
      let ip = 0;
      /** A different client address for every request, as a credential-stuffing botnet would use. */
      const elsewhere = () => ({ ...FROM_APP, "X-Forwarded-For": `203.0.${Math.floor(++ip / 250)}.${ip % 250}` });
      const logIn = (email: string, password: string) =>
        request(spread).post("/api/auth/sign-in/email").set(elsewhere()).send({ email, password });
      const waitSince = (seconds: number) =>
        database.db.execute(sql`update auth_code_failure set last_failed_at = last_failed_at - make_interval(secs => ${seconds})`);

      beforeEach(() => {
        spread = createApp({
          config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 1 },
          checks: { database: database.ping },
          auth: testAuth(database.db, mail.mailer),
        });
      });

      it(`pauses logging in after ${RULE.free} wrong passwords in a row, from any number of IPs, even with the right one`, async () => {
        await signedUpAndVerified();
        for (let n = 0; n < RULE.free; n++) expect((await logIn(EMAIL, WRONG_PASSWORD)).status).toBe(401);

        const paused = await logIn(EMAIL, PASSWORD);

        expect(paused.status).toBe(429);
        expect(paused.body.code).toBe("TOO_MANY_WRONG_PASSWORDS");
        expect(paused.body.message).toContain("reset your password by email");
        expect(Number(paused.headers["retry-after"])).toBeGreaterThan(0);
        expect(Number(paused.headers["retry-after"])).toBeLessThanOrEqual(delayAfter(RULE.free, "password"));
      });

      it("answers an email with no account exactly the same way, so the pause can't reveal who has one", async () => {
        await signedUpAndVerified();
        const answers = async (email: string) => {
          const seen: number[] = [];
          for (let n = 0; n < RULE.free; n++) seen.push((await logIn(email, WRONG_PASSWORD)).status);
          const paused = await logIn(email, WRONG_PASSWORD);
          return { seen, status: paused.status, body: paused.body };
        };

        const real = await answers(EMAIL);
        const nobody = await answers("nobody@uni.edu");

        expect(nobody).toEqual(real);
      });

      it(`never pauses for more than ${RULE.maxDelaySeconds / 60} minutes, and a right password ends the streak`, async () => {
        await signedUpAndVerified();
        for (let n = 0; n < RULE.free + 20; n++) {
          await logIn(EMAIL, WRONG_PASSWORD);
          await waitSince(RULE.maxDelaySeconds); // as if each wait was sat out
        }
        expect(delayAfter(RULE.free + 20, "password")).toBe(RULE.maxDelaySeconds);

        expect((await logIn(EMAIL, PASSWORD)).status).toBe(200);
        expect(await database.db.select().from(authCodeFailure)).toEqual([]);
      });

      it("ends the pause once the password is reset by email", async () => {
        await signedUpAndVerified();
        for (let n = 0; n < RULE.free; n++) await logIn(EMAIL, WRONG_PASSWORD);
        expect((await logIn(EMAIL, PASSWORD)).status).toBe(429);

        await request(spread).post("/api/auth/email-otp/request-password-reset").set(elsewhere()).send({ email: EMAIL });
        const reset = await request(spread)
          .post("/api/auth/email-otp/reset-password")
          .set(elsewhere())
          .send({ email: EMAIL, otp: mail.codeFor(EMAIL), password: "physics notes 303" });
        expect(reset.status).toBe(200);

        expect((await logIn(EMAIL, "physics notes 303")).status).toBe(200);
      });

      /** A phone that's signed in, before anyone starts guessing. */
      const signedInPhone = async () => {
        const phone = request.agent(spread);
        expect((await phone.post("/api/auth/sign-in/email").set(elsewhere()).send({ email: EMAIL, password: PASSWORD })).status).toBe(200);
        return {
          change: (currentPassword: string) =>
            phone.post("/api/auth/change-password").set(elsewhere()).send({ currentPassword, newPassword: "chemistry lab 202" }),
          remove: (password: string) => phone.post("/api/auth/delete-user").set(elsewhere()).send({ password }),
        };
      };
      /** Enough wrong logins from strangers that logging in is paused. */
      const loginsPaused = async () => {
        for (let n = 0; n < RULE.free; n++) await logIn(EMAIL, WRONG_PASSWORD);
        expect((await logIn(EMAIL, PASSWORD)).status).toBe(429);
      };

      it("still lets a signed-in owner change their password while strangers have logging in paused", async () => {
        await signedUpAndVerified();
        const phone = await signedInPhone();
        await loginsPaused();

        const changed = await phone.change(PASSWORD);

        expect(changed.status).toBe(200);
        // The new password is the way back in from anywhere else, once the pause is over.
        await waitSince(RULE.maxDelaySeconds);
        expect((await logIn(EMAIL, "chemistry lab 202")).status).toBe(200);
      });

      it("still lets a signed-in owner delete their account while strangers have logging in paused", async () => {
        await signedUpAndVerified();
        const phone = await signedInPhone();
        await loginsPaused();

        expect((await phone.remove(PASSWORD)).status).toBe(200);
        expect(await database.db.select().from(user)).toEqual([]);
      });

      it(`pauses the current-password check on its own streak after ${RULE.free} wrong in a row, across change and delete`, async () => {
        await signedUpAndVerified();
        const phone = await signedInPhone();
        for (let n = 0; n < RULE.free; n++) {
          const res = n % 2 === 0 ? await phone.change(WRONG_PASSWORD) : await phone.remove(WRONG_PASSWORD);
          expect(res.status).toBe(400);
        }

        const paused = await phone.change(PASSWORD);

        expect(paused.status).toBe(429);
        expect(paused.body.code).toBe("TOO_MANY_WRONG_PASSWORDS");
        expect(paused.body.message).toContain("paused changing the password and deleting this account");
        expect(Number(paused.headers["retry-after"])).toBeLessThanOrEqual(delayAfter(RULE.free, "session_password"));
        expect((await phone.remove(PASSWORD)).status).toBe(429);
        expect(await database.db.select().from(user)).toHaveLength(1);
        // Guessing from a phone someone has picked up doesn't pause the owner's logins elsewhere.
        expect((await logIn(EMAIL, PASSWORD)).status).toBe(200);
      });

      it("ends a paused current-password check once the password is reset by email", async () => {
        await signedUpAndVerified();
        const phone = await signedInPhone();
        for (let n = 0; n < RULE.free; n++) await phone.change(WRONG_PASSWORD);
        expect((await phone.change(PASSWORD)).status).toBe(429);

        await request(spread).post("/api/auth/email-otp/request-password-reset").set(elsewhere()).send({ email: EMAIL });
        const reset = await request(spread)
          .post("/api/auth/email-otp/reset-password")
          .set(elsewhere())
          .send({ email: EMAIL, otp: mail.codeFor(EMAIL), password: "physics notes 303" });
        expect(reset.status).toBe(200);

        expect(await database.db.select().from(authCodeFailure)).toEqual([]);
      });
    });

    it("needs a session to change the password: nobody else's can be changed", async () => {
      await signedUpAndVerified();

      const res = await request(app)
        .post("/api/auth/change-password")
        .set(FROM_APP)
        .send({ currentPassword: PASSWORD, newPassword: "chemistry lab 202" });

      expect(res.status).toBe(401);
      expect((await signIn()).status).toBe(200);
    });
  });
});

/** The response to a raw POST, for the cases supertest can't send: a false Content-Length, a chunked body. */
type RawResponse = { status: number; headers: IncomingHttpHeaders; body: Record<string, unknown> | undefined };

/**
 * POSTs to a listening copy of `app`. With `chunks`, the body goes out chunked
 * (no Content-Length) unless `headers` sets one; without, only the headers
 * are sent and the request is left open, the way a large upload begins.
 */
async function rawPost(
  app: ReturnType<typeof createApp>,
  path: string,
  { headers = {}, chunks }: { headers?: Record<string, string>; chunks?: string[] },
): Promise<RawResponse> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise<RawResponse>((resolve, reject) => {
      const req = httpRequest(
        { host: "127.0.0.1", port, path, method: "POST", headers: { "Content-Type": "application/json", ...headers } },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => (text += chunk));
          res.on("end", () => {
            resolve({ status: res.statusCode!, headers: res.headers, body: text ? JSON.parse(text) : undefined });
            req.destroy();
          });
        },
      );
      req.on("error", reject);
      if (chunks) {
        for (const chunk of chunks) req.write(chunk);
        req.end();
      } else {
        req.flushHeaders();
      }
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

/** The auth body cap. It answers before Better Auth reads anything, so no database is needed. */
describe("auth request body limit", () => {
  const app = createApp({
    config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
    checks: { database: async () => {} },
    auth: offlineAuth(),
  });

  it("refuses a Content-Length over the limit without waiting for the body", async () => {
    const res = await rawPost(app, "/api/auth/sign-in/email", {
      headers: { ...FROM_APP, "Content-Length": String(10 * 1024 * 1024) },
    });

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      code: "BODY_TOO_LARGE",
      message: "That request is too large. Check what you entered and try again.",
    });
    expect(res.headers.connection).toBe("close");
  });

  it("refuses a chunked body once it streams past the limit", async () => {
    const chunk = "x".repeat(16 * 1024);

    const res = await rawPost(app, "/api/auth/sign-up/email", {
      headers: FROM_APP,
      chunks: Array.from({ length: 8 }, () => chunk), // 128 KB, no Content-Length
    });

    expect(res.status).toBe(413);
    expect(res.body?.code).toBe("BODY_TOO_LARGE");
  });

  it("refuses a body one byte over the limit, sent with an honest Content-Length", async () => {
    const res = await request(app)
      .post("/api/auth/sign-in/email")
      .set(FROM_APP)
      .set("Content-Type", "application/json")
      .send(" ".repeat(AUTH_BODY_LIMIT_BYTES + 1));

    expect(res.status).toBe(413);
  });
});
