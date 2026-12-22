import { randomUUID } from "node:crypto";

import { Queue, QueueEvents } from "bullmq";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { CODE_LIMITS } from "../src/auth/account-limits.js";
import { createDatabase } from "../src/db/index.js";
import {
  authCodeFailure,
  authCodeSend,
  material,
  rateLimit,
  session,
  topic,
  uploadGrant,
  user,
  verification,
} from "../src/db/schema/index.js";
import { purgeExpired } from "../src/jobs/purge-expired.js";
import { MAINTENANCE, redisConnection, SCHEDULES } from "../src/jobs/queues.js";
import { sweepMaterials } from "../src/jobs/sweep-materials.js";
import { startWorker } from "../src/jobs/worker.js";
import { createMaterialRepository } from "../src/repositories/material-repository.js";
import { incomingKey, materialKey } from "../src/services/material-rules.js";
import { FILES, testDatabaseUrl as url, testS3Endpoint, testStorage } from "./support.js";

/**
 * The worker's jobs. The purge runs against a real Postgres (skipped without
 * TEST_DATABASE_URL); the worker itself also needs a real Redis (skipped
 * without TEST_REDIS_URL), where each test uses its own key prefix and
 * deletes it afterwards.
 */
const redisUrl = process.env.TEST_REDIS_URL;

const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000);
const DAY = 24 * 60 * 60;

