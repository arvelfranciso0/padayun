import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { createRateLimits, RATE_LIMITED, RATE_LIMITS, type RateLimitSettings } from "../src/middleware/rate-limits.js";
import { captureMailer, offlineAuth, signedIn, testAuth, testDatabaseUrl as url, WEB_ORIGIN } from "./support.js";

/**
 * The abuse limits (CLAUDE.md §7, layer 1), with small numbers so a test
 * can reach them. The product quotas are billing.test.ts's.
 */

const redisUrl = process.env.TEST_REDIS_URL;

const SMALL: RateLimitSettings = {
  api: { windowMs: 60_000, limit: 5 },
  uploads: { windowMs: 15 * 60_000, limit: 2 },
  analysis: { windowMs: 60 * 60_000, limit: 1 },
};

const config = (trustProxy = 0) => ({ CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: trustProxy });

/** An app that has the limits and nothing behind them but the always-on routes. */
function limitedApp({ trustProxy = 0, settings = SMALL } = {}) {
  return createApp({
    config: config(trustProxy),
    checks: { database: async () => {} },
    auth: offlineAuth(),
    rateLimits: createRateLimits({ settings }),
  });
}

describe("the API limit, signed out", () => {
  it("lets a client through up to the limit, then answers 429 with when to come back", async () => {
    const app = limitedApp();

    for (let i = 0; i < SMALL.api.limit; i++) {
      // Signed out, so 401: still counted.
      expect((await request(app).get("/api/me")).status).toBe(401);
    }
    const res = await request(app).get("/api/me");

    expect(res.status).toBe(429);
    expect(res.body.error).toMatchObject({
      code: RATE_LIMITED,
      message: "That’s a lot of requests in a short time. Wait a minute and try again.",
    });
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(res.headers["retry-after"])).toBeLessThanOrEqual(60);
    expect(res.headers["ratelimit-policy"]).toMatch(/"api"; q=5; w=60/);
  });

  it("leaves the health checks and anything outside /api alone", async () => {
    const app = limitedApp();

    for (let i = 0; i < SMALL.api.limit + 3; i++) {
      expect((await request(app).get("/health")).status).toBe(200);
    }
    expect((await request(app).get("/api/me")).status).toBe(401);
  });

  it("leaves RevenueCat's webhook alone: it's authenticated, and a limit would only drop its retries", async () => {
    const app = limitedApp();

    for (let i = 0; i < SMALL.api.limit + 3; i++) {
      // Not mounted in this app, so 404: never 429.
      expect((await request(app).post("/api/billing/revenuecat").send({})).status).toBe(404);
    }
  });

  it("counts a path however it's spelled, since the routes ignore case and a trailing slash", async () => {
    const app = limitedApp();

    for (let i = 0; i < SMALL.api.limit; i++) {
      await request(app).get(i % 2 === 0 ? "/API/me" : "/api/Me/");
    }

    expect((await request(app).get("/Api/ME")).status).toBe(429);
    // The exemption is spelled loosely too, and still only covers the webhook.
    expect((await request(app).post("/API/Billing/RevenueCat/").send({})).status).toBe(404);
  });

  it("counts by the address Express trusts, so a made-up X-Forwarded-For doesn't buy a fresh allowance", async () => {
    const app = limitedApp({ trustProxy: 0 });

    for (let i = 0; i < SMALL.api.limit; i++) {
      await request(app).get("/api/me").set("X-Forwarded-For", `203.0.113.${i}`);
    }

    expect((await request(app).get("/api/me").set("X-Forwarded-For", "198.51.100.7")).status).toBe(429);
  });

  it("behind a proxy that is trusted, counts each client apart", async () => {
    const app = limitedApp({ trustProxy: 1 });

    for (let i = 0; i < SMALL.api.limit; i++) {
      await request(app).get("/api/me").set("X-Forwarded-For", "203.0.113.1");
    }

    expect((await request(app).get("/api/me").set("X-Forwarded-For", "203.0.113.1")).status).toBe(429);
    expect((await request(app).get("/api/me").set("X-Forwarded-For", "203.0.113.2")).status).toBe(401);
  });
});

