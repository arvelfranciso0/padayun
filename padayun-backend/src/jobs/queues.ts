import { type ConnectionOptions, Queue } from "bullmq";

/**
 * The job queue (BullMQ on Redis, CLAUDE.md §4). The API adds jobs; the worker
 * (src/worker.ts) runs them in its own process, so slow work never holds up a
 * request and a crash in a job never takes the API down.
 *
 * One queue per kind of work, so a backlog in one (say, analysing a stack of
 * handouts) can't delay another (the nightly purge).
 */

/** Housekeeping on a schedule. */
export const MAINTENANCE = "maintenance";

/** Analysing uploaded materials with Claude (CLAUDE.md §5): one job per file. */
export const ANALYSIS = "analysis";

/** The jobs each queue runs, by name, with the data each one takes. */
export type AnalysisJobs = {
  /** `requestedAt` (ISO) names the consent the job is for: a stale job changes nothing. */
  "analyse-material": { materialId: string; requestedAt: string };
};

export type MaintenanceJobs = {
  "purge-expired": Record<string, never>;
  "sweep-materials": Record<string, never>;
};

/**
 * Recurring jobs, registered by the worker on start. Upserted by id, so a
 * restart (or a second worker) doesn't add a duplicate, and changing a
 * pattern here replaces the old one.
 */
export const SCHEDULES = [
  {
    id: "purge-expired-nightly",
    queue: MAINTENANCE,
    name: "purge-expired",
    // 03:00 in Manila: the quietest hour for students in the app's main market.
    repeat: { pattern: "0 3 * * *", tz: "Asia/Manila" },
  },
  {
    id: "sweep-materials-nightly",
    queue: MAINTENANCE,
    name: "sweep-materials",
    repeat: { pattern: "30 3 * * *", tz: "Asia/Manila" },
  },
] as const;

/**
 * BullMQ wants `maxRetriesPerRequest: null`, so a blocking call waiting for
 * the next job isn't cut short by a retry limit.
 */
export const redisConnection = (url: string): ConnectionOptions => ({ url, maxRetriesPerRequest: null });

/**
 * How long finished jobs are kept: enough to look into what happened, not so
 * much that Redis fills up. A failed job is retried with a growing wait first.
 */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 30_000 },
  removeOnComplete: { age: 7 * 24 * 60 * 60, count: 1_000 },
  removeOnFail: { age: 30 * 24 * 60 * 60 },
} as const;

/** For adding jobs: `prefix` keeps tests apart from each other and from real data. */
export function createMaintenanceQueue(connection: ConnectionOptions, prefix?: string) {
  return new Queue(MAINTENANCE, { connection, ...(prefix && { prefix }), defaultJobOptions: DEFAULT_JOB_OPTIONS });
}

/**
 * For adding analysis jobs. A job id per request (BullMQ ids can't hold
 * ':'), so asking twice for the same consent adds one job, and asking
 * again after a failure adds a new one.
 */
export function createAnalysisQueue(connection: ConnectionOptions, prefix?: string) {
  return new Queue<AnalysisJobs["analyse-material"], unknown, "analyse-material">(ANALYSIS, {
    connection,
    ...(prefix && { prefix }),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}

export type AnalysisQueue = ReturnType<typeof createAnalysisQueue>;

export const analysisJobId = (materialId: string, requestedAt: Date) => `${materialId}.${requestedAt.getTime()}`;