describe.skipIf(!url)("jobs", () => {
  let database: ReturnType<typeof createDatabase>;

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
  });

  describe("purge-expired", () => {
    /** One row just past each rule and one just inside it, so the boundary is what's tested. */
    async function seed() {
      const { sends, wrongCodes } = CODE_LIMITS;
      await database.db.insert(authCodeSend).values([
        { emailKey: "old", kind: "verification", windowStart: secondsAgo(sends.windowSeconds + 60), count: 5 },
        { emailKey: "live", kind: "verification", windowStart: secondsAgo(sends.windowSeconds - 60), count: 5 },
      ]);
      await database.db.insert(authCodeFailure).values([
        { emailKey: "old", kind: "reset", failures: 9, lastFailedAt: secondsAgo(wrongCodes.forgetAfterSeconds + 60) },
        { emailKey: "live", kind: "reset", failures: 9, lastFailedAt: secondsAgo(wrongCodes.forgetAfterSeconds - 60) },
      ]);
      await database.db.insert(verification).values([
        { id: "old", identifier: "x", value: "x", expiresAt: secondsAgo(DAY + 60) },
        { id: "late", identifier: "x", value: "x", expiresAt: secondsAgo(DAY - 60) },
      ]);
      await database.db.insert(user).values({ id: "mika", name: "Mika", email: "mika@uni.edu" });
      await database.db.insert(session).values([
        { id: "old", token: "old", userId: "mika", expiresAt: secondsAgo(60), updatedAt: new Date() },
        { id: "live", token: "live", userId: "mika", expiresAt: secondsAgo(-60), updatedAt: new Date() },
      ]);
      await database.db.insert(rateLimit).values([
        { id: "old", key: "old", count: 3, lastRequest: Date.now() - (DAY + 60) * 1000 },
        { id: "live", key: "live", count: 3, lastRequest: Date.now() - (DAY - 60) * 1000 },
      ]);
      await database.db.insert(uploadGrant).values([
        { userId: "mika", sizeBytes: 10, issuedAt: secondsAgo(DAY + 60), expiresAt: secondsAgo(DAY - 900) },
        { userId: "mika", sizeBytes: 20, issuedAt: secondsAgo(DAY - 60), expiresAt: secondsAgo(DAY - 1020) },
      ]);
    }

    const left = async () => ({
      codeSends: (await database.db.select().from(authCodeSend)).map((r) => r.emailKey),
      codeFailures: (await database.db.select().from(authCodeFailure)).map((r) => r.emailKey),
      codes: (await database.db.select().from(verification)).map((r) => r.id),
      sessions: (await database.db.select().from(session)).map((r) => r.id),
      rateLimits: (await database.db.select().from(rateLimit)).map((r) => r.id),
      uploadGrants: (await database.db.select().from(uploadGrant)).map((r) => r.sizeBytes),
    });

    it("deletes only rows that no longer mean anything, and says how many", async () => {
      await seed();

      const purged = await purgeExpired(database.db);

      expect(purged).toEqual({ codeSends: 1, codeFailures: 1, codes: 1, sessions: 1, rateLimits: 1, uploadGrants: 1 });
      expect(await left()).toEqual({
        codeSends: ["live"],
        codeFailures: ["live"],
        codes: ["late"],
        sessions: ["live"],
        rateLimits: ["live"],
        uploadGrants: [20],
      });
    });

    it("does nothing on a second run", async () => {
      await seed();
      await purgeExpired(database.db);

      expect(await purgeExpired(database.db)).toEqual({
        codeSends: 0,
        codeFailures: 0,
        codes: 0,
        sessions: 0,
        rateLimits: 0,
        uploadGrants: 0,
      });
    });
  });

  describe.skipIf(!redisUrl)("worker", () => {
    const connection = redisConnection(redisUrl!);
    let prefix: string;
    let running: Awaited<ReturnType<typeof startWorker>>;
    let events: QueueEvents;

    beforeEach(async () => {
      prefix = `padayun-test-${randomUUID()}`;
      running = await startWorker({ db: database.db, connection, prefix });
      events = new QueueEvents(MAINTENANCE, { connection, prefix });
      await events.waitUntilReady();
    });

    afterEach(async () => {
      await events.close();
      await running.close();
      const leftover = new Queue(MAINTENANCE, { connection, prefix });
      await leftover.obliterate({ force: true });
      await leftover.close();
    });

    it("registers the nightly purge, once, however many times it starts", async () => {
      const again = await startWorker({ db: database.db, connection, prefix });
      await again.close();

      const schedulers = await running.queue.getJobSchedulers();

      const byKey = (x: (string | undefined)[], y: (string | undefined)[]) => String(x[0]).localeCompare(String(y[0]));
      expect(schedulers.map((s) => [s.key, s.name, s.pattern, s.tz]).toSorted(byKey)).toEqual(
        SCHEDULES.map((s) => [s.id, s.name, s.repeat.pattern, s.repeat.tz]).toSorted(byKey),
      );
    });

    it("runs a queued purge and keeps its counts with the job", async () => {
      await database.db
        .insert(authCodeSend)
        .values({ emailKey: "old", kind: "reset", windowStart: secondsAgo(DAY), count: 1 });

      const job = await running.queue.add("purge-expired", {});
      const result = await job.waitUntilFinished(events, 10_000);

      expect(result).toMatchObject({ codeSends: 1 });
      expect(await database.db.select().from(authCodeSend)).toEqual([]);
    });

    it("fails a job it has no handler for, instead of dropping it", async () => {
      const job = await running.queue.add("no-such-job", {}, { attempts: 1 });

      await expect(job.waitUntilFinished(events, 10_000)).rejects.toThrow(
        'No handler for maintenance job "no-such-job"',
      );
    });
  });
  describe.skipIf(!testS3Endpoint)("sweep-materials", () => {
    let files: Awaited<ReturnType<typeof testStorage>>;
    let userId: string;
    let topicId: string;

    beforeAll(async () => {
      files = await testStorage();
    });

    afterAll(async () => {
      await files?.close(["users", "stray"]);
    });

    beforeEach(async () => {
      await files.storage.removeAll("users");
      await database.db.insert(user).values({ id: "sweep-user", name: "Sweep", email: "sweep@uni.edu" });
      userId = "sweep-user";
      const [row] = await database.db
        .insert(topic)
        .values({ userId, kind: "exam", name: "BIO 101", deadline: "2030-01-01" })
        .returning();
      topicId = row!.id;
    });

    const put = async (key: string) => {
      const signed = await files.storage.signUpload(key, { contentType: "application/pdf", contentLength: FILES.pdf.length });
      const { "Content-Length": _length, ...headers } = signed.headers;
      await fetch(signed.url, { method: "PUT", headers, body: FILES.pdf });
    };
    const keys = async () => {
      const found: string[] = [];
      for await (const object of files.storage.list("users")) found.push(object.key);
      return found.sort();
    };
    const sweep = () =>
      sweepMaterials({ materials: createMaterialRepository(database.db), storage: files.storage, graceMinutes: 0 });

    it("removes uploads never confirmed after a day, and their bytes", async () => {
      const [old] = await database.db
        .insert(material)
        .values({ topicId, sourceType: "pdf", fileName: "old.pdf", createdAt: secondsAgo(DAY + 60) })
        .returning();
      const [fresh] = await database.db
        .insert(material)
        .values({ topicId, sourceType: "pdf", fileName: "fresh.pdf" })
        .returning();
      await put(incomingKey(userId, topicId, old!.id));
      await put(materialKey(userId, topicId, old!.id));
      await put(materialKey(userId, topicId, fresh!.id));

      const result = await sweep();

      expect(result.abandonedUploads).toBe(1);
      expect((await database.db.select().from(material)).map((m) => m.id)).toEqual([fresh!.id]);
      expect(await keys()).toEqual([materialKey(userId, topicId, fresh!.id)]);
    });

    it("removes incoming copies past the grace period, even when their file has a row", async () => {
      const [row] = await database.db
        .insert(material)
        .values({ topicId, sourceType: "pdf", fileName: "kept.pdf" })
        .returning();
      const keptKey = materialKey(userId, topicId, row!.id);
      await database.db.update(material).set({ storageKey: keptKey });
      await put(keptKey);
      // Sent to the signed URL again after the file was checked.
      await put(incomingKey(userId, topicId, row!.id));

      const result = await sweep();

      expect(result).toMatchObject({ staleIncoming: 1, orphanFiles: 0 });
      expect(await keys()).toEqual([keptKey]);
    });

    it("removes files left without a row, and keeps every file that has one", async () => {
      const [row] = await database.db
        .insert(material)
        .values({ topicId, sourceType: "pdf", fileName: "kept.pdf" })
        .returning();
      const keptKey = materialKey(userId, topicId, row!.id);
      await database.db.update(material).set({ storageKey: keptKey });
      const orphan = materialKey(userId, randomUUID(), randomUUID());
      await put(keptKey);
      await put(orphan);
      await put("stray/not-a-material");

      const result = await sweep();

      expect(result).toMatchObject({ orphanFiles: 1, abandonedUploads: 0 });
      expect(await keys()).toEqual([keptKey]);
      expect(await files.storage.head("stray/not-a-material")).not.toBeNull();
    });

    it("leaves a file alone while it is younger than the grace period", async () => {
      await put(materialKey(userId, randomUUID(), randomUUID()));

      const result = await sweepMaterials({
        materials: createMaterialRepository(database.db),
        storage: files.storage,
      });

      expect(result.orphanFiles).toBe(0);
      expect(await keys()).toHaveLength(1);
    });
  });
});
