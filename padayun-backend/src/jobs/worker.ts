import { type ConnectionOptions, DelayedError, type Job, Worker } from "bullmq";

import type { Analyser } from "../analysis/analyser.js";
import { AnalysisFailure } from "../analysis/failure.js";

import type { Database } from "../db/index.js";
import { logger } from "../lib/logger.js";
import type { Storage } from "../lib/storage.js";
import { type AnalysisRepository, createAnalysisRepository } from "../repositories/analysis-repository.js";
import { createEntitlementRepository } from "../repositories/entitlement-repository.js";
import { createMaterialRepository } from "../repositories/material-repository.js";
import { analyseMaterial, BudgetPause } from "./analyse-material.js";
import { purgeExpired } from "./purge-expired.js";
import { ANALYSIS, type AnalysisJobs, createMaintenanceQueue, MAINTENANCE, type MaintenanceJobs, SCHEDULES } from "./queues.js";
import { sweepMaterials } from "./sweep-materials.js";

/**
 * `storage` and `analysis` are always given in production (src/worker.ts);
 * tests that don't sweep or analyse leave them out, and without `analysis`
 * the analysis queue isn't worked at all.
 */
type Deps = {
  db: Database;
  connection: ConnectionOptions;
  prefix?: string;
  storage?: Storage;
  analysis?: { analyser: Analyser | undefined; budgets: { perUserUsd: number; globalUsd: number } };
};

/**
 * When an analysis job is out of attempts without the handler saying how
 * (a worker that died mid-job, again and again), gives the file a fix
 * rather than leave it "mapping" for ever, holding a place in the
 * student's in-progress cap. Guarded by the consent and the status, so a
 * file the handler already failed, or one asked again since, is left alone.
 */
export async function giveUpOn(
  analysis: AnalysisRepository,
  job: Pick<Job<AnalysisJobs["analyse-material"]>, "data" | "attemptsMade" | "opts">,
) {
  if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
  await analysis.fail(job.data.materialId, new Date(job.data.requestedAt), new AnalysisFailure("no_result").fix);
}

/** How long a job waits when the day's spend is used up, before it looks again. */
export const BUDGET_PAUSE_MS = 60 * 60 * 1000;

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

  const analyser = deps.analysis && startAnalysisWorker(deps, deps.analysis);

  await worker.waitUntilReady();
  await analyser?.waitUntilReady();
  logger.info(
    { queues: analyser ? [MAINTENANCE, ANALYSIS] : [MAINTENANCE], schedules: SCHEDULES.map((s) => s.id) },
    "worker ready",
  );

  return {
    queue,
    worker,
    analysisWorker: analyser,
    close: async () => {
      await Promise.all([worker.close(), analyser?.close()]);
      await queue.close();
    },
  };
}

/**
 * Analysis: two files at a time per worker, since each one waits minutes
 * on Claude, not on this machine. Raise `concurrency` with the API's rate
 * limits, not with the server's size.
 */
function startAnalysisWorker(deps: Deps, settings: NonNullable<Deps["analysis"]>) {
  const { db, connection, prefix, storage } = deps;
  if (!storage) throw new Error("analysis needs file storage, and this worker has none");
  const entitlements = createEntitlementRepository(db);
  const analyseDeps = {
    analysis: createAnalysisRepository(db),
    storage,
    // Plus as the API last stored it from RevenueCat: the worker never asks RevenueCat itself.
    hasPlus: (userId: string) => entitlements.hasPlus(userId, new Date()),
    ...settings,
  };

  const worker = new Worker<AnalysisJobs["analyse-material"]>(
    ANALYSIS,
    async (job, token) => {
      if (job.name !== "analyse-material") throw new Error(`No handler for analysis job "${job.name}"`);
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      try {
        return await analyseMaterial(analyseDeps, job.data, { lastAttempt });
      } catch (err) {
        if (!(err instanceof BudgetPause)) throw err;
        // Not an attempt: the material stays queued and the job looks again in an hour.
        logger.warn({ queue: ANALYSIS, materialId: job.data.materialId }, "analysis: daily budget spent; job waits an hour");
        await job.moveToDelayed(Date.now() + BUDGET_PAUSE_MS, token);
        throw new DelayedError();
      }
    },
    { connection, ...(prefix && { prefix }), concurrency: 2 },
  );

  worker.on("completed", (job, result) => logger.info({ queue: ANALYSIS, materialId: job.data.materialId, result }, "job done"));
  worker.on("failed", (job, err) => {
    logger.warn({ err, queue: ANALYSIS, materialId: job?.data.materialId, attempt: job?.attemptsMade }, "analysis attempt failed");
    if (job) {
      giveUpOn(analyseDeps.analysis, job).catch((failErr: unknown) =>
        logger.error({ err: failErr, materialId: job.data.materialId }, "analysis: marking a file failed failed"),
      );
    }
  });
  worker.on("error", (err) => logger.error({ err, queue: ANALYSIS }, "worker error"));
  return worker;
}
