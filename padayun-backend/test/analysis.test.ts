import type { Database } from "../src/db/index.js";
import { randomUUID } from "node:crypto";

import { Queue, QueueEvents } from "bullmq";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Analyser, ConceptDraft, SectionDraft } from "../src/analysis/analyser.js";
import { AnalysisFailure } from "../src/analysis/failure.js";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { analysisRun, concept, entitlement, material, section, topic, user } from "../src/db/schema/index.js";
import { analyseMaterial, type AnalyseDeps, BudgetPause } from "../src/jobs/analyse-material.js";
import { ANALYSIS, type AnalysisJobs, type AnalysisQueue, createAnalysisQueue, MAINTENANCE, redisConnection } from "../src/jobs/queues.js";
import { giveUpOn, startWorker } from "../src/jobs/worker.js";
import { addDays, utcDate } from "../src/lib/calendar-date.js";
import { createAnalysisRepository } from "../src/repositories/analysis-repository.js";
import { MAX_IN_PROGRESS } from "../src/services/analysis-service.js";
import { materialKey } from "../src/services/material-rules.js";
import {
  captureMailer,
  givePlus,
  pdfWithPages,
  putObject,
  signedIn,
  testAuth,
  testDatabaseUrl as url,
  testS3Endpoint,
  testStorage,
  WEB_ORIGIN,
} from "./support.js";

/**
 * Analysis, end to end on our side: the consent route against a real
 * Postgres, the job reading real stored files, and (with TEST_REDIS_URL)
 * the worker taking jobs off a real queue. Claude is a fake throughout:
 * these tests never call the API. Skipped without TEST_DATABASE_URL and
 * TEST_S3_ENDPOINT.
 */

type Client = Awaited<ReturnType<typeof signedIn>>;
type JobData = AnalysisJobs["analyse-material"];

const redisUrl = process.env.TEST_REDIS_URL;
const PDF = "application/pdf";
const USER_BUDGET_USD = 1;
const GLOBAL_BUDGET_USD = 5;
const USAGE = { model: "claude-opus-5-5", inputTokens: 10_000, outputTokens: 2_000, cacheReadTokens: 0, cacheWriteTokens: 9_000 };

const SECTIONS: SectionDraft[] = [
  { title: "Cell membranes", estimatedMinutes: 30, pageStart: 1, pageEnd: 2, examWeight: 40 },
  { title: "Transport", estimatedMinutes: 25, pageStart: 3, pageEnd: 3, examWeight: null },
];
const CONCEPTS: ConceptDraft[][] = [
  [
    { name: "Lipid bilayer", lede: "Two layers of fat keep the cell in.", focusPoints: ["a", "b", "c"], pageStart: 1, pageEnd: 1 },
    { name: "Membrane proteins", lede: "Doors and signals.", focusPoints: ["a", "b", "c"], pageStart: 2, pageEnd: 2 },
  ],
  [{ name: "Osmosis", lede: "Water follows solute.", focusPoints: ["a", "b", "c"], pageStart: 3, pageEnd: 3 }],
];

/** A stand-in for Claude that answers with SECTIONS and CONCEPTS, unless a test says otherwise. */
function fakeAnalyser() {
  return {
    sections: vi.fn<Analyser["sections"]>(async () => ({ outcome: "mapped", sections: SECTIONS, usage: USAGE })),
    concepts: vi.fn<Analyser["concepts"]>(async () => ({ concepts: CONCEPTS, usage: USAGE })),
  };
}

/** A queue that only remembers what was added, or fails to add when told to. */
function fakeQueue() {
  const added: { name: string; data: JobData; jobId: string | undefined }[] = [];
  let failing = false;
  const queue = {
    async add(name: string, data: JobData, opts?: { jobId?: string }) {
      if (failing) throw new Error("Connection is closed.");
      added.push({ name, data, jobId: opts?.jobId });
      return { id: opts?.jobId };
    },
  };
  return {
    queue: queue as unknown as AnalysisQueue,
    added,
    fail: (yes: boolean) => {
      failing = yes;
    },
  };
}

