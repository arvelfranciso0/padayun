import { Redis } from "ioredis";

import { createApp } from "./app.js";
import { createRevenueCat } from "./billing/revenuecat.js";
import { noBreachCheck, pwnedPasswords } from "./auth/breached.js";
import { createAuth } from "./auth/index.js";
import {
  env,
  requireAuthSettings,
  requireDatabaseUrl,
  requireRedisUrl,
  requireRevenueCatSettings,
  requireStorageSettings,
} from "./config/env.js";
import { createDatabase } from "./db/index.js";
import { createAnalysisQueue, redisConnection } from "./jobs/queues.js";
import { logger } from "./lib/logger.js";
import { mailerFor } from "./lib/mailer.js";
import { createStorage } from "./lib/storage.js";
import { createRateLimits } from "./middleware/rate-limits.js";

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
// The abuse limits' counts (§7 layer 1), shared by every API instance. A
// command that Redis doesn't answer within a second fails, so a Redis outage
// can't leave requests waiting on the limits.
const limitsRedis = new Redis(requireRedisUrl(env), { maxRetriesPerRequest: 1, commandTimeout: 1_000 });
limitsRedis.on("error", (err) => logger.warn({ err }, "rate limits: Redis connection error"));
// Plus comes only from RevenueCat (§8e). Without its secret key everyone is on Free.
const revenueCatSettings = requireRevenueCatSettings(env);
const revenueCat =
  revenueCatSettings === undefined
    ? undefined
    : createRevenueCat({
        secretKey: revenueCatSettings.secretKey,
        entitlementId: revenueCatSettings.entitlementId,
        allowSandbox: revenueCatSettings.allowSandbox,
        allowTestStore: revenueCatSettings.allowTestStore,
      });
if (!revenueCat) logger.warn("REVENUECAT_SECRET_KEY is not set: everyone is on Free and nothing can be bought");
else if (!revenueCatSettings?.webhookAuth) {
  logger.warn("REVENUECAT_WEBHOOK_AUTH is not set: no webhook, so Plus only updates when the app asks after a purchase");
}

const app = createApp({
  checks: { database: database.ping, storage: storage.ping },
  auth,
  db: database.db,
  storage,
  analysisQueue,
  rateLimits: createRateLimits({ redis: limitsRedis }),
  ...(revenueCat && { revenueCat }),
  ...(revenueCatSettings?.webhookAuth && { revenueCatWebhookAuth: revenueCatSettings.webhookAuth }),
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
    Promise.all([analysisQueue.close(), database.close(), limitsRedis.quit()])
      .catch((err: unknown) => logger.error({ err }, "closing the database pool failed"))
      .finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
