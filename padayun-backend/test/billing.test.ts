import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { freePagesMessage } from "../src/billing/limits.js";
import { createRevenueCat } from "../src/billing/revenuecat.js";
import { createDatabase } from "../src/db/index.js";
import { createEntitlementRepository, type PlusState } from "../src/repositories/entitlement-repository.js";
import { createTopicRepository } from "../src/repositories/topic-repository.js";
import { entitlement, topic, user } from "../src/db/schema/index.js";
import { addDays, utcDate } from "../src/lib/calendar-date.js";
import { REFRESH_EVERY_MS } from "../src/services/billing-service.js";
import { captureMailer, givePlus, signedIn, testAuth, testDatabaseUrl as url, WEB_ORIGIN } from "./support.js";

/**
 * Plus and the free limits (CLAUDE.md §7, §8e), end to end against a real
 * Postgres. RevenueCat is a fake behind its REST API's shape: these tests
 * never call it. Skipped without TEST_DATABASE_URL.
 */

type Client = Awaited<ReturnType<typeof signedIn>>;

const WEBHOOK_AUTH = "Bearer a-long-random-value-set-in-the-revenuecat-dashboard";
const MIKA = "mika@uni.edu";
const JO = "jo@uni.edu";

/** A RevenueCat subscriber, as `GET /v1/subscribers/{id}` answers. */
function subscriberWithPlus({
  expires = "2099-01-01T00:00:00Z",
  grace = null as string | null,
  periodType = "trial",
  unsubscribed = null as string | null,
  billingIssue = null as string | null,
  store = "PLAY_STORE",
  sandbox = false,
} = {}) {
  return {
    request_date: "2026-12-23T00:00:00Z",
    subscriber: {
      entitlements: {
        plus: { expires_date: expires, grace_period_expires_date: grace, product_identifier: "padayon_plus_term", purchase_date: "2026-12-20T00:00:00Z" },
      },
      subscriptions: {
        padayon_plus_term: {
          period_type: periodType,
          store,
          is_sandbox: sandbox,
          unsubscribe_detected_at: unsubscribed,
          billing_issues_detected_at: billingIssue,
          expires_date: expires,
        },
      },
      management_url: "https://play.google.com/store/account/subscriptions",
      original_app_user_id: "x",
    },
  };
}

const NO_PLUS = { request_date: "2026-12-23T00:00:00Z", subscriber: { entitlements: {}, subscriptions: {} } };

