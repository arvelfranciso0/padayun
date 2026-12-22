import { createApp } from "./app.js";
import { noBreachCheck, pwnedPasswords } from "./auth/breached.js";
import { createAuth } from "./auth/index.js";
import { env, requireAuthSettings, requireDatabaseUrl, requireRedisUrl, requireStorageSettings } from "./config/env.js";
import { createDatabase } from "./db/index.js";
import { createAnalysisQueue, redisConnection } from "./jobs/queues.js";
import { logger } from "./lib/logger.js";
import { mailerFor } from "./lib/mailer.js";
import { createStorage } from "./lib/storage.js";

// Sign-up, password reset and email changes all depend on emailed codes, so
// check the mailer before anything else starts.
const mailer = mailerFor(env);
const authSettings = requireAuthSettings(env);
const database = createDatabase(requireDatabaseUrl(env));
// Uploads go straight to storage with signed URLs; the API signs, checks and purges.
const storage = createStorage(requireStorageSettings(env));
const auth = createAuth({
  db: database.db,
  settings: { ...authSettings, webOrigins: env.CORS_ORIGINS, trustExpoGo: env.NODE_ENV === "development" },
  mailer,
  storage,
  breached: env.PWNED_PASSWORDS_CHECK === "on" ? pwnedPasswords() : noBreachCheck,
});
// The API only adds analysis jobs; the worker runs them and holds the Claude key (§6).
const analysisQueue = createAnalysisQueue(redisConnection(requireRedisUrl(env)));
const app = createApp({
  checks: { database: database.ping, storage: storage.ping },
  auth,
  db: database.db,
  storage,
  analysisQueue,
});

const server = app.listen(env.PORT, (error) => {
  if (error) {
    logger.fatal({ err: error }, "could not start");
    process.exit(1);
  }
  logger.info({ port: env.PORT, env: env.NODE_ENV }, "listening");
});

/**
 * On a deploy or restart the host sends SIGTERM: stop taking new connections,
 * let in-flight requests (a session being saved, say) finish, close the
 * database pool, then exit. Give up after 10s so a stuck connection can't
 * block the deploy.
 */
function shutdown(signal: NodeJS.Signals) {
  logger.info({ signal }, "shutting down");
  server.close(() => {
    storage.close();
    Promise.all([analysisQueue.close(), database.close()])
      .catch((err: unknown) => logger.error({ err }, "closing the database pool failed"))
      .finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
