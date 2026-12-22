import { randomUUID } from "node:crypto";

import { Queue, QueueEvents } from "bullmq";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { CODE_LIMITS } from "../src/auth/account-limits.js";
import { createDatabase } from "../src/db/index.js";
import { authCodeFailure, authCodeSend, rateLimit, session, user, verification } from "../src/db/schema/index.js";
import { purgeExpired } from "../src/jobs/purge-expired.js";
import { MAINTENANCE, redisConnection, SCHEDULES } from "../src/jobs/queues.js";
import { startWorker } from "../src/jobs/worker.js";
import { testDatabaseUrl as url } from "./support.js";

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
    }

    const left = async () => ({
      codeSends: (await database.db.select().from(authCodeSend)).map((r) => r.emailKey),
      codeFailures: (await database.db.select().from(authCodeFailure)).map((r) => r.emailKey),
      codes: (await database.db.select().from(verification)).map((r) => r.id),
      sessions: (await database.db.select().from(session)).map((r) => r.id),
      rateLimits: (await database.db.select().from(rateLimit)).map((r) => r.id),
    });

    it("deletes only rows that no longer mean anything, and says how many", async () => {
      await seed();

      const purged = await purgeExpired(database.db);

      expect(purged).toEqual({ codeSends: 1, codeFailures: 1, codes: 1, sessions: 1, rateLimits: 1 });
      expect(await left()).toEqual({
        codeSends: ["live"],
        codeFailures: ["live"],
        codes: ["late"],
        sessions: ["live"],
        rateLimits: ["live"],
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

      expect(schedulers.map((s) => [s.key, s.name, s.pattern, s.tz])).toEqual(
        SCHEDULES.map((s) => [s.id, s.name, s.repeat.pattern, s.repeat.tz]),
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
});
