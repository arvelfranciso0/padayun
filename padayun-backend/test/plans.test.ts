import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { concept, material, plan, section, sessionBlock, topic } from "../src/db/schema/index.js";
import { addDays, utcDate } from "../src/lib/calendar-date.js";
import { REVIEW_MULTIPLIER } from "../src/scheduler/schedule.js";
import { CALENDAR_MAX_DAYS } from "../src/services/plan-service.js";
import { captureMailer, givePlus, signedIn, testAuth, testDatabaseUrl as url, WEB_ORIGIN } from "./support.js";

/**
 * Plans, end to end on our side: the build, read and calendar routes
 * against a real Postgres, with sections put in place the way analysis
 * leaves them. Skipped without TEST_DATABASE_URL.
 */

type Client = Awaited<ReturnType<typeof signedIn>>;

const TODAY = utcDate(new Date());

describe.skipIf(!url)("plans", () => {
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
    // More than Free's one topic: the limits themselves are billing.test.ts's.
    for (const email of ["mika@uni.edu", "jo@uni.edu"]) await givePlus(database.db, email);
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await database.db.delete(topic);
    topicId = await newTopic(a);
  });

  async function newTopic(client: Client, values: Record<string, unknown> = {}) {
    const res = await client
      .post("/api/topics")
      .send({ kind: "exam", name: "BIO 101 midterm", deadline: addDays(TODAY, 14), minutesPerNight: 40, restWeekdays: [], ...values });
    expect(res.status).toBe(201);
    return res.body.topic.id as string;
  }

  /**
   * A file as analysis leaves it: ready, with these sections, each with
   * `concepts` concepts named "<section> 1", "<section> 2", …
   */
  async function analysedFile(sections: { title: string; minutes: number; concepts?: number; dropped?: boolean }[], onTopic = topicId) {
    const [file] = await database.db
      .insert(material)
      .values({
        id: randomUUID(),
        topicId: onTopic,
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
    const rows = [];
    for (const [i, s] of sections.entries()) {
      const [row] = await database.db
        .insert(section)
        .values({ materialId: file!.id, title: s.title, sortOrder: i, estimatedMinutes: s.minutes, dropped: s.dropped ?? false })
        .returning();
      for (let c = 0; c < (s.concepts ?? 2); c++) {
        await database.db
          .insert(concept)
          .values({ sectionId: row!.id, sortOrder: c, name: `${s.title} ${c + 1}`, lede: "x", focusPoints: ["a"] });
      }
      rows.push(row!);
    }
    return { file: file!, sections: rows };
  }

  const build = (client: Client = a, onTopic = topicId, body: unknown = { today: TODAY }) =>
    client.post(`/api/topics/${onTopic}/plan`).send(body as object);
  const read = (client: Client = a, onTopic = topicId) => client.get(`/api/topics/${onTopic}/plan`);
  const total = (sessions: { minutes: number }[]) => sessions.reduce((sum, s) => sum + s.minutes, 0);

  describe("building", () => {
    it("has no plan until one is built", async () => {
      expect((await read()).body).toEqual({ plan: null });
      expect((await a.get(`/api/topics/${topicId}`)).body.topic.hasPlan).toBe(false);
    });

    it("plans every minute of the kept sections × 1.25, from today, each session saying what it covers", async () => {
      await analysedFile([
        { title: "Neurons", minutes: 60, concepts: 3 },
        { title: "Reflexes", minutes: 30, concepts: 2 },
        { title: "Not on the exam", minutes: 45, dropped: true },
      ]);

      const res = await build();

      expect(res.status).toBe(201);
      const { plan: built } = res.body;
      expect(built).toMatchObject({ startsOn: TODAY, minutesPerNight: 40, neededMinutes: Math.round(90 * REVIEW_MULTIPLIER), stale: false });
      expect(total(built.sessions)).toBe(built.neededMinutes);
      expect(built.sessions[0]).toMatchObject({
        on: TODAY,
        type: "learn",
        section: { title: "Neurons", fileName: "Handout 3.pdf" },
        concepts: [{ id: expect.any(String), name: "Neurons 1" }],
      });
      // The removed section is nowhere in it.
      expect(built.sessions.some((s: { section: { title: string } }) => s.section.title === "Not on the exam")).toBe(false);
      // A review covers its whole section.
      const review = built.sessions.find((s: { type: string }) => s.type === "review");
      expect(review.concepts.map((c: { name: string }) => c.name)).toEqual(["Neurons 1", "Neurons 2", "Neurons 3"]);

      expect((await read()).body).toEqual(res.body);
      expect((await a.get(`/api/topics/${topicId}`)).body.topic.hasPlan).toBe(true);
    });

    it("builds again on the same plan, keeping what's finished and replacing what's left", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60, concepts: 4 }]);
      const first = (await build()).body.plan;
      const tonight = first.sessions[0];
      expect(tonight).toMatchObject({ on: TODAY, type: "learn" });
      expect((await a.post(`/api/sessions/${tonight.id}/complete`).send({ doneOn: TODAY })).status).toBe(200);

      const second = (await build()).body.plan;

      expect(second.id).toBe(first.id); // its ratings and adaptations hang off this row
      expect(await database.db.select().from(plan)).toHaveLength(1);
      expect(await database.db.select().from(sessionBlock)).toHaveLength(second.sessions.length);
      // The finished session is still there, and what it covered isn't planned to be learned again.
      expect(second.sessions.find((s: { id: string }) => s.id === tonight.id)).toMatchObject({ completedOn: TODAY });
      const learnedAgain = second.sessions
        .filter((s: { id: string; type: string }) => s.type === "learn" && s.id !== tonight.id)
        .flatMap((s: { concepts: { name: string }[] }) => s.concepts.map((c) => c.name));
      for (const c of tonight.concepts) expect(learnedAgain).not.toContain(c.name);
    });

    it("ends with one plan when two builds land at once", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60 }]);

      const results = await Promise.all([build(), build(), build()]);

      expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(await database.db.select().from(plan)).toHaveLength(1);
    });
  });

  describe("out of date", () => {
    beforeEach(async () => {
      await analysedFile([
        { title: "Neurons", minutes: 60 },
        { title: "Reflexes", minutes: 30 },
      ]);
      expect((await build()).status).toBe(201);
    });

    it("says so once the minutes a night change, and is current again once rebuilt", async () => {
      await a.patch(`/api/topics/${topicId}`).send({ minutesPerNight: 45 });

      expect((await read()).body.plan.stale).toBe(true);
      await build();
      expect((await read()).body.plan).toMatchObject({ stale: false, minutesPerNight: 45 });
    });

    it("says so once the rest days change", async () => {
      await a.patch(`/api/topics/${topicId}`).send({ restWeekdays: [0] });

      expect((await read()).body.plan.stale).toBe(true);
    });

    it("says so once a section is removed or put back", async () => {
      // As PATCH /api/sections/:id leaves it (that route is tested with analysis).
      await database.db.update(section).set({ dropped: true }).where(eq(section.title, "Reflexes"));
      expect((await read()).body.plan.stale).toBe(true);

      await database.db.update(section).set({ dropped: false }).where(eq(section.title, "Reflexes"));
      expect((await read()).body.plan.stale).toBe(false);
    });

    it("loses a deleted file's sessions, and says the plan is out of date", async () => {
      const [file] = await database.db.select().from(material);
      await database.db.delete(material).where(eq(material.id, file!.id));

      expect((await read()).body.plan).toMatchObject({ stale: true, sessions: [] });
    });

    it("goes with its topic", async () => {
      await a.delete(`/api/topics/${topicId}`);

      expect(await database.db.select().from(plan)).toEqual([]);
      expect(await database.db.select().from(sessionBlock)).toEqual([]);
    });
  });

  describe("refusing", () => {
    it("won't stretch a plan that doesn't fit: it says how short, and what would fix it", async () => {
      const short = await newTopic(a, { deadline: addDays(TODAY, 4), minutesPerNight: 20 });
      await analysedFile([{ title: "Neurons", minutes: 100 }], short);

      const res = await build(a, short);

      // 4 nights × 20 = 80 minutes; the work is 125. 125 / 4 = 31.25, so 35 a night would do.
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: "plan_wont_fit",
        details: { needed: 125, capacity: 80, nights: 4, raiseTo: 35 },
      });
      expect(res.body.error.message).toMatch(/Raise it to 35 minutes a night, or remove sections/);
      expect(res.body.error.message).toMatch(/deadline stays put/);
      expect((await read(a, short)).body.plan).toBeNull();
    });

    it("says only removing sections helps when even 120 minutes a night is short", async () => {
      const short = await newTopic(a, { deadline: addDays(TODAY, 2), minutesPerNight: 120 });
      await analysedFile([{ title: "Everything", minutes: 180 }, { title: "More", minutes: 180 }], short);

      const res = await build(a, short);

      expect(res.body.error).toMatchObject({ code: "plan_wont_fit", details: { raiseTo: null } });
      expect(res.body.error.message).toMatch(/Even 120 minutes a night is short/);
    });

    it("waits for files still being read, so the plan includes them", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60 }]);
      await database.db.insert(material).values({
        topicId,
        sourceType: "pdf",
        fileName: "Lecture 4.pdf",
        sizeBytes: 100,
        storageKey: "users/x/y",
        analysisRequestedAt: new Date(),
        status: "mapping",
      });

      const res = await build();

      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({ code: "analysis_in_progress", message: expect.stringMatching(/^1 file is still being read/) });
    });

    it("has nothing to plan before analysis, or with every section removed", async () => {
      const before = await build();
      expect(before.body.error).toMatchObject({ code: "plan_nothing_to_plan", message: expect.stringMatching(/analysed yet/) });

      await analysedFile([{ title: "Neurons", minutes: 60, dropped: true }]);
      const allGone = await build();
      expect(allGone.body.error).toMatchObject({ code: "plan_nothing_to_plan", message: expect.stringMatching(/Every section is removed/) });
    });

    it("has no nights to plan on the day of the deadline", async () => {
      const due = await newTopic(a, { deadline: TODAY });
      await analysedFile([{ title: "Neurons", minutes: 60 }], due);

      expect((await build(a, due)).body.error.code).toBe("plan_no_nights");
    });

    it("takes the device's today only within a day of the server's", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60 }]);

      expect((await build(a, topicId, { today: addDays(TODAY, 1) })).status).toBe(201);
      expect((await build(a, topicId, { today: addDays(TODAY, -1) })).status).toBe(201);
      const far = await build(a, topicId, { today: addDays(TODAY, 3) });
      expect(far.status).toBe(400);
      expect(far.body.error.code).toBe("bad_today");
    });

    it("refuses a body that isn't just today's date", async () => {
      for (const body of [{}, { today: "tomorrow" }, { today: "2027-02-30" }, { today: TODAY, minutesPerNight: 120 }]) {
        const res = await build(a, topicId, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.error.code).toBe("invalid_request");
      }
    });
  });

  describe("someone else's", () => {
    it("is a 404 to read, to build, and for an id that isn't one", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60 }]);
      await build();

      for (const res of [await read(b), await build(b), await read(a, "not-a-uuid"), await read(a, randomUUID())]) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe("not_found");
      }
    });
  });

  describe("the calendar", () => {
    it("adds up each night's minutes per topic, across topics, with the deadlines in range", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60 }]);
      const other = await newTopic(a, { name: "CHEM 110 quiz", deadline: addDays(TODAY, 3) });
      await analysedFile([{ title: "Bonds", minutes: 30 }], other);
      const mine = (await build()).body.plan;
      const theirs = (await build(a, other)).body.plan;

      const res = await a.get("/api/calendar").query({ from: TODAY, to: addDays(TODAY, 20) });

      expect(res.status).toBe(200);
      const tonight = res.body.days.filter((d: { date: string }) => d.date === TODAY);
      expect(tonight).toEqual([
        // Soonest deadline first.
        { date: TODAY, topicId: other, name: "CHEM 110 quiz", minutes: total(theirs.sessions.filter((s: { on: string }) => s.on === TODAY)), sessions: expect.any(Number) },
        { date: TODAY, topicId, name: "BIO 101 midterm", minutes: total(mine.sessions.filter((s: { on: string }) => s.on === TODAY)), sessions: expect.any(Number) },
      ]);
      expect(total(res.body.days)).toBe(mine.neededMinutes + theirs.neededMinutes);
      expect(res.body.deadlines).toEqual([
        { date: addDays(TODAY, 3), topicId: other, name: "CHEM 110 quiz", kind: "exam" },
        { date: addDays(TODAY, 14), topicId, name: "BIO 101 midterm", kind: "exam" },
      ]);
    });

    it("shows only the student's own", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60 }]);
      await build();

      const res = await b.get("/api/calendar").query({ from: TODAY, to: addDays(TODAY, 20) });

      expect(res.body).toEqual({ days: [], deadlines: [] });
    });

    it("takes a range of real dates, in order, of at most 93 days", async () => {
      const cases = [
        {},
        { from: TODAY },
        { from: "soon", to: TODAY },
        { from: addDays(TODAY, 1), to: TODAY },
        { from: TODAY, to: addDays(TODAY, CALENDAR_MAX_DAYS) },
      ];
      for (const query of cases) {
        const res = await a.get("/api/calendar").query(query);
        expect(res.status, JSON.stringify(query)).toBe(400);
      }
      expect((await a.get("/api/calendar").query({ from: TODAY, to: addDays(TODAY, CALENDAR_MAX_DAYS - 1) })).status).toBe(200);
    });

    it("needs a session", async () => {
      const { default: supertest } = await import("supertest");
      expect((await supertest(app).get("/api/calendar").query({ from: TODAY, to: TODAY })).status).toBe(401);
      expect((await supertest(app).get(`/api/topics/${topicId}/plan`)).status).toBe(401);
      expect((await supertest(app).get("/api/tonight").query({ today: TODAY })).status).toBe(401);
      expect((await supertest(app).post(`/api/sessions/${randomUUID()}/complete`).send({ doneOn: TODAY })).status).toBe(401);
    });
  });

  describe("tonight", () => {
    const YESTERDAY = addDays(TODAY, -1);
    const tonight = (client: Client = a, today = TODAY) => client.get("/api/tonight").query({ today });
    const finish = (id: string, client: Client = a, doneOn = TODAY) => client.post(`/api/sessions/${id}/complete`).send({ doneOn });

    it("gives tonight's sessions with every concept card in full, and the pages they come from", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60, concepts: 3 }]);
      await database.db.update(concept).set({ lede: "The cell that signals.", focusPoints: ["Dendrites", "Axon"], pageStart: 12, pageEnd: 14 }).where(eq(concept.name, "Neurons 1"));
      await database.db.update(section).set({ pageStart: 10, pageEnd: 20 });
      const built = (await build()).body.plan;

      const res = await tonight();

      expect(res.status).toBe(200);
      expect(res.body.today).toBe(TODAY);
      expect(res.body.missed).toEqual([]);
      const planned = built.sessions.filter((s: { on: string }) => s.on === TODAY);
      expect(res.body.sessions.map((s: { id: string }) => s.id)).toEqual(planned.map((s: { id: string }) => s.id));
      expect(res.body.sessions[0]).toEqual({
        id: planned[0].id,
        on: TODAY,
        type: "learn",
        minutes: planned[0].minutes,
        part: 1,
        parts: planned[0].parts,
        completedOn: null,
        rating: null,
        topic: { id: topicId, name: "BIO 101 midterm", kind: "exam", deadline: addDays(TODAY, 14) },
        section: { id: expect.any(String), title: "Neurons", fileName: "Handout 3.pdf", pages: { start: 10, end: 20 } },
        concepts: [
          { id: expect.any(String), name: "Neurons 1", lede: "The cell that signals.", focusPoints: ["Dendrites", "Axon"], pages: { start: 12, end: 14 } },
          ...planned[0].concepts.slice(1).map((c: { id: string; name: string }) => ({ id: c.id, name: c.name, lede: "x", focusPoints: ["a"], pages: null })),
        ],
      });
    });

    it("carries the sessions of an earlier night left undone, until they're done", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60 }]);
      const built = (await build(a, topicId, { today: YESTERDAY })).body.plan;
      const yesterdays = built.sessions.filter((s: { on: string }) => s.on === YESTERDAY);
      expect(yesterdays.length).toBeGreaterThan(0);

      const before = (await tonight()).body;
      expect(before.missed.map((s: { id: string }) => s.id)).toEqual(yesterdays.map((s: { id: string }) => s.id));

      // Done today, a day late: it leaves the missed list, and tonight's stay.
      expect((await finish(yesterdays[0].id)).status).toBe(200);
      const after = (await tonight()).body;
      expect(after.missed.map((s: { id: string }) => s.id)).toEqual(yesterdays.slice(1).map((s: { id: string }) => s.id));
      expect(after.sessions).toEqual(before.sessions);
    });

    it("keeps tonight's sessions once done, marked with the day", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60 }]);
      await build();
      const [first] = (await tonight()).body.sessions;

      await finish(first.id);

      const again = (await tonight()).body.sessions;
      expect(again[0]).toMatchObject({ id: first.id, completedOn: TODAY });
      expect((await read()).body.plan.sessions[0]).toMatchObject({ id: first.id, completedOn: TODAY });
    });

    it("runs across topics, the nearer deadline first, and leaves out a topic whose deadline has come", async () => {
      await analysedFile([{ title: "Neurons", minutes: 60 }]);
      const soon = await newTopic(a, { name: "CHEM 110 quiz", deadline: addDays(TODAY, 3) });
      await analysedFile([{ title: "Bonds", minutes: 30 }], soon);
      const over = await newTopic(a, { name: "Old quiz", deadline: addDays(TODAY, 2) });
      await analysedFile([{ title: "Gone", minutes: 30 }], over);
      for (const id of [topicId, soon, over]) expect((await build(a, id)).status).toBe(201);
      await database.db.update(topic).set({ deadline: TODAY }).where(eq(topic.id, over));

      const names = (await tonight()).body.sessions.map((s: { topic: { name: string } }) => s.topic.name);

      expect(names).toContain("BIO 101 midterm");
      expect(names).toContain("CHEM 110 quiz");
      expect(names).not.toContain("Old quiz");
      expect(names).toEqual([...names.filter((n: string) => n === "CHEM 110 quiz"), ...names.filter((n: string) => n === "BIO 101 midterm")]);
    });

    it("takes the student's today, within a day of the server's", async () => {
      for (const today of [undefined, "tonight", addDays(TODAY, 2), addDays(TODAY, -2)]) {
        const res = await a.get("/api/tonight").query(today === undefined ? {} : { today });
        expect(res.status, String(today)).toBe(400);
      }
    });

    describe("finishing a session", () => {
      it("records it once: a replay keeps the first record", async () => {
        await analysedFile([{ title: "Neurons", minutes: 60 }]);
        const built = (await build(a, topicId, { today: YESTERDAY })).body.plan;
        const id = built.sessions[0].id;

        const first = await finish(id, a, YESTERDAY);
        const replays = await Promise.all([finish(id), finish(id), finish(id)]);

        expect(first.status).toBe(200);
        expect(first.body).toEqual({ session: { id, on: YESTERDAY, completedOn: YESTERDAY } });
        for (const res of replays) expect(res.body).toEqual(first.body);
        const [row] = await database.db.select().from(sessionBlock).where(eq(sessionBlock.id, id));
        expect(row).toMatchObject({ completedOn: YESTERDAY, completedAt: expect.any(Date) });
      });

      it("ends with one record when the same session is finished twice at once", async () => {
        await analysedFile([{ title: "Neurons", minutes: 60 }]);
        const built = (await build(a, topicId, { today: YESTERDAY })).body.plan;
        const id = built.sessions[0].id;

        const results = await Promise.all([finish(id, a, YESTERDAY), finish(id, a, TODAY)]);

        expect(results.map((r) => r.status)).toEqual([200, 200]);
        expect(results[0]!.body).toEqual(results[1]!.body);
      });

      it("takes a finish sent late from a phone that was offline", async () => {
        await analysedFile([{ title: "Neurons", minutes: 60 }]);
        const built = (await build(a, topicId, { today: YESTERDAY })).body.plan;
        const id = built.sessions[0].id;
        // As if the session's night were a week ago, and the phone only now back online.
        await database.db.update(sessionBlock).set({ on: addDays(TODAY, -7) }).where(eq(sessionBlock.id, id));

        const res = await finish(id, a, addDays(TODAY, -7));

        expect(res.status).toBe(200);
        expect(res.body.session.completedOn).toBe(addDays(TODAY, -7));
      });

      it("refuses a session whose night hasn't come, and a date past tomorrow", async () => {
        await analysedFile([{ title: "Neurons", minutes: 200 }]);
        const built = (await build()).body.plan;
        const later = built.sessions.find((s: { on: string }) => s.on > addDays(TODAY, 1));
        expect(later).toBeDefined();

        const early = await finish(later.id);
        expect(early.status).toBe(409);
        expect(early.body.error.code).toBe("session_not_yet");

        const future = await finish(later.id, a, addDays(TODAY, 2));
        expect(future.status).toBe(400);
        expect(future.body.error.code).toBe("bad_today");

        const [row] = await database.db.select().from(sessionBlock).where(eq(sessionBlock.id, later.id));
        expect(row!.completedAt).toBeNull();
      });

      it("is a 404 for someone else's session, a missing one, or an id that isn't one", async () => {
        await analysedFile([{ title: "Neurons", minutes: 60 }]);
        const id = (await build()).body.plan.sessions[0].id;

        for (const res of [await finish(id, b), await finish(randomUUID()), await finish("not-a-uuid")]) {
          expect(res.status).toBe(404);
          expect(res.body.error.code).toBe("not_found");
        }
        const [row] = await database.db.select().from(sessionBlock).where(eq(sessionBlock.id, id));
        expect(row!.completedAt).toBeNull();
        expect((await tonight(b)).body).toEqual({ today: TODAY, sessions: [], missed: [] });
      });

      it("takes only a real date", async () => {
        await analysedFile([{ title: "Neurons", minutes: 60 }]);
        const id = (await build()).body.plan.sessions[0].id;

        for (const body of [{}, { doneOn: "today" }, { doneOn: "2026-02-30" }, { doneOn: TODAY, extra: 1 }]) {
          const res = await a.post(`/api/sessions/${id}/complete`).send(body);
          expect(res.status, JSON.stringify(body)).toBe(400);
        }
      });
    });
  });
});
