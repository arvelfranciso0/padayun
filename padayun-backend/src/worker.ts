import { env, requireDatabaseUrl, requireRedisUrl } from "./config/env.js";
import { createDatabase } from "./db/index.js";
import { redisConnection } from "./jobs/queues.js";
import { startWorker } from "./jobs/worker.js";
import { logger } from "./lib/logger.js";

/**
 * The worker process: runs queued and scheduled jobs (src/jobs), apart from
 * the API so slow work never holds up a request. Start it next to the API:
 * `npm run worker:dev` locally, or the `worker` service in docker-compose.
 */
const database = createDatabase(requireDatabaseUrl(env));
const running = await startWorker({ db: database.db, connection: redisConnection(requireRedisUrl(env)) }).catch(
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
    .then(() => database.close())
    .catch((err: unknown) => logger.error({ err }, "worker shutdown failed"))
    .finally(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