describe.skipIf(!url)("billing", () => {
  let database: ReturnType<typeof createDatabase>;
  let app: ReturnType<typeof createApp>;
  let a: Client;
  let b: Client;
  let aId: string;
  let bId: string;
  /** What the fake RevenueCat answers for each app user id; an id missing here gets a 500. */
  let customers: Map<string, unknown>;
  const fetch = vi.fn<typeof globalThis.fetch>();
  let clock: Date;
  /** Each test's clock is a day after the last one's, so no refresh is held back by an earlier test's. */
  let day = 0;

  beforeAll(async () => {
    database = createDatabase(url!);
    await database.db.execute(sql`truncate "user", verification, rate_limit, auth_code_send, auth_code_failure cascade`);
    const mail = captureMailer();
    fetch.mockImplementation(async (input, init) => {
      const href = input instanceof Request ? input.url : String(input);
      const headers = new Headers(init?.headers);
      if (headers.get("authorization") !== "Bearer sk_test_secret") return new Response("{}", { status: 401 });
      const id = decodeURIComponent(href.split("/subscribers/")[1] ?? "");
      const body = customers.get(id);
      return body === undefined ? new Response("{}", { status: 500 }) : Response.json(body);
    });
    app = createApp({
      config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
      checks: { database: database.ping },
      auth: testAuth(database.db, mail.mailer),
      db: database.db,
      revenueCat: createRevenueCat({ secretKey: "sk_test_secret", entitlementId: "plus", fetch }),
      revenueCatWebhookAuth: WEBHOOK_AUTH,
      now: () => clock,
    });
    a = await signedIn(app, mail, MIKA, "Mika Larsen");
    b = await signedIn(app, mail, JO, "Jo Reyes");
    const ids = await database.db.select({ id: user.id, email: user.email }).from(user);
    aId = ids.find((r) => r.email === MIKA)!.id;
    bId = ids.find((r) => r.email === JO)!.id;
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    clock = new Date(Date.UTC(2027, 0, 1) + ++day * 86_400_000);
    customers = new Map();
    fetch.mockClear();
    await database.db.delete(topic);
    await database.db.delete(entitlement);
  });

  const newTopic = (client: Client, name = "BIO 101 midterm") =>
    client.post("/api/topics").send({ kind: "exam", name, deadline: addDays(utcDate(clock), 30) });

  /** `authorization` null: sent without the header. */
  const webhook = (event: Record<string, unknown>, authorization: string | null = WEBHOOK_AUTH) => {
    const req = request(app).post("/api/billing/revenuecat");
    if (authorization !== null) req.set("Authorization", authorization);
    return req.send({ api_version: "1.0", event: { id: crypto.randomUUID(), ...event } });
  };

  describe("the free topic limit", () => {
    it("allows one topic on Free, and refuses a second with the code the app maps to the paywall", async () => {
      expect((await newTopic(a)).status).toBe(201);

      const second = await newTopic(a, "CHEM quiz");

      expect(second.status).toBe(402);
      expect(second.body.error).toMatchObject({
        code: "quota_exceeded",
        message: "Free covers one topic at a time. Delete the one you’ve finished with, or go Plus for every deadline.",
        details: { limit: 1, used: 1 },
      });
      expect(await database.db.select().from(topic)).toHaveLength(1);
    });

    it("gives the room back when the topic is deleted", async () => {
      const first = await newTopic(a);
      expect((await a.delete(`/api/topics/${first.body.topic.id}`)).status).toBe(204);

      expect((await newTopic(a, "CHEM quiz")).status).toBe(201);
    });

    it("counts each student's own topics", async () => {
      expect((await newTopic(a)).status).toBe(201);

      expect((await newTopic(b)).status).toBe(201);
    });

    it("makes a second topic created at the same moment wait for the first, so only one fits", async () => {
      const topics = createTopicRepository(database.db);
      const values = { kind: "exam" as const, name: "One", deadline: addDays(utcDate(clock), 30) };
      const refuseOverOne = ({ topics: held }: { topics: number }) => {
        if (held >= 1) throw new Error("no room");
      };
      // The first is held inside its transaction, after counting, until the second has started.
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const first = topics.insert(aId, values, async (counts) => {
        await held;
        refuseOverOne(counts);
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const second = topics.insert(aId, { ...values, name: "Two" }, refuseOverOne);
      await new Promise((resolve) => setTimeout(resolve, 100));
      release();

      const outcomes = await Promise.allSettled([first, second]);

      expect(outcomes.map((o) => o.status)).toEqual(["fulfilled", "rejected"]);
      expect(await database.db.select().from(topic)).toHaveLength(1);
    });

    it("has no topic limit on Plus, and the limit is back once Plus has ended", async () => {
      await givePlus(database.db, MIKA);
      for (const name of ["One", "Two", "Three"]) expect((await newTopic(a, name)).status).toBe(201);

      await givePlus(database.db, MIKA, { expiresAt: new Date(clock.getTime() - 1000) });

      expect((await newTopic(a, "Four")).status).toBe(402);
      // What was made on Plus stays.
      expect(await database.db.select().from(topic)).toHaveLength(3);
    });
  });

  describe("GET /api/subscription", () => {
    it("needs a signed-in student", async () => {
      expect((await request(app).get("/api/subscription")).status).toBe(401);
    });

    it("shows Free with the limits and what the student holds against them", async () => {
      await newTopic(a);

      const res = await a.get("/api/subscription");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        plan: "free",
        plus: null,
        limits: { topics: { used: 1, max: 1 }, pages: { used: 0, max: 20 } },
        purchases: true,
      });
      expect(fetch).not.toHaveBeenCalled();
    });

    it("shows Plus with no limits, and an ended Plus as Free with when it ended", async () => {
      const ends = new Date(clock.getTime() + 86_400_000);
      await givePlus(database.db, MIKA, { expiresAt: ends });

      const plus = await a.get("/api/subscription");
      expect(plus.body).toMatchObject({
        plan: "plus",
        plus: { productId: "padayon_plus_term", expiresAt: ends.toISOString(), willRenew: true },
        limits: { topics: { max: null }, pages: { max: null } },
      });

      clock = new Date(ends.getTime() + 1);
      const ended = await a.get("/api/subscription");
      expect(ended.body).toMatchObject({ plan: "free", plus: { expiresAt: ends.toISOString() }, limits: { topics: { max: 1 } } });
    });
  });

  describe("POST /api/subscription/refresh", () => {
    it("reads Plus from RevenueCat's REST API for the signed-in student, and stores it", async () => {
      customers.set(aId, subscriberWithPlus({ grace: "2099-01-04T00:00:00Z" }));

      const res = await a.post("/api/subscription/refresh");

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        plan: "plus",
        plus: {
          productId: "padayon_plus_term",
          periodType: "trial",
          store: "play_store",
          sandbox: false,
          // The grace period, being later, is when Plus really ends.
          expiresAt: "2099-01-04T00:00:00.000Z",
          willRenew: true,
          billingIssue: false,
          managementUrl: "https://play.google.com/store/account/subscriptions",
        },
      });
      expect(String(fetch.mock.calls[0]![0])).toBe(`https://api.revenuecat.com/v1/subscribers/${aId}`);
      expect(await database.db.select().from(entitlement)).toHaveLength(1);
    });

    it("takes nothing from the request body: only RevenueCat decides", async () => {
      customers.set(aId, NO_PLUS);

      const res = await a.post("/api/subscription/refresh").send({ plan: "plus", expiresAt: "2099-01-01" });

      expect(res.body.plan).toBe("free");
      expect(await database.db.select().from(entitlement)).toEqual([]);
    });

    it("says when renewal is off or a payment failed", async () => {
      customers.set(aId, subscriberWithPlus({ periodType: "normal", unsubscribed: "2026-12-21T00:00:00Z", billingIssue: "2026-12-22T00:00:00Z" }));

      const res = await a.post("/api/subscription/refresh");

      expect(res.body.plus).toMatchObject({ periodType: "normal", willRenew: false, billingIssue: true });
    });

    it("asks RevenueCat at most every few seconds per student", async () => {
      customers.set(aId, NO_PLUS);
      await a.post("/api/subscription/refresh");
      customers.set(aId, subscriberWithPlus());

      expect((await a.post("/api/subscription/refresh")).body.plan).toBe("free");
      clock = new Date(clock.getTime() + REFRESH_EVERY_MS);
      expect((await a.post("/api/subscription/refresh")).body.plan).toBe("plus");
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("answers 503 with a human message when RevenueCat can't be reached, and keeps what was stored", async () => {
      await givePlus(database.db, MIKA);

      const res = await a.post("/api/subscription/refresh");

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("billing_unavailable");
      expect(res.body.error.message).toMatch(/Anything you bought is safe/);
      expect((await a.get("/api/subscription")).body.plan).toBe("plus");
    });

    it("refuses a RevenueCat answer that isn't the expected shape", async () => {
      customers.set(aId, { subscriber: { entitlements: { plus: { expires_date: "soon" } } } });

      expect((await a.post("/api/subscription/refresh")).status).toBe(503);
      expect(await database.db.select().from(entitlement)).toEqual([]);
    });
  });

  describe("the RevenueCat webhook", () => {
    it("refuses a request without the dashboard's authorization value, and fetches nothing", async () => {
      for (const authorization of [null, "Bearer wrong", `${WEBHOOK_AUTH}x`]) {
        const res = await webhook({ type: "INITIAL_PURCHASE", app_user_id: aId }, authorization);
        expect(res.status).toBe(401);
      }
      expect(fetch).not.toHaveBeenCalled();
    });

    it("fetches the customer named in the event and stores their Plus, ignoring what the event claims", async () => {
      customers.set(aId, subscriberWithPlus({ periodType: "normal" }));

      const res = await webhook({
        type: "INITIAL_PURCHASE",
        app_user_id: aId,
        // Fields like these aren't read: a forged event can at most cause a fetch.
        entitlement_ids: ["plus"],
        expiration_at_ms: 1,
        period_type: "TRIAL",
      });

      expect(res.status).toBe(200);
      const [row] = await database.db.select().from(entitlement);
      expect(row).toMatchObject({ userId: aId, periodType: "normal", expiresAt: new Date("2099-01-01T00:00:00Z") });
    });

    it("removes Plus once RevenueCat has none for the customer", async () => {
      await givePlus(database.db, MIKA);
      customers.set(aId, NO_PLUS);

      expect((await webhook({ type: "EXPIRATION", app_user_id: aId })).status).toBe(200);

      expect(await database.db.select().from(entitlement)).toEqual([]);
    });

    it("updates both sides of a transfer, and skips ids that aren't accounts here", async () => {
      await givePlus(database.db, MIKA);
      customers.set(aId, NO_PLUS);
      customers.set(bId, subscriberWithPlus());

      const res = await webhook({
        type: "TRANSFER",
        transferred_from: [aId, "$RCAnonymousID:abc"],
        transferred_to: [bId],
      });

      expect(res.status).toBe(200);
      const rows = await database.db.select({ userId: entitlement.userId }).from(entitlement);
      expect(rows).toEqual([{ userId: bId }]);
      const asked = fetch.mock.calls.map((call) => decodeURIComponent(String(call[0]).split("/subscribers/")[1]!));
      expect(asked.sort()).toEqual([aId, bId].sort());
    });

    it("answers a TEST event without fetching anything", async () => {
      expect((await webhook({ type: "TEST", app_user_id: aId })).status).toBe(200);
      expect(fetch).not.toHaveBeenCalled();
    });

    it("answers 503 when RevenueCat can't be reached, so RevenueCat sends it again later", async () => {
      const res = await webhook({ type: "RENEWAL", app_user_id: aId });

      expect(res.status).toBe(503);
    });

    it("refuses a body that isn't a RevenueCat event", async () => {
      const res = await request(app).post("/api/billing/revenuecat").set("Authorization", WEBHOOK_AUTH).send({ hello: "world" });

      expect(res.status).toBe(400);
    });
  });

  describe("without RevenueCat set up", () => {
    let bare: ReturnType<typeof createApp>;
    let kai: Client;

    beforeAll(async () => {
      const mail = captureMailer();
      bare = createApp({
        config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
        checks: { database: database.ping },
        auth: testAuth(database.db, mail.mailer),
        db: database.db,
        revenueCatWebhookAuth: WEBHOOK_AUTH,
      });
      kai = await signedIn(bare, mail, "kai@uni.edu", "Kai Santos");
    });

    it("has no webhook, offers no purchase, and says so when asked to refresh", async () => {
      const hook = await request(bare)
        .post("/api/billing/revenuecat")
        .set("Authorization", WEBHOOK_AUTH)
        .send({ event: { id: "e", type: "TEST" } });
      const status = await kai.get("/api/subscription");
      const refresh = await kai.post("/api/subscription/refresh");

      expect(hook.status).toBe(404);
      expect(status.body).toMatchObject({ plan: "free", purchases: false });
      expect(refresh.status).toBe(503);
      expect(refresh.body.error.code).toBe("billing_not_set_up");
    });
  });

  describe("two answers from RevenueCat, out of order", () => {
    const PLUS: PlusState = {
      productId: "padayon_plus_term",
      periodType: "normal",
      store: "play_store",
      sandbox: false,
      expiresAt: new Date("2099-01-01T00:00:00Z"),
      willRenew: true,
      billingIssue: false,
      managementUrl: null,
    };
    const at = (minute: number) => new Date(Date.UTC(2027, 5, 1, 0, minute));

    it("doesn't let an older answer put back Plus that a newer one removed", async () => {
      const entitlements = createEntitlementRepository(database.db);
      await entitlements.save(aId, PLUS, at(0));

      // Asked at :02, answered first: Plus was refunded.
      expect(await entitlements.save(aId, null, at(2))).toBe("saved");
      // Asked at :01, before the refund, answered last.
      expect(await entitlements.save(aId, PLUS, at(1))).toBe("stale");

      expect(await entitlements.hasPlus(aId, at(3))).toBe(false);
    });

    it("doesn't let an older answer take away Plus that a newer one gave", async () => {
      const entitlements = createEntitlementRepository(database.db);
      await entitlements.save(aId, null, at(10));

      expect(await entitlements.save(aId, PLUS, at(12))).toBe("saved");
      expect(await entitlements.save(aId, null, at(11))).toBe("stale");

      expect(await entitlements.hasPlus(aId, at(13))).toBe(true);
      await entitlements.save(aId, null, at(20));
    });
  });

  // Last: it deletes Jo.
  it("deletes a student's Plus with their account", async () => {
    await givePlus(database.db, JO);

    await database.db.delete(user).where(eq(user.id, bId));

    expect(await database.db.select().from(entitlement).where(eq(entitlement.userId, bId))).toEqual([]);
  });
});

