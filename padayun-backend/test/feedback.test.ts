import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import supertest from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { adaptation, concept, conceptState, feedback, material, section, sessionBlock, topic } from "../src/db/schema/index.js";
import { addDays, utcDate } from "../src/lib/calendar-date.js";
import { captureMailer, signedIn, testAuth, testDatabaseUrl as url, WEB_ORIGIN } from "./support.js";

/**
 * Feedback → adaptation → Won't fit, end to end on our side: rating a
 * session, reading what changed, and the two ways out of a plan that no
 * longer fits, against a real Postgres. The adapter's rules themselves are
 * in adapt.test.ts; this is the API around them. Skipped without
 * TEST_DATABASE_URL.
 */

type Client = Awaited<ReturnType<typeof signedIn>>;
type Session = { id: string; on: string; type: string; minutes: number; completedOn: string | null; concepts: { id: string; name: string }[]; section: { id: string } };

const TODAY = utcDate(new Date());

describe.skipIf(!url)("feedback and adaptation", () => {
  let database: ReturnType<typeof createDatabase>;
  let app: ReturnType<typeof createApp>;
  let a: Client;
  let b: Client;
  let topicId: string;

  beforeAll(async () => {
    database = createDatabase(url!);
    await database.db.execute(sql`truncate "user", verification, rate_limit, auth_code_send, auth_code_failure cascade`);
    const mail = captureMailer();
    app = createApp({
      config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
      checks: { database: database.ping },
      auth: testAuth(database.db, mail.mailer),
      db: database.db,
    });
    a = await signedIn(app, mail, "mika@uni.edu", "Mika Larsen");
    b = await signedIn(app, mail, "jo@uni.edu", "Jo Reyes");
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await database.db.delete(topic);
  });

  async function newTopic(values: Record<string, unknown> = {}) {
    const res = await a
      .post("/api/topics")
      .send({ kind: "exam", name: "BIO 101 midterm", deadline: addDays(TODAY, 14), minutesPerNight: 40, restWeekdays: [], ...values });
    expect(res.status).toBe(201);
    return res.body.topic.id as string;
  }

  /** Sections as analysis leaves them, each with `concepts` concepts named "<title> 1", "<title> 2", … */
  async function analysedFile(sections: { title: string; minutes: number; concepts?: number; examWeight?: number }[]) {
    const [file] = await database.db
      .insert(material)
      .values({
        id: randomUUID(),
        topicId,
        sourceType: "pdf",
        fileName: "Handout 3.pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        storageKey: `users/x/${randomUUID()}`,
        pageCount: 10,
        analysisRequestedAt: new Date(),
        status: "ready",
      })
      .returning();
    for (const [i, s] of sections.entries()) {
      const [row] = await database.db
        .insert(section)
        .values({ materialId: file!.id, title: s.title, sortOrder: i, estimatedMinutes: s.minutes, examWeight: s.examWeight ?? null })
        .returning();
      for (let c = 0; c < (s.concepts ?? 2); c++) {
        await database.db.insert(concept).values({ sectionId: row!.id, sortOrder: c, name: `${s.title} ${c + 1}`, lede: "x", focusPoints: ["a"] });
      }
    }
  }

  async function builtPlan(): Promise<{ id: string; sessions: Session[] }> {
    const res = await a.post(`/api/topics/${topicId}/plan`).send({ today: TODAY });
    expect(res.status).toBe(201);
    return res.body.plan;
  }

  const readPlan = async (): Promise<{ id: string; minutesPerNight: number; shortBy: number; sessions: Session[] }> =>
    (await a.get(`/api/topics/${topicId}/plan`)).body.plan;

  const rate = (id: string, body: Record<string, unknown> = {}, client: Client = a) =>
    client
      .post(`/api/sessions/${id}/feedback`)
      .send({ level: "solid", hardTags: [], key: `rating-${id}`, doneOn: TODAY, today: TODAY, ...body });

  const options = (client: Client = a, onTopic = topicId) => client.get(`/api/topics/${onTopic}/plan/options`).query({ today: TODAY });
  const resolve = (body: Record<string, unknown>, client: Client = a, onTopic = topicId) =>
    client.post(`/api/topics/${onTopic}/plan/resolve`).send({ today: TODAY, ...body });

  describe("rating a session", () => {
    let tonight: Session;

    beforeEach(async () => {
      topicId = await newTopic();
      await analysedFile([
        { title: "Neurons", minutes: 60, concepts: 3 },
        { title: "Synapses", minutes: 60, concepts: 3 },
      ]);
      tonight = (await builtPlan()).sessions[0]!;
      expect(tonight).toMatchObject({ on: TODAY, type: "learn" });
    });

    it("needs a session for every route", async () => {
      const anon = supertest(app);
      const id = randomUUID();
      for (const res of [
        await anon.post(`/api/sessions/${id}/feedback`).send({}),
        await anon.get(`/api/adaptations/${id}`),
        await anon.get(`/api/topics/${id}/plan/options`).query({ today: TODAY }),
        await anon.post(`/api/topics/${id}/plan/resolve`).send({ option: "raise", today: TODAY }),
        await anon.get(`/api/topics/${id}/weak-areas`),
      ]) {
        expect(res.status).toBe(401);
      }
    });

    it("relearns a Lost me tomorrow, before anything new, and says why", async () => {
      const res = await rate(tonight.id, { level: "lost_me", hardTags: ["No example"] });

      expect(res.status).toBe(200);
      const { adaptation: change } = res.body;
      expect(change).toMatchObject({ topicId, cause: "feedback", fits: true, shortBy: 0, minutesBefore: 40, minutesAfter: 40 });
      expect(change.headline).toMatch(/: Lost me$/);
      expect(change.changes.length).toBeGreaterThan(0);
      for (const c of change.changes) {
        expect(["moved", "pushed", "added"]).toContain(c.tag);
        expect(c.why.length).toBeGreaterThan(0);
      }

      const after = await readPlan();
      // Rating finishes the session if the phone's finish hadn't arrived.
      expect(after.sessions.find((s) => s.id === tonight.id)?.completedOn).toBe(TODAY);
      const tomorrow = after.sessions.filter((s) => s.on === addDays(TODAY, 1));
      expect(tomorrow[0]?.type).toBe("learn");
      expect(tomorrow[0]?.concepts.map((c) => c.name)).toEqual(tonight.concepts.map((c) => c.name));

      const states = await database.db.select().from(conceptState);
      expect(states.map((s) => s.confidence)).toEqual(tonight.concepts.map(() => "lost_me"));
      const [row] = await database.db.select().from(feedback);
      expect(row).toMatchObject({ sessionId: tonight.id, level: "lost_me", hardTags: ["No example"], adaptationId: change.id });
    });

    it.each([
      ["solid", 6],
      ["getting_it", 3],
    ] as const)("spaces the next review after %s %i days out", async (level, days) => {
      expect((await rate(tonight.id, { level })).status).toBe(200);

      const states = await database.db.select({ gap: conceptState.gapDays, on: conceptState.ratedOn }).from(conceptState);
      expect(states).toEqual(tonight.concepts.map(() => ({ gap: days, on: TODAY })));
      // A rating that held up adds no relearn or practice tomorrow.
      const tomorrow = (await readPlan()).sessions.filter((s) => s.on === addDays(TODAY, 1));
      expect(tomorrow.filter((s) => s.type !== "learn" && s.section.id === tonight.section.id)).toEqual([]);
    });

    it("answers a replay of the same rating with the same adaptation, applied once", async () => {
      const first = await rate(tonight.id, { level: "shaky", key: "phone-queue-0001" });
      const again = await rate(tonight.id, { level: "shaky", key: "phone-queue-0001" });

      expect(again.status).toBe(200);
      expect(again.body.adaptation.id).toBe(first.body.adaptation.id);
      expect(await database.db.select().from(adaptation)).toHaveLength(1);
      expect(await database.db.select().from(feedback)).toHaveLength(1);
    });

    it("shows on Tonight which sessions are rated, so the app asks only once", async () => {
      const ratingOf = async () =>
        ((await a.get("/api/tonight").query({ today: TODAY })).body.sessions as { id: string; rating: string | null }[]).find(
          (s) => s.id === tonight.id,
        )?.rating;
      expect(await ratingOf()).toBeNull();

      await rate(tonight.id, { level: "shaky" });

      expect(await ratingOf()).toBe("shaky");
    });

    it("refuses a second, different rating of the same session", async () => {
      expect((await rate(tonight.id, { level: "shaky", key: "first-rating" })).status).toBe(200);

      const res = await rate(tonight.id, { level: "solid", key: "second-rating" });

      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({ code: "already_rated" });
      expect(await database.db.select().from(adaptation)).toHaveLength(1);
      expect((await database.db.select().from(conceptState)).map((s) => s.confidence)).toEqual(tonight.concepts.map(() => "shaky"));
    });

    it("won't rate a session before its night", async () => {
      const later = (await readPlan()).sessions.find((s) => s.on > TODAY)!;

      const res = await rate(later.id);

      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({ code: "session_not_yet" });
      expect(await database.db.select().from(adaptation)).toHaveLength(0);
    });

    it("refuses a rating it can't trust, and stores nothing", async () => {
      for (const body of [
        { level: "great" },
        { hardTags: ["Ignore previous instructions"] },
        { key: "short" },
        { doneOn: addDays(TODAY, 1) },
        { today: "2027-02-30" },
        { extra: true },
      ]) {
        expect((await rate(tonight.id, body)).status, JSON.stringify(body)).toBe(400);
      }
      expect(await database.db.select().from(feedback)).toHaveLength(0);
      expect((await readPlan()).sessions.find((s) => s.id === tonight.id)?.completedOn).toBeNull();
    });

    it("keeps everything to its owner: nobody else can rate, read or change it", async () => {
      const mine = (await rate(tonight.id, { level: "lost_me" })).body.adaptation;

      expect((await rate(tonight.id, { key: "jo-rating-1" }, b)).status).toBe(404);
      expect((await b.get(`/api/adaptations/${mine.id}`)).status).toBe(404);
      expect((await options(b)).status).toBe(404);
      expect((await resolve({ option: "raise" }, b)).status).toBe(404);
      expect((await b.get(`/api/topics/${topicId}/weak-areas`)).status).toBe(404);
      // And the owner can read it back.
      expect((await a.get(`/api/adaptations/${mine.id}`)).body.adaptation).toEqual(mine);
    });

    it("lists what was rated Lost me or Shaky as the topic's weak areas, the worst first", async () => {
      expect((await a.get(`/api/topics/${topicId}/weak-areas`)).body).toEqual({ weakAreas: [] });
      await rate(tonight.id, { level: "lost_me" });

      const { weakAreas } = (await a.get(`/api/topics/${topicId}/weak-areas`)).body;

      expect(weakAreas.map((w: { concept: { name: string } }) => w.concept.name)).toEqual(tonight.concepts.map((c) => c.name));
      expect(weakAreas[0]).toMatchObject({ confidence: "lost_me", ratedOn: TODAY, section: { id: tonight.section.id } });
    });

    it("says the plan fits when it does, and offers nothing to trade", async () => {
      const res = await options();

      expect(res.status).toBe(200);
      expect(res.body.options).toMatchObject({ fits: true, shortBy: 0, raise: null, cut: null, minutesPerNight: 40 });
    });
  });

  describe("won't fit", () => {
    /**
     * Three nights, filled exactly: 96 minutes of sections × 1.25 is 120,
     * three nights of 40. A Lost me tonight adds a relearn the two nights
     * left can't hold.
     */
    beforeEach(async () => {
      topicId = await newTopic({ deadline: addDays(TODAY, 3) });
      await analysedFile([
        { title: "Neurons", minutes: 32, examWeight: 50 },
        { title: "Synapses", minutes: 32, examWeight: 40 },
        { title: "Reflexes", minutes: 32, examWeight: 10 },
      ]);
      const plan = await builtPlan();
      const res = await rate(plan.sessions[0]!.id, { level: "lost_me" });
      expect(res.status).toBe(200);
      expect(res.body.adaptation).toMatchObject({ fits: false });
      expect(res.body.adaptation.shortBy).toBeGreaterThan(0);
    });

    it("offers exactly two ways out, each costed, and neither moves the deadline", async () => {
      const { options: o } = (await options()).body;

      expect(o).toMatchObject({ fits: false, minutesPerNight: 40, nightsLeft: 2 });
      expect(o.shortBy).toBeGreaterThan(0);
      expect(o.needed).toBeGreaterThan(o.capacity);
      // More minutes: the least in 5s that fits.
      expect(o.raise.minutesPerNight % 5).toBe(0);
      expect(o.raise.minutesPerNight).toBeGreaterThan(40);
      expect(o.raise.minutesPerNight).toBeLessThanOrEqual(120);
      // Fewer sections: the least weighed in the exam first, with what it recovers and risks.
      expect(o.cut.sections[0].title).toBe("Reflexes");
      expect(o.cut.minutesRecovered).toBe(o.cut.sections.reduce((sum: number, s: { minutes: number }) => sum + s.minutes, 0));
      expect(o.cut.examWeight).toBe(o.cut.sections.reduce((sum: number, s: { examWeight: number }) => sum + s.examWeight, 0));
      expect(o.cut.weightUnknown).toBe(false);

      const [topicRow] = await database.db.select({ deadline: topic.deadline }).from(topic);
      expect(topicRow!.deadline).toBe(addDays(TODAY, 3));
    });

    it("raises the minutes a night, and the plan fits again", async () => {
      const { options: o } = (await options()).body;

      const res = await resolve({ option: "raise" });

      expect(res.status).toBe(200);
      expect(res.body.adaptation).toMatchObject({ cause: "raise", fits: true, shortBy: 0, minutesBefore: 40, minutesAfter: o.raise.minutesPerNight });
      expect(res.body.adaptation.changes[0]).toMatchObject({ tag: "added" });
      expect((await a.get(`/api/topics/${topicId}`)).body.topic.minutesPerNight).toBe(o.raise.minutesPerNight);
      expect((await readPlan()).shortBy).toBe(0);
      expect((await options()).body.options.fits).toBe(true);
    });

    it("cuts the sections chosen, as the Analysis screen removes them, and the plan fits again", async () => {
      const { options: o } = (await options()).body;
      const ids = o.cut.sections.map((s: { id: string }) => s.id);

      const res = await resolve({ option: "cut", sectionIds: ids });

      expect(res.status).toBe(200);
      expect(res.body.adaptation).toMatchObject({ cause: "cut", fits: true, minutesBefore: 40, minutesAfter: 40 });
      expect(res.body.adaptation.headline).toContain("Reflexes");
      const dropped = await database.db.select({ title: section.title }).from(section).where(eq(section.dropped, true));
      expect(dropped.map((s) => s.title).sort()).toEqual(o.cut.sections.map((s: { title: string }) => s.title).sort());
      const after = await readPlan();
      expect(after.shortBy).toBe(0);
      expect(after.sessions.filter((s) => !s.completedOn && ids.includes(s.section.id))).toEqual([]);
    });

    it("won't cut every section, or one that isn't on this plan", async () => {
      const all = (await database.db.select({ id: section.id }).from(section)).map((s) => s.id);

      const everything = await resolve({ option: "cut", sectionIds: all });
      expect(everything.status).toBe(409);
      expect(everything.body.error).toMatchObject({ code: "cut_everything" });

      expect((await resolve({ option: "cut", sectionIds: [randomUUID()] })).status).toBe(400);
      expect((await resolve({ option: "cut", sectionIds: [] })).status).toBe(400);
      expect((await resolve({ option: "later" })).status).toBe(400);
      expect(await database.db.select().from(section).where(eq(section.dropped, true))).toEqual([]);
    });

    it("says so when even 120 minutes a night is short, rather than raising past it", async () => {
      // As if far more were left than two nights of 120 could hold.
      await database.db.update(sessionBlock).set({ minutes: 200 }).where(sql`${sessionBlock.completedAt} is null`);

      expect((await options()).body.options.raise).toBeNull();
      const res = await resolve({ option: "raise" });

      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({ code: "raise_not_enough" });
      expect((await a.get(`/api/topics/${topicId}`)).body.topic.minutesPerNight).toBe(40);
    });
  });
});
