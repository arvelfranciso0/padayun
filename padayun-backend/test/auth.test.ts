import { createHash } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { APP_ORIGIN } from "../src/auth/index.js";
import { createDatabase } from "../src/db/index.js";
import { session, topic, user, verification } from "../src/db/schema/index.js";
import { captureMailer, testAuth, testDatabaseUrl as url, WEB_ORIGIN } from "./support.js";

/**
 * The account flows the app's auth screens depend on, end to end against a
 * real Postgres: sign up → code → verified and signed in, forgot password,
 * change password, change email, delete account. Plus the hardening around
 * them. Skipped without TEST_DATABASE_URL.
 */

/** What the Expo client sends with every auth request (@better-auth/expo). */
const FROM_APP = { "expo-origin": APP_ORIGIN };
const EMAIL = "mika@uni.edu";
const PASSWORD = "biology101";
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
    await database.db.execute(sql`truncate "user", verification, rate_limit cascade`);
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
      const again = await signUp({ name: "Someone Else", password: "different99" });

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

      const res = await reset("weakpassword");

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
        .send({ currentPassword: PASSWORD, newPassword: "weakpassword" });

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
    it.each(["/sign-in/email-otp", "/request-password-reset", "/reset-password", "/change-email"])(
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
  });
});