describe("what RevenueCat reports that counts as Plus", () => {
  const answering = (body: unknown) => vi.fn<typeof globalThis.fetch>(async () => Response.json(body));

  it("doesn't count a Test Store purchase, which anyone with the app's key can make, unless told to", async () => {
    const body = subscriberWithPlus({ store: "TEST_STORE", sandbox: true });

    const strict = createRevenueCat({ secretKey: "sk", entitlementId: "plus", fetch: answering(body) });
    // Allowing sandbox isn't allowing the Test Store.
    const sandboxOnly = createRevenueCat({ secretKey: "sk", entitlementId: "plus", allowSandbox: true, fetch: answering(body) });
    const dev = createRevenueCat({ secretKey: "sk", entitlementId: "plus", allowTestStore: true, fetch: answering(body) });

    expect(await strict.plusFor("u")).toBeNull();
    expect(await sandboxOnly.plusFor("u")).toBeNull();
    expect(await dev.plusFor("u")).toMatchObject({ store: "test_store", sandbox: true });
  });

  it("doesn't count a store sandbox purchase unless told to", async () => {
    const body = subscriberWithPlus({ store: "APP_STORE", sandbox: true });

    const strict = createRevenueCat({ secretKey: "sk", entitlementId: "plus", fetch: answering(body) });
    const review = createRevenueCat({ secretKey: "sk", entitlementId: "plus", allowSandbox: true, fetch: answering(body) });

    expect(await strict.plusFor("u")).toBeNull();
    expect(await review.plusFor("u")).toMatchObject({ store: "app_store", sandbox: true });
  });

  it("doesn't count Plus whose purchase can't be found or doesn't say where it was made", async () => {
    const noRecord = subscriberWithPlus();
    noRecord.subscriber.subscriptions = {} as typeof noRecord.subscriber.subscriptions;
    const noStore = subscriberWithPlus();
    delete (noStore.subscriber.subscriptions.padayon_plus_term as { store?: string }).store;

    for (const body of [noRecord, noStore]) {
      const rc = createRevenueCat({ secretKey: "sk", entitlementId: "plus", fetch: answering(body) });
      expect(await rc.plusFor("u")).toBeNull();
    }
  });

  it("reads a one-off purchase, and takes one that doesn't say it was paid for as a test purchase", async () => {
    const oneOff = (purchase: Record<string, unknown>) => {
      const body = subscriberWithPlus();
      return {
        ...body,
        subscriber: { ...body.subscriber, subscriptions: {}, non_subscriptions: { padayon_plus_term: [purchase] } },
      };
    };

    const paid = createRevenueCat({ secretKey: "sk", entitlementId: "plus", fetch: answering(oneOff({ store: "APP_STORE", is_sandbox: false })) });
    const unsaid = createRevenueCat({ secretKey: "sk", entitlementId: "plus", fetch: answering(oneOff({ store: "APP_STORE" })) });

    expect(await paid.plusFor("u")).toMatchObject({ store: "app_store", sandbox: false, willRenew: false });
    expect(await unsaid.plusFor("u")).toBeNull();
  });

  it("counts a paid store purchase", async () => {
    const paid = createRevenueCat({ secretKey: "sk", entitlementId: "plus", fetch: answering(subscriberWithPlus()) });

    expect(await paid.plusFor("u")).toMatchObject({ store: "play_store", sandbox: false });
  });
});

describe("freePagesMessage", () => {
  it("says what a file counts as, and what room is left", () => {
    expect(freePagesMessage(24, 0)).toMatch(/^This file has 24 pages, and Free has room for 20 more/);
    expect(freePagesMessage(6, 18, 1)).toMatch(/^This deck has 1 slide but as much text as 6 pages, and Free has room for 2 more/);
    // A deck whose slides are the count is spoken of like any file.
    expect(freePagesMessage(30, 0, 30)).toMatch(/^This file has 30 pages/);
    expect(freePagesMessage(3, 20)).toMatch(/your files already use them/);
  });
});
