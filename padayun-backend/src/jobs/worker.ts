import { type ConnectionOptions, type Job, Worker } from "bullmq";

import type { Database } from "../db/index.js";
import { logger } from "../lib/logger.js";
import type { Storage } from "../lib/storage.js";
import { createMaterialRepository } from "../repositories/material-repository.js";
import { purgeExpired } from "./purge-expired.js";
import { createMaintenanceQueue, MAINTENANCE, type MaintenanceJobs, SCHEDULES } from "./queues.js";
import { sweepMaterials } from "./sweep-materials.js";

/** `storage` is required in production (src/worker.ts); tests that don't sweep leave it out. */
type Deps = { db: Database; connection: ConnectionOptions; prefix?: string; storage?: Storage };

/** What each maintenance job does. The return value is kept with the finished job. */
const maintenance: { [Name in keyof MaintenanceJobs]: (deps: Deps, data: MaintenanceJobs[Name]) => Promise<unknown> } =
  {
    "purge-expired": ({ db }) => purgeExpired(db),
    "sweep-materials": ({ db, storage }) => {
      if (!storage) throw new Error("sweep-materials needs file storage, and this worker has none");
      return sweepMaterials({ materials: createMaterialRepository(db), storage });
    },
  };

/**
 * Starts processing jobs and registers the recurring ones. Returns a `close`
 * that lets jobs in progress finish first, for a clean shutdown.
 */
export async function startWorker(deps: Deps) {
  const { connection, prefix } = deps;

  const queue = createMaintenanceQueue(connection, prefix);
  for (const schedule of SCHEDULES) {
    await queue.upsertJobScheduler(schedule.id, schedule.repeat, { name: schedule.name, data: {} });
  }

  const worker = new Worker(
    MAINTENANCE,
    async (job: Job) => {
      // A job added by an older or newer deploy may name one this code doesn't know.
      if (!Object.hasOwn(maintenance, job.name)) throw new Error(`No handler for maintenance job "${job.name}"`);
      const name = job.name as keyof MaintenanceJobs;
      return maintenance[name](deps, job.data as MaintenanceJobs[typeof name]);
    },
    // Housekeeping is cheap but touches whole tables: one at a time is plenty.
    { connection, ...(prefix && { prefix }), concurrency: 1 },
  );

  worker.on("completed", (job, result) => logger.info({ queue: MAINTENANCE, job: job.name, result }, "job done"));
  worker.on("failed", (job, err) =>
    logger.error({ err, queue: MAINTENANCE, job: job?.name, attempt: job?.attemptsMade }, "job failed"),
  );
  // Lost Redis connections and the like. Logged; BullMQ reconnects by itself.
  worker.on("error", (err) => logger.error({ err, queue: MAINTENANCE }, "worker error"));

  await worker.waitUntilReady();
  logger.info({ queues: [MAINTENANCE], schedules: SCHEDULES.map((s) => s.id) }, "worker ready");

  return {
    queue,
    worker,
    close: async () => {
      await worker.close();
      await queue.close();
    },
  };
}
