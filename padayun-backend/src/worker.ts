import Anthropic from "@anthropic-ai/sdk";

import { createClaudeAnalyser } from "./analysis/analyser.js";
import { env, requireDatabaseUrl, requireRedisUrl, requireStorageSettings } from "./config/env.js";
import { createDatabase } from "./db/index.js";
import { redisConnection } from "./jobs/queues.js";
import { startWorker } from "./jobs/worker.js";
import { logger } from "./lib/logger.js";
import { createStorage } from "./lib/storage.js";

/**
 * The worker process: runs queued and scheduled jobs (src/jobs), apart from
 * the API so slow work never holds up a request. Start it next to the API:
 * `npm run worker:dev` locally, or the `worker` service in docker-compose.
 */
const database = createDatabase(requireDatabaseUrl(env));
// The nightly sweep removes uploaded files left without a row.
const storage = createStorage(requireStorageSettings(env));
// The only process that holds the Claude API key (CLAUDE.md §6). Without
// one the worker still starts: analysis jobs fail with a fix saying so.
if (!env.ANTHROPIC_API_KEY) logger.warn("ANTHROPIC_API_KEY is not set: analysis requests will fail until it is");
const analyser =
  env.ANTHROPIC_API_KEY === undefined
    ? undefined
    : createClaudeAnalyser({
        client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }),
        model: env.ANALYSIS_MODEL,
        effort: env.ANALYSIS_EFFORT,
      });
const running = await startWorker({
  db: database.db,
  connection: redisConnection(requireRedisUrl(env)),
  storage,
  analysis: {
    analyser,
    budgets: { perUserUsd: env.ANALYSIS_USER_DAILY_BUDGET_USD, globalUsd: env.ANALYSIS_DAILY_BUDGET_USD },
  },
}).catch(
  (err: unknown) => {
    logger.fatal({ err }, "worker could not start");
    process.exit(1);
  },
);

/**
 * On a deploy or restart: stop taking jobs, let the ones in progress finish,
 * close the database pool, then exit. Give up after 30s: a job cut short is
 * retried, since BullMQ sees its lock lapse.
 */
function shutdown(signal: NodeJS.Signals) {
  logger.info({ signal }, "worker shutting down");
  setTimeout(() => process.exit(1), 30_000).unref();
  running
    .close()
    .then(() => {
      storage.close();
      return database.close();
    })
    .catch((err: unknown) => logger.error({ err }, "worker shutdown failed"))
    .finally(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
