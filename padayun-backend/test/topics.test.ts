import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { material, materialPage, section, topic, user } from "../src/db/schema/index.js";
import { addDays, addYears, utcDate } from "../src/lib/calendar-date.js";
import { captureMailer, givePlus, signedIn, testAuth, testDatabaseUrl as url, WEB_ORIGIN } from "./support.js";

/**
 * Topic CRUD, the backend of the 3-step create wizard, end to end against a
 * real Postgres with real sessions. Skipped without TEST_DATABASE_URL.
 */

type Client = Awaited<ReturnType<typeof signedIn>>;

/**
 * One moment for the whole file, handed to the app as its clock, so the
 * service's "today" and the dates below can't drift apart if a run crosses
 * UTC midnight.
 */
const NOW = new Date();
const TODAY = utcDate(NOW);
const IN_A_MONTH = addDays(TODAY, 30);
const FIELDS = [
  "analysedCount",
  "analysingCount",
  "createdAt",
  "deadline",
  "hasPlan",
  "id",
  "kind",
  "materialCount",
  "minutesPerNight",
  "name",
  "restWeekdays",
  "updatedAt",
];
const MIKA = "mika@uni.edu";
const JO = "jo@uni.edu";

describe.skipIf(!url)("topics", () => {
  let database: ReturnType<typeof createDatabase>;
  let app: ReturnType<typeof createApp>;
  /** Two signed-in students. B is the one trying to reach A's topics. */
  let a: Client;
  let b: Client;

  beforeAll(async () => {
    database = createDatabase(url!);
    await database.db.execute(
      sql`truncate "user", verification, rate_limit, auth_code_send, auth_code_failure cascade`,
    );
    const mail = captureMailer();
    app = createApp({
      config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
      checks: { database: database.ping },
      auth: testAuth(database.db, mail.mailer),
      db: database.db,
      now: () => NOW,
    });
    a = await signedIn(app, mail, MIKA, "Mika Larsen");
    b = await signedIn(app, mail, JO, "Jo Reyes");
    // More than Free's one topic: the limits themselves are billing.test.ts's.
    for (const email of [MIKA, JO]) await givePlus(database.db, email);
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await database.db.delete(topic);
  });

  const midterm = { kind: "exam", name: "BIO 101 midterm", deadline: IN_A_MONTH };

  const create = (client: Client, body: Record<string, unknown> = midterm) => client.post("/api/topics").send(body);

  /** Creates a topic as `client` and returns it as the API sent it. */
  async function created(client: Client, body: Record<string, unknown> = midterm) {
    const res = await create(client, body);
    expect(res.status).toBe(201);
    return res.body.topic as Record<string, unknown> & { id: string };
  }

  const rows = () => database.db.select().from(topic);

  describe("POST /api/topics", () => {
    it("creates a topic with 40 minutes a night and Sundays off, owned by the signed-in user", async () => {
      const res = await create(a, { ...midterm, name: "  BIO 101 midterm  " });

      expect(res.status).toBe(201);
      expect(Object.keys(res.body.topic).sort()).toEqual(FIELDS);
      expect(res.body.topic).toMatchObject({
        kind: "exam",
        name: "BIO 101 midterm",
        deadline: IN_A_MONTH,
        minutesPerNight: 40,
        restWeekdays: [0],
      });
      const [row] = await rows();
      const [mika] = await database.db.select().from(user).where(eq(user.email, MIKA));
      expect(row?.userId).toBe(mika!.id);
    });

    it("takes minutes a night and rest days from the wizard, rest days sorted", async () => {
      const res = await create(a, { ...midterm, kind: "presentation", minutesPerNight: 65, restWeekdays: [6, 0] });

      expect(res.status).toBe(201);
      expect(res.body.topic).toMatchObject({ kind: "presentation", minutesPerNight: 65, restWeekdays: [0, 6] });
    });

    it("allows no rest days at all", async () => {
      const res = await create(a, { ...midterm, restWeekdays: [] });

      expect(res.body.topic.restWeekdays).toEqual([]);
    });

    it.each([
      ["no kind", { name: "BIO 101", deadline: IN_A_MONTH }],
      ["a capitalised kind", { ...midterm, kind: "Exam" }],
      ["an unknown kind", { ...midterm, kind: "quiz" }],
      ["no name", { kind: "exam", deadline: IN_A_MONTH }],
      ["a blank name", { ...midterm, name: "   " }],
      ["a name over 120 characters", { ...midterm, name: "x".repeat(121) }],
      ["a NUL in the name", { ...midterm, name: "BIO\u0000101" }],
      ["a name of only NUL", { ...midterm, name: "\u0000" }],
      ["a control character in the name", { ...midterm, name: "BIO\u001B101" }],
      ["a name of only zero-width spaces", { ...midterm, name: "\u200B\u200B" }],
      ["no deadline", { kind: "exam", name: "BIO 101" }],
      ["a date that doesn't exist", { ...midterm, deadline: "2027-02-29" }],
      ["a date in another format", { ...midterm, deadline: "03/14/2027" }],
      ["a timestamp", { ...midterm, deadline: `${IN_A_MONTH}T08:00:00Z` }],
      ["minutes off the 5-minute step", { ...midterm, minutesPerNight: 42 }],
      ["minutes under 10", { ...midterm, minutesPerNight: 5 }],
      ["minutes over 120", { ...midterm, minutesPerNight: 125 }],
      ["minutes as text", { ...midterm, minutesPerNight: "40" }],
      ["a weekday outside 0–6", { ...midterm, restWeekdays: [7] }],
      ["a repeated rest day", { ...midterm, restWeekdays: [0, 0] }],
      ["every day off", { ...midterm, restWeekdays: [0, 1, 2, 3, 4, 5, 6] }],
      ["someone else's user id", { ...midterm, userId: "someone-else" }],
      ["an id", { ...midterm, id: "00000000-0000-4000-8000-000000000000" }],
      ["an array body", [midterm]],
    ])("refuses %s with a human message", async (_case, body) => {
      const res = await a.post("/api/topics").send(body as object);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("invalid_request");
      expect(res.body.error.message).not.toMatch(/invalid input|expected|received/i);
      expect(await rows()).toEqual([]);
    });

    it("keeps names in other scripts and with emoji", async () => {
      const res = await create(a, { ...midterm, name: "Kasaysayan ng Pilipinas — 歴史 📚" });

      expect(res.status).toBe(201);
      expect(res.body.topic.name).toBe("Kasaysayan ng Pilipinas — 歴史 📚");
    });

    it("says a week of repeated rest days is a repeat, not a week off", async () => {
      const res = await create(a, { ...midterm, restWeekdays: [0, 0, 0, 0, 0, 0, 0] });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toBe("List each rest day once.");
    });

    it("names an unknown field only when it looks like a field name", async () => {
      const plain = await create(a, { ...midterm, userId: "someone-else" });
      const markup = await create(a, { ...midterm, "<script>alert(1)</script>": 1 });

      expect(plain.body.error.message).toContain("userId");
      expect(markup.status).toBe(400);
      expect(markup.body.error.code).toBe("invalid_request");
      expect(markup.body.error.message).not.toContain("<");
      expect(markup.body.error.message).not.toContain("script");
    });

    it("refuses a body that isn't JSON at all", async () => {
      const res = await a.post("/api/topics").set("Content-Type", "application/json").send("{kind:");

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("invalid_json");
    });

    it("allows yesterday (the student may be a time zone behind) but not the day before", async () => {
      const yesterday = await create(a, { ...midterm, deadline: addDays(TODAY, -1) });
      const before = await create(a, { ...midterm, deadline: addDays(TODAY, -2) });

      expect(yesterday.status).toBe(201);
      expect(before.status).toBe(400);
      expect(before.body.error.code).toBe("deadline_in_past");
    });

    it("allows two years out and a day more (the student may be a time zone ahead) but not two", async () => {
      const twoYears = await create(a, { ...midterm, deadline: addYears(TODAY, 2) });
      const dayMore = await create(a, { ...midterm, deadline: addDays(addYears(TODAY, 2), 1) });
      const further = await create(a, { ...midterm, deadline: addDays(addYears(TODAY, 2), 2) });

      expect(twoYears.status).toBe(201);
      expect(dayMore.status).toBe(201);
      expect(further.status).toBe(400);
      expect(further.body.error.code).toBe("deadline_too_far");
    });
  });

  describe("GET /api/topics", () => {
    it("lists only the signed-in user's topics, soonest deadline first", async () => {
      await created(a, { ...midterm, name: "Later", deadline: addDays(TODAY, 60) });
      await created(a, { ...midterm, name: "Sooner", deadline: addDays(TODAY, 10) });
      await created(b, { ...midterm, name: "Jo's", deadline: addDays(TODAY, 5) });

      const res = await a.get("/api/topics");

      expect(res.status).toBe(200);
      expect(res.body.topics.map((t: { name: string }) => t.name)).toEqual(["Sooner", "Later"]);
      expect(Object.keys(res.body.topics[0]).sort()).toEqual(FIELDS);
    });

    it("breaks a tie on the deadline by creation, oldest first", async () => {
      const deadline = addDays(TODAY, 20);
      await created(a, { ...midterm, name: "First", deadline });
      await created(a, { ...midterm, name: "Second", deadline });
      await created(a, { ...midterm, name: "Third", deadline });

      const res = await a.get("/api/topics");

      expect(res.body.topics.map((t: { name: string }) => t.name)).toEqual(["First", "Second", "Third"]);
    });

    it("is an empty list before the first topic", async () => {
      const res = await a.get("/api/topics");

      expect(res.body).toEqual({ topics: [] });
    });
  });

  describe("GET /api/topics/:id", () => {
    it("returns the topic", async () => {
      const mine = await created(a);

      const res = await a.get(`/api/topics/${mine.id}`);

      expect(res.status).toBe(200);
      expect(res.body.topic).toEqual(mine);
    });

    it("answers a missing topic, a malformed id and another user's topic identically", async () => {
      const mine = await created(a);

      const missing = await b.get("/api/topics/00000000-0000-4000-8000-000000000000");
      const malformed = await b.get("/api/topics/not-a-uuid");
      const someoneElses = await b.get(`/api/topics/${mine.id}`);

      for (const res of [missing, malformed, someoneElses]) {
        expect(res.status).toBe(404);
        expect(res.body.error).toMatchObject({ code: "not_found", message: missing.body.error.message });
      }
    });
  });

  describe("PATCH /api/topics/:id", () => {
    it("changes the name, kind, minutes a night and rest days", async () => {
      const mine = await created(a);

      const res = await a
        .patch(`/api/topics/${mine.id}`)
        .send({ name: " BIO 101 final ", kind: "certification", minutesPerNight: 55, restWeekdays: [3, 0] });

      expect(res.status).toBe(200);
      expect(res.body.topic).toMatchObject({
        id: mine.id,
        name: "BIO 101 final",
        kind: "certification",
        minutesPerNight: 55,
        restWeekdays: [0, 3],
        deadline: IN_A_MONTH,
        createdAt: mine.createdAt,
      });
      expect(Date.parse(res.body.topic.updatedAt)).toBeGreaterThan(Date.parse(String(mine.updatedAt)));
    });

    it("changes only what it is sent", async () => {
      const mine = await created(a, { ...midterm, minutesPerNight: 30 });

      const res = await a.patch(`/api/topics/${mine.id}`).send({ restWeekdays: [] });

      expect(res.body.topic).toMatchObject({ name: mine.name, minutesPerNight: 30, restWeekdays: [] });
    });

    it("never moves the deadline, even alongside other changes", async () => {
      const mine = await created(a);

      const res = await a.patch(`/api/topics/${mine.id}`).send({ name: "Renamed", deadline: addDays(TODAY, 40) });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("deadline_fixed");
      expect((await a.get(`/api/topics/${mine.id}`)).body.topic).toEqual(mine);
    });

    it.each([
      ["an empty body", {}],
      ["a blank name", { name: " " }],
      ["a NUL in the name", { name: "BIO\u0000101" }],
      ["a name of only NUL", { name: "\u0000" }],
      ["a name of only zero-width spaces", { name: "\u200B" }],
      ["minutes off the step", { minutesPerNight: 47 }],
      ["every day off", { restWeekdays: [0, 1, 2, 3, 4, 5, 6] }],
      ["a new owner", { userId: "someone-else" }],
      ["a new id", { id: "00000000-0000-4000-8000-000000000000" }],
    ])("refuses %s", async (_case, body) => {
      const mine = await created(a);

      const res = await a.patch(`/api/topics/${mine.id}`).send(body);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("invalid_request");
      expect((await a.get(`/api/topics/${mine.id}`)).body.topic).toEqual(mine);
    });

    it("answers 404 for a missing topic or a malformed id", async () => {
      const missing = await a.patch("/api/topics/00000000-0000-4000-8000-000000000000").send({ name: "x" });
      const malformed = await a.patch("/api/topics/123").send({ name: "x" });

      expect([missing.status, malformed.status]).toEqual([404, 404]);
    });
  });

  describe("DELETE /api/topics/:id", () => {
    it("deletes the topic with its materials, pages and sections", async () => {
      const mine = await created(a);
      const [m] = await database.db
        .insert(material)
        .values({ topicId: mine.id, sourceType: "pdf", fileName: "handout-3.pdf" })
        .returning();
      await database.db.insert(materialPage).values({ materialId: m!.id, pageNumber: 1 });
      await database.db.insert(section).values({ materialId: m!.id, title: "Cells", sortOrder: 1, estimatedMinutes: 20 });

      const res = await a.delete(`/api/topics/${mine.id}`);

      expect(res.status).toBe(204);
      expect(res.text).toBe("");
      expect((await a.get(`/api/topics/${mine.id}`)).status).toBe(404);
      for (const table of [topic, material, materialPage, section]) {
        expect(await database.db.select().from(table)).toEqual([]);
      }
    });

    it("answers 404 the second time, and for a malformed id", async () => {
      const mine = await created(a);
      await a.delete(`/api/topics/${mine.id}`);

      expect((await a.delete(`/api/topics/${mine.id}`)).status).toBe(404);
      expect((await a.delete("/api/topics/nope")).status).toBe(404);
    });
  });

  describe("another user's topic", () => {
    it("can't be read, changed or deleted, and stays exactly as it was", async () => {
      const mine = await created(a);
      const path = `/api/topics/${mine.id}`;

      const read = await b.get(path);
      const patched = await b.patch(path).send({ name: "Jo was here", minutesPerNight: 120 });
      const deleted = await b.delete(path);

      for (const res of [read, patched, deleted]) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe("not_found");
      }
      expect((await a.get(path)).body.topic).toEqual(mine);
      expect((await b.get("/api/topics")).body.topics).toEqual([]);
    });
  });

  describe("signed out", () => {
    it.each([
      ["post", "/api/topics"],
      ["get", "/api/topics"],
      ["get", "/api/topics/00000000-0000-4000-8000-000000000000"],
      ["patch", "/api/topics/00000000-0000-4000-8000-000000000000"],
      ["delete", "/api/topics/00000000-0000-4000-8000-000000000000"],
    ] as const)("%s %s answers 401", async (method, path) => {
      const res = await request(app)[method](path).send(method === "post" ? midterm : { name: "x" });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("unauthenticated");
    });

    it("creates nothing", async () => {
      await request(app).post("/api/topics").send(midterm);

      expect(await rows()).toEqual([]);
    });
  });
});