describe("the upload and analysis limits", () => {
  // Generous for everything else, so only the tight one is reached.
  const settings: RateLimitSettings = { ...SMALL, api: { windowMs: 60_000, limit: 100 } };

  it("caps starting uploads, and says when to try again", async () => {
    const app = limitedApp({ settings });

    for (let i = 0; i < settings.uploads.limit; i++) {
      // No material routes in this app, so 404 while under the limit.
      expect((await request(app).post("/api/topics/t/materials").send({})).status).toBe(404);
    }
    const res = await request(app).post("/api/topics/t/materials").send({});

    expect(res.status).toBe(429);
    expect(res.body.error.message).toBe("That’s a lot of uploads started in a short time. Try again in 15 minutes.");
    // Listing a topic's files isn't starting an upload.
    expect((await request(app).get("/api/topics/t/materials")).status).toBe(404);
  });

  it("caps asking for analysis, which costs money each time, across a student's topics", async () => {
    const app = limitedApp({ settings });

    expect((await request(app).post("/api/topics/a/analysis").send({})).status).toBe(404);
    const res = await request(app).post("/api/topics/b/analysis").send({});

    expect(res.status).toBe(429);
    expect(res.body.error.message).toBe(
      "That’s a lot of analyses asked for in a short time, and each one costs money to run. Try again in 60 minutes.",
    );
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(59 * 60);
  });

  it("can't be dodged by spelling the analysis path in capitals", async () => {
    const app = limitedApp({ settings });

    await request(app).post("/API/topics/a/analysis").send({});

    expect((await request(app).post("/Api/Topics/b/Analysis/").send({})).status).toBe(429);
    expect((await request(app).post("/API/TOPICS/c/MATERIALS").send({})).status).toBe(404);
  });

  it("keeps the production numbers far above what the app itself sends", () => {
    // Material status polls every few seconds; a minute of it is a small share of this.
    expect(RATE_LIMITS.api).toEqual({ windowMs: 60_000, limit: 300 });
    expect(RATE_LIMITS.uploads.limit).toBeGreaterThanOrEqual(20);
    expect(RATE_LIMITS.analysis.limit).toBeGreaterThanOrEqual(10);
  });
});

describe("when Redis stops answering", () => {
  it("lets the API through, but refuses analysis, which can't be queued without Redis anyway", async () => {
    // Nothing listens on port 1.
    const dead = new Redis("redis://127.0.0.1:1", { maxRetriesPerRequest: 0, commandTimeout: 200, retryStrategy: () => null });
    dead.on("error", () => {});
    const app = createApp({
      config: config(),
      checks: { database: async () => {} },
      auth: offlineAuth(),
      rateLimits: createRateLimits({ redis: dead, settings: SMALL }),
    });

    expect((await request(app).get("/api/me")).status).toBe(401);
    expect((await request(app).post("/api/topics/a/analysis").send({})).status).toBe(500);
    dead.disconnect();
  });
});

describe.skipIf(!redisUrl)("with Redis", () => {
  let redis: Redis;
  const prefix = `rl-test:${randomUUID()}:`;

  beforeAll(() => {
    redis = new Redis(redisUrl!);
  });

  afterAll(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
  });

  it("shares the count between API instances, so running two doesn't double the allowance", async () => {
    const app = () =>
      createApp({
        config: config(),
        checks: { database: async () => {} },
        auth: offlineAuth(),
        rateLimits: createRateLimits({ redis, settings: SMALL, prefix }),
      });
    const one = app();
    const two = app();

    for (let i = 0; i < SMALL.api.limit; i++) {
      await request(i % 2 === 0 ? one : two).get("/api/me");
    }

    expect((await request(one).get("/api/me")).status).toBe(429);
    expect((await request(two).get("/api/me")).status).toBe(429);
    expect(await redis.keys(`${prefix}api:*`)).toHaveLength(1);
  });
});

describe.skipIf(!url)("signed in", () => {
  let database: ReturnType<typeof createDatabase>;
  let app: ReturnType<typeof createApp>;
  let mail: ReturnType<typeof captureMailer>;
  let auth: ReturnType<typeof testAuth>;

  beforeAll(async () => {
    database = createDatabase(url!);
    await database.db.execute(sql`truncate "user", verification, rate_limit, auth_code_send, auth_code_failure cascade`);
    mail = captureMailer();
    auth = testAuth(database.db, mail.mailer);
    app = createApp({
      config: config(),
      checks: { database: database.ping },
      auth,
      db: database.db,
      rateLimits: createRateLimits({ settings: SMALL }),
    });
  });

  afterAll(async () => {
    await database.close();
  });

  it("counts each student apart, even on one shared address (a campus network)", async () => {
    const mika = await signedIn(app, mail, "mika@uni.edu", "Mika Larsen");
    const jo = await signedIn(app, mail, "jo@uni.edu", "Jo Reyes");

    for (let i = 0; i < SMALL.api.limit; i++) {
      expect((await mika.get("/api/me")).status).toBe(200);
    }

    expect((await mika.get("/api/me")).status).toBe(429);
    expect((await jo.get("/api/me")).status).toBe(200);
  });

  it("looks the session up once a request, not again in each route", async () => {
    const kai = await signedIn(app, mail, "kai@uni.edu", "Kai Tan");
    const lookups = vi.spyOn(auth.api, "getSession");

    expect((await kai.get("/api/me")).status).toBe(200);

    expect(lookups).toHaveBeenCalledTimes(1);
    lookups.mockRestore();
  });
});