describe.skipIf(!url || !testS3Endpoint)("analysis", () => {
  let database: ReturnType<typeof createDatabase>;
  let files: Awaited<ReturnType<typeof testStorage>>;
  let app: ReturnType<typeof createApp>;
  let queue: ReturnType<typeof fakeQueue>;
  let mail: ReturnType<typeof captureMailer>;
  /** The time the API stamps on a consent: tests move it to ask again. */
  let clock: Date;
  /** Two students. B is the one trying to reach A's files. */
  let a: Client;
  let b: Client;
  let aId: string;
  let topicId: string;

  beforeAll(async () => {
    database = createDatabase(url!);
    await database.db.execute(sql`truncate "user", verification, rate_limit, auth_code_send, auth_code_failure cascade`);
    files = await testStorage();
    mail = captureMailer();
    queue = fakeQueue();
    app = createApp({
      config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
      checks: { database: database.ping },
      auth: testAuth(database.db, mail.mailer, { storage: files.storage }),
      db: database.db,
      storage: files.storage,
      analysisQueue: queue.queue,
      analysisBudgetUsd: USER_BUDGET_USD,
      now: () => clock,
    });
    a = await signedIn(app, mail, "mika@uni.edu", "Mika Larsen");
    b = await signedIn(app, mail, "jo@uni.edu", "Jo Reyes");
    // More than Free's one topic: the limits themselves are billing.test.ts's.
    for (const email of ["mika@uni.edu", "jo@uni.edu"]) await givePlus(database.db, email);
    const [row] = await database.db.select({ id: user.id }).from(user).where(eq(user.email, "mika@uni.edu"));
    aId = row!.id;
  });

  afterAll(async () => {
    await files?.close();
    await database?.close();
  });

  beforeEach(async () => {
    clock = new Date();
    queue.added.length = 0;
    queue.fail(false);
    await database.db.delete(topic);
    await database.db.delete(analysisRun);
    await files.storage.removeAll("users");
    topicId = await newTopic(a);
  });

  async function newTopic(client: Client) {
    const res = await client
      .post("/api/topics")
      .send({ kind: "exam", name: "BIO 101 midterm", deadline: addDays(utcDate(new Date()), 30) });
    expect(res.status).toBe(201);
    return res.body.topic.id as string;
  }

  /** A material the way a finished upload leaves it: a row with a checked copy in storage. */
  async function uploadedFile({
    onTopic = topicId,
    owner = aId,
    bytes = pdfWithPages(3),
    mimeType = PDF,
    store = true,
    ...overrides
  }: Partial<typeof material.$inferInsert> & { onTopic?: string; owner?: string; bytes?: Uint8Array<ArrayBuffer>; store?: boolean } = {}) {
    const id = randomUUID();
    const key = materialKey(owner, onTopic, id);
    if (store) await putObject(files.storage, key, bytes, mimeType ?? PDF);
    const [row] = await database.db
      .insert(material)
      .values({ id, topicId: onTopic, sourceType: "pdf", fileName: "Handout 3.pdf", mimeType, sizeBytes: bytes.length, storageKey: key, ...overrides })
      .returning();
    return row!;
  }

  const ask = (ids: string[], client: Client = a, onTopic = topicId) =>
    client.post(`/api/topics/${onTopic}/analysis`).send({ materialIds: ids });

  const rowOf = async (id: string) => (await database.db.select().from(material).where(eq(material.id, id)))[0];

  const spend = (usd: number, userId: string | null = aId) =>
    database.db.insert(analysisRun).values({
      userId,
      pass: "sections",
      model: "claude-opus-5-5",
      inputTokens: 1,
      outputTokens: 1,
      costMicros: Math.round(usd * 1_000_000),
    });

  describe("asking for analysis", () => {
    it("needs a signed-in student", async () => {
      const res = await request(app).post(`/api/topics/${topicId}/analysis`).send({ materialIds: [randomUUID()] });

      expect(res.status).toBe(401);
    });

    it("records consent for the named, uploaded files and adds one job each", async () => {
      const one = await uploadedFile();
      const two = await uploadedFile();

      const res = await ask([one.id, two.id, one.id]);

      expect(res.status).toBe(202);
      expect(res.body.materials.map((m: { id: string }) => m.id).sort()).toEqual([one.id, two.id].sort());
      expect(res.body.materials[0]).toMatchObject({ status: "queued", analysisRequestedAt: clock.toISOString() });
      expect(res.body.materials[0]).not.toHaveProperty("storageKey");
      expect(queue.added.map((j) => j.jobId).sort()).toEqual([`${one.id}.${clock.getTime()}`, `${two.id}.${clock.getTime()}`].sort());
      expect(queue.added[0]).toMatchObject({ name: "analyse-material", data: { requestedAt: clock.toISOString() } });
      const topicNow = (await a.get(`/api/topics/${topicId}`)).body.topic;
      expect(topicNow).toMatchObject({ materialCount: 2, analysedCount: 0, analysingCount: 2 });
    });

    it("leaves alone a file that isn't uploaded yet, is already in progress or ready, or isn't on this topic", async () => {
      const notUploaded = await uploadedFile({ storageKey: null, store: false });
      const inProgress = await uploadedFile({ status: "mapping", analysisRequestedAt: new Date() });
      const ready = await uploadedFile({ status: "ready", analysisRequestedAt: new Date() });
      const elsewhere = await uploadedFile({ onTopic: await newTopic(a) });

      const res = await ask([notUploaded.id, inProgress.id, ready.id, elsewhere.id, "not-a-uuid"]);

      expect(res.status).toBe(202);
      expect(res.body.materials).toEqual([]);
      expect(queue.added).toEqual([]);
      expect((await rowOf(notUploaded.id))?.status).toBeNull();
      expect((await rowOf(elsewhere.id))?.status).toBeNull();
    });

    it("never reaches another student's files, by topic or by file id", async () => {
      const mine = await uploadedFile();

      expect((await ask([mine.id], b)).status).toBe(404);
      const theirTopic = await newTopic(b);
      const res = await ask([mine.id], b, theirTopic);

      expect(res.status).toBe(202);
      expect(res.body.materials).toEqual([]);
      expect((await rowOf(mine.id))?.analysisRequestedAt).toBeNull();
    });

    it("lets a failed file be asked again, clearing its fix, with a job of its own", async () => {
      const failed = await uploadedFile({ status: "failed", analysisRequestedAt: new Date(Date.now() - 60_000), failMessage: "Tap Try again." });

      const res = await ask([failed.id]);

      expect(res.body.materials[0]).toMatchObject({ status: "queued", failMessage: null });
      expect(queue.added[0]?.jobId).toBe(`${failed.id}.${clock.getTime()}`);
    });

    it("refuses with analysis_budget once the student's spend for the day reaches the cap", async () => {
      const file = await uploadedFile();
      await spend(USER_BUDGET_USD / 2);
      expect((await ask([file.id])).status).toBe(202);

      const other = await uploadedFile();
      await spend(USER_BUDGET_USD / 2);
      const res = await ask([other.id]);

      expect(res.status).toBe(429);
      expect(res.body.error).toMatchObject({ code: "analysis_budget", message: expect.stringMatching(/tomorrow/) });
      expect((await rowOf(other.id))?.status).toBeNull();
    });

    it("doesn't count yesterday's spend, or another student's", async () => {
      const file = await uploadedFile();
      await database.db.insert(analysisRun).values({
        userId: aId,
        pass: "concepts",
        model: "claude-opus-5-5",
        inputTokens: 1,
        outputTokens: 1,
        costMicros: 50_000_000,
        createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      });
      await spend(50, null);

      expect((await ask([file.id])).status).toBe(202);
    });

    it(`holds a student to ${MAX_IN_PROGRESS} files in progress at once`, async () => {
      for (let i = 0; i < MAX_IN_PROGRESS - 1; i++) await uploadedFile({ status: "queued", analysisRequestedAt: new Date(), store: false });
      const one = await uploadedFile();
      const two = await uploadedFile();

      const tooMany = await ask([one.id, two.id]);
      expect(tooMany.status).toBe(429);
      expect(tooMany.body.error).toMatchObject({ code: "analysis_busy", message: expect.stringMatching(/1 more file /) });

      expect((await ask([one.id])).status).toBe(202);
      const full = await ask([two.id]);
      expect(full.body.error.message).toMatch(/already have 10 files/);
    });

    it("makes a second request wait for the first, so two at once can't both take the last place", async () => {
      for (let i = 0; i < MAX_IN_PROGRESS - 1; i++) await uploadedFile({ status: "queued", analysisRequestedAt: new Date(), store: false });
      const one = await uploadedFile();
      const two = await uploadedFile();
      const [mika] = await database.db.select({ id: user.id }).from(user).where(eq(user.email, "mika@uni.edu"));
      const limit = { maxInProgress: MAX_IN_PROGRESS };

      // The first request has counted and queued its file but not committed yet when the second arrives.
      let firstIn!: () => void;
      let commit!: () => void;
      const counted = new Promise<void>((r) => (firstIn = r));
      const holding = new Promise<void>((r) => (commit = r));
      const first = database.db.transaction(async (tx) => {
        const result = await createAnalysisRepository(tx as unknown as Database).request(mika!.id, topicId, [one.id], new Date(), limit);
        firstIn();
        await holding;
        return result;
      });
      await counted;
      const second = createAnalysisRepository(database.db).request(mika!.id, topicId, [two.id], new Date(), limit);
      await new Promise((r) => setTimeout(r, 150));
      commit();

      expect(await first).toMatchObject({ queued: [expect.objectContaining({ id: one.id })] });
      expect(await second).toEqual({ room: 0 });
      expect((await rowOf(two.id))?.status).toBeNull();
    });

    it("says so, and marks the file failed with a fix, when the queue can't take the job", async () => {
      const file = await uploadedFile();
      queue.fail(true);

      const res = await ask([file.id]);

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("analysis_unavailable");
      expect(await rowOf(file.id)).toMatchObject({ status: "failed", failMessage: expect.stringMatching(/Try again/) });
    });

    it("queues nothing for a student asking on someone else's topic, even past the service's check", async () => {
      const mine = await uploadedFile();
      const [jo] = await database.db.select({ id: user.id }).from(user).where(eq(user.email, "jo@uni.edu"));

      const result = await createAnalysisRepository(database.db).request(jo!.id, topicId, [mine.id], new Date(), {
        maxInProgress: MAX_IN_PROGRESS,
      });

      expect(result).toEqual({ queued: [] });
      expect((await rowOf(mine.id))?.status).toBeNull();
    });

    it("needs at least one file", async () => {
      const res = await ask([]);

      expect(res.status).toBe(400);
      expect(res.body.error.message).toBe("Pick the files to analyse.");
    });
  });

  describe("the job", () => {
    let deps: AnalyseDeps;
    let analyser: ReturnType<typeof fakeAnalyser>;

    beforeEach(() => {
      analyser = fakeAnalyser();
      deps = {
        analysis: createAnalysisRepository(database.db),
        storage: files.storage,
        analyser,
        budgets: { perUserUsd: USER_BUDGET_USD, globalUsd: GLOBAL_BUDGET_USD },
        // Plus, so the free page allowance stays out of these; billing.test.ts covers it.
        hasPlus: async () => true,
      };
    });

    /** Asks for analysis through the API, then returns the job it queued. */
    async function requested(file: { id: string }) {
      const res = await ask([file.id]);
      expect(res.status).toBe(202);
      return queue.added.at(-1)!.data;
    }

    const run = (data: JobData, lastAttempt = false) => analyseMaterial(deps, data, { lastAttempt });

    it("maps a file into sections and concepts, marks it ready with its page count, and records both calls", async () => {
      const file = await uploadedFile({ bytes: pdfWithPages(3) });

      expect(await run(await requested(file))).toBe("ready");

      expect(await rowOf(file.id)).toMatchObject({ status: "ready", pageCount: 3, failMessage: null });
      const prepared = analyser.sections.mock.calls[0]![0];
      expect(prepared).toMatchObject({ pageCount: 3, unit: "page", content: { type: "document" } });
      expect(analyser.concepts.mock.calls[0]![1]).toEqual(SECTIONS);

      const runs = await database.db.select().from(analysisRun);
      expect(runs.map((r) => r.pass).sort()).toEqual(["concepts", "sections"]);
      // 10k input × $4 + 2k output × $20 + 9k cache writes × $5, per million tokens.
      expect(runs[0]).toMatchObject({ userId: aId, materialId: file.id, model: "claude-opus-5-5", costMicros: 125_000 });
    });

    it("shows what it found on the topic, and lets a section be dropped and restored", async () => {
      const file = await uploadedFile();
      await run(await requested(file));

      const res = await a.get(`/api/topics/${topicId}/analysis`);
      expect(res.status).toBe(200);
      expect(res.body.summary).toEqual({ analysed: 1, pages: 3, inProgress: 0, failed: 0 });
      expect(res.body.sections).toEqual([
        expect.objectContaining({ title: "Cell membranes", fileName: "Handout 3.pdf", conceptCount: 2, examWeight: 40, dropped: false }),
        expect.objectContaining({ title: "Transport", conceptCount: 1, pageStart: 3, pageEnd: 3 }),
      ]);
      const cards = await database.db.select().from(concept).orderBy(concept.name);
      expect(cards.map((c) => c.name)).toEqual(["Lipid bilayer", "Membrane proteins", "Osmosis"]);

      const [t] = (await a.get("/api/topics")).body.topics;
      expect(t).toMatchObject({ materialCount: 1, analysedCount: 1, analysingCount: 0 });

      const id = res.body.sections[0].id as string;
      const dropped = await a.patch(`/api/sections/${id}`).send({ dropped: true });
      expect(dropped.body.section).toMatchObject({ id, dropped: true });
      expect((await a.patch(`/api/sections/${id}`).send({ dropped: false })).body.section.dropped).toBe(false);
    });

    it("never shows or changes another student's sections", async () => {
      const file = await uploadedFile();
      await run(await requested(file));
      const [first] = await database.db.select().from(section);

      expect((await b.get(`/api/topics/${topicId}/analysis`)).status).toBe(404);
      expect((await b.patch(`/api/sections/${first!.id}`).send({ dropped: true })).status).toBe(404);
      expect((await a.patch(`/api/sections/not-an-id`).send({ dropped: true })).status).toBe(404);
      expect((await a.patch(`/api/sections/${first!.id}`).send({ dropped: "yes" })).status).toBe(400);
      expect((await database.db.select().from(section).where(eq(section.id, first!.id)))[0]?.dropped).toBe(false);
    });

    it("replaces what an earlier analysis of the same file found", async () => {
      const file = await uploadedFile();
      await run(await requested(file));
      await database.db.update(material).set({ status: "failed", failMessage: "Tap Try again." }).where(eq(material.id, file.id));
      analyser.sections.mockResolvedValueOnce({ outcome: "mapped", sections: [SECTIONS[1]!], usage: USAGE });
      analyser.concepts.mockResolvedValueOnce({ concepts: [CONCEPTS[1]!], usage: USAGE });
      clock = new Date(clock.getTime() + 60_000);

      expect(await run(await requested(file))).toBe("ready");

      expect((await database.db.select().from(section)).map((s) => s.title)).toEqual(["Transport"]);
      expect((await database.db.select().from(concept)).map((c) => c.name)).toEqual(["Osmosis"]);
    });

    it("changes nothing for a job from an earlier request, without calling Claude", async () => {
      const file = await uploadedFile();
      const old = await requested(file);
      await database.db.update(material).set({ status: "failed", failMessage: "Tap Try again." }).where(eq(material.id, file.id));
      clock = new Date(clock.getTime() + 60_000);
      await requested(file);

      expect(await run(old)).toBe("skipped");
      expect(analyser.sections).not.toHaveBeenCalled();
      expect((await rowOf(file.id))?.status).toBe("queued");
    });

    it("doesn't overwrite a newer analysis of the same file that started while Claude read it", async () => {
      const file = await uploadedFile();
      const data = await requested(file);
      const newer = new Date(clock.getTime() + 60_000);
      analyser.concepts.mockImplementationOnce(async () => {
        // The student asked again meanwhile, and that job has got as far as mapping.
        await database.db.update(material).set({ analysisRequestedAt: newer, status: "mapping" }).where(eq(material.id, file.id));
        return { concepts: CONCEPTS, usage: USAGE };
      });

      expect(await run(data)).toBe("skipped");
      expect(await database.db.select().from(section)).toEqual([]);
      const analysis = createAnalysisRepository(database.db);
      await analysis.fail(file.id, new Date(data.requestedAt), "stale fix");
      expect(await rowOf(file.id)).toMatchObject({ status: "mapping", failMessage: null });
      expect(await analysis.advance(file.id, new Date(data.requestedAt), "reading")).toBe(false);
    });

    it("saves nothing when the file is deleted while Claude reads it", async () => {
      const file = await uploadedFile();
      const data = await requested(file);
      analyser.sections.mockImplementationOnce(async () => {
        await database.db.delete(material).where(eq(material.id, file.id));
        return { outcome: "mapped", sections: SECTIONS, usage: USAGE };
      });

      expect(await run(data)).toBe("skipped");
      expect(await database.db.select().from(section)).toEqual([]);
      // The second, billed pass never runs; what the first spent still counts.
      expect(analyser.concepts).not.toHaveBeenCalled();
      expect(await database.db.select().from(analysisRun)).toHaveLength(1);
    });

    it("still counts the spend when the student deletes their account while Claude reads the file", async () => {
      const gone = await signedIn(app, mail, "gone@uni.edu", "Sam Cruz");
      const [goneUser] = await database.db.select({ id: user.id }).from(user).where(eq(user.email, "gone@uni.edu"));
      const theirTopic = await newTopic(gone);
      const file = await uploadedFile({ onTopic: theirTopic, owner: goneUser!.id });
      const res = await ask([file.id], gone, theirTopic);
      expect(res.status).toBe(202);
      analyser.sections.mockImplementationOnce(async () => {
        await database.db.delete(user).where(eq(user.id, goneUser!.id));
        return { outcome: "mapped", sections: SECTIONS, usage: USAGE };
      });

      expect(await run(queue.added.at(-1)!.data)).toBe("skipped");
      const runs = await database.db.select().from(analysisRun);
      expect(runs).toEqual([expect.objectContaining({ userId: null, materialId: file.id, costMicros: 125_000 })]);
      expect(await createAnalysisRepository(database.db).spentToday()).toBe(125_000);
    });

    it("fails with a fix that says analysis isn't set up, when the server has no key", async () => {
      const file = await uploadedFile();
      deps.analyser = undefined;

      expect(await run(await requested(file))).toBe("failed");
      expect((await rowOf(file.id))?.failMessage).toMatch(/isn’t set up/);
    });

    it("stops a student at their daily cap, before calling Claude", async () => {
      const file = await uploadedFile();
      const data = await requested(file);
      await spend(USER_BUDGET_USD);

      expect(await run(data)).toBe("failed");
      expect(analyser.sections).not.toHaveBeenCalled();
      expect((await rowOf(file.id))?.failMessage).toMatch(/today’s analysis allowance/);
    });

    it("waits, without failing, when everyone's spend for the day reaches the cap", async () => {
      const file = await uploadedFile();
      const data = await requested(file);
      await spend(GLOBAL_BUDGET_USD, null);

      await expect(run(data)).rejects.toBeInstanceOf(BudgetPause);
      expect(analyser.sections).not.toHaveBeenCalled();
      expect((await rowOf(file.id))?.status).toBe("queued");
    });

    it("leaves a problem worth retrying to the queue, then gives the fix on the last attempt", async () => {
      const file = await uploadedFile();
      const data = await requested(file);
      analyser.sections.mockRejectedValue(new AnalysisFailure("no_result", { usage: USAGE }));

      await expect(run(data)).rejects.toMatchObject({ kind: "no_result" });
      expect((await rowOf(file.id))?.status).toBe("mapping");

      expect(await run(data, true)).toBe("failed");
      expect((await rowOf(file.id))?.failMessage).toMatch(/couldn’t finish mapping/);
      // Both attempts were billed, so both count.
      expect(await database.db.select().from(analysisRun)).toHaveLength(2);
    });

    it("fails at once on a problem retrying can't fix, like a refusal", async () => {
      const file = await uploadedFile();
      analyser.sections.mockRejectedValue(new AnalysisFailure("refused", { usage: USAGE }));

      expect(await run(await requested(file))).toBe("failed");
      expect((await rowOf(file.id))?.failMessage).toMatch(/upload just the pages you need/);
      expect(await database.db.select().from(analysisRun)).toHaveLength(1);
    });

    it("passes on Claude's finding that the file can't be read, as the design's fix", async () => {
      const file = await uploadedFile();
      analyser.sections.mockResolvedValue({ outcome: "unreadable", sections: [], usage: USAGE });

      expect(await run(await requested(file))).toBe("failed");
      expect((await rowOf(file.id))?.failMessage).toBe("We couldn’t read any notes in this. Retake it in better light, or type the notes in.");
      expect(analyser.concepts).not.toHaveBeenCalled();
    });

    it("says to save a fresh copy of a PDF it can't open, before calling Claude", async () => {
      const file = await uploadedFile({ bytes: new TextEncoder().encode("%PDF-1.7\nbroken") });

      expect(await run(await requested(file))).toBe("failed");
      expect((await rowOf(file.id))?.failMessage).toMatch(/save a fresh copy/);
      expect(analyser.sections).not.toHaveBeenCalled();
    });

    it("says to upload again when the stored file is gone", async () => {
      const file = await uploadedFile({ store: false });

      expect(await run(await requested(file))).toBe("failed");
      expect((await rowOf(file.id))?.failMessage).toMatch(/upload it again/);
    });

    it("gives a file a fix when its job runs out of attempts the handler never finished", async () => {
      const file = await uploadedFile();
      const data = await requested(file);
      await database.db.update(material).set({ status: "mapping" }).where(eq(material.id, file.id));
      const analysis = createAnalysisRepository(database.db);

      await giveUpOn(analysis, { data, attemptsMade: 2, opts: { attempts: 3 } });
      expect((await rowOf(file.id))?.status).toBe("mapping");
      await giveUpOn(analysis, { data: { ...data, requestedAt: new Date(0).toISOString() }, attemptsMade: 3, opts: { attempts: 3 } });
      expect((await rowOf(file.id))?.status).toBe("mapping");

      await giveUpOn(analysis, { data, attemptsMade: 3, opts: { attempts: 3 } });
      expect(await rowOf(file.id)).toMatchObject({ status: "failed", failMessage: expect.stringMatching(/Tap Try again/) });
    });

    it("gives up with a fix after the last attempt at an unexpected error", async () => {
      const file = await uploadedFile();
      const data = await requested(file);
      analyser.sections.mockRejectedValue(new TypeError("bug"));

      await expect(run(data)).rejects.toThrow(TypeError);
      expect(await run(data, true)).toBe("failed");
      expect((await rowOf(file.id))?.failMessage).toMatch(/Tap Try again/);
    });

    describe("on Free: 20 pages of material", () => {
      beforeEach(async () => {
        deps.hasPlus = async () => false;
        await database.db.delete(entitlement).where(eq(entitlement.userId, aId));
      });
      afterEach(() => givePlus(database.db, "mika@uni.edu"));

      /** A file of `pages` pages, analysed to the end. */
      async function analysed(pages: number) {
        const file = await uploadedFile({ bytes: pdfWithPages(pages) });
        expect(await run(await requested(file))).toBe("ready");
        return file;
      }

      it("reads files up to 20 pages, then refuses the next before Claude is paid to read it", async () => {
        await analysed(12);
        // Both asked for while there was still room: pages are only known once the worker reads a file.
        const second = await uploadedFile({ bytes: pdfWithPages(8) });
        const third = await uploadedFile({ bytes: pdfWithPages(1) });
        expect((await ask([second.id, third.id])).status).toBe(202);
        const [forSecond, forThird] = queue.added.slice(-2).map((job) => job.data);
        expect(await run(forSecond!)).toBe("ready");
        analyser.sections.mockClear();

        expect(await run(forThird!)).toBe("failed");

        expect(analyser.sections).not.toHaveBeenCalled();
        expect(await rowOf(third.id)).toMatchObject({
          status: "failed",
          failCode: "free_pages",
          pageCount: null,
          failMessage:
            "Free covers 20 pages of material, and your files already use them. Remove a file you’ve finished with, or go Plus for unlimited pages.",
        });
      });

      it("says how much room is left when a file is bigger than that", async () => {
        await analysed(15);
        const big = await uploadedFile({ bytes: pdfWithPages(9) });

        expect(await run(await requested(big))).toBe("failed");
        expect((await rowOf(big.id))?.failMessage).toBe(
          "This file has 9 pages, and Free has room for 5 more (it covers 20). Upload just the pages you need, remove a file, or go Plus for unlimited pages.",
        );
      });

      it("lets only one of two files analysed at once take the last of the room", async () => {
        await analysed(10);
        const one = await uploadedFile({ bytes: pdfWithPages(8) });
        const two = await uploadedFile({ bytes: pdfWithPages(8) });
        const res = await ask([one.id, two.id]);
        expect(res.status).toBe(202);
        const jobs = queue.added.slice(-2).map((job) => job.data);

        const outcomes = await Promise.all(jobs.map((job) => run(job)));

        expect(outcomes.sort()).toEqual(["failed", "ready"]);
        const rows = await Promise.all([rowOf(one.id), rowOf(two.id)]);
        expect(rows.map((r) => r?.failCode).sort()).toEqual(["free_pages", null]);
      });

      it("gives a file's pages back when it is deleted, or when its analysis fails", async () => {
        const first = await analysed(20);
        await database.db.delete(material).where(eq(material.id, first.id));
        const refused = await uploadedFile({ bytes: pdfWithPages(20) });
        analyser.sections.mockResolvedValueOnce({ outcome: "unreadable", sections: [], usage: USAGE });
        expect(await run(await requested(refused))).toBe("failed");
        expect((await rowOf(refused.id))?.failCode).toBe("unreadable");

        await analysed(20);
      });

      it("refuses at once to start analysis when the 20 pages are already used", async () => {
        await analysed(20);
        const next = await uploadedFile();
        const queued = queue.added.length;

        const res = await ask([next.id]);

        expect(res.status).toBe(402);
        expect(res.body.error).toMatchObject({ code: "quota_exceeded", details: { limit: 20, used: 20 } });
        expect(res.body.error.message).toMatch(/go Plus for unlimited pages/);
        expect(queue.added).toHaveLength(queued);
        expect((await rowOf(next.id))?.status).toBeNull();
      });

      it("has no page limit on Plus", async () => {
        deps.hasPlus = async () => true;
        await givePlus(database.db, "mika@uni.edu");
        await analysed(20);

        await analysed(30);
      });
    });
  });

  describe.skipIf(!redisUrl)("the worker", () => {
    const connection = redisConnection(redisUrl!);
    let prefix: string;
    let analysisQueue: Queue<JobData>;
    let events: QueueEvents;
    let running: Awaited<ReturnType<typeof startWorker>> | undefined;

    beforeEach(async () => {
      prefix = `padayun-test-${randomUUID()}`;
      analysisQueue = createAnalysisQueue(connection, prefix);
      events = new QueueEvents(ANALYSIS, { connection, prefix });
      await events.waitUntilReady();
    });

    afterEach(async () => {
      await running?.close();
      running = undefined;
      await events.close();
      await analysisQueue.obliterate({ force: true });
      await analysisQueue.close();
      const maintenance = new Queue(MAINTENANCE, { connection, prefix });
      await maintenance.obliterate({ force: true });
      await maintenance.close();
    });

    const start = (analyser: Analyser) =>
      startWorker({
        db: database.db,
        connection,
        prefix,
        storage: files.storage,
        analysis: { analyser, budgets: { perUserUsd: USER_BUDGET_USD, globalUsd: GLOBAL_BUDGET_USD } },
      });

    it("takes an analysis job off the queue and finishes it", async () => {
      const file = await uploadedFile();
      await ask([file.id]);
      running = await start(fakeAnalyser());

      const job = await analysisQueue.add("analyse-material", queue.added[0]!.data, { jobId: queue.added[0]!.jobId! });

      expect(await job.waitUntilFinished(events, 20_000)).toBe("ready");
      expect((await rowOf(file.id))?.status).toBe("ready");
    });

    it("puts a job back for an hour, as not an attempt, when the day's budget is spent", async () => {
      const file = await uploadedFile();
      await ask([file.id]);
      await spend(GLOBAL_BUDGET_USD, null);
      running = await start(fakeAnalyser());

      const job = await analysisQueue.add("analyse-material", queue.added[0]!.data, { jobId: queue.added[0]!.jobId! });
      await vi.waitFor(async () => expect(await job.getState()).toBe("delayed"), { timeout: 10_000, interval: 100 });

      const delayed = await analysisQueue.getJob(job.id!);
      expect(delayed!.attemptsMade).toBe(0);
      expect(delayed!.delay).toBeGreaterThan(59 * 60 * 1000);
      expect((await rowOf(file.id))?.status).toBe("queued");
    });
  });
});
