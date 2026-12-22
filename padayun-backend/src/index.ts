import { createApp } from "./app.js";
import { createAuth } from "./auth/index.js";
import { env, requireAuthSettings, requireDatabaseUrl } from "./config/env.js";
import { createDatabase } from "./db/index.js";
import { logger } from "./lib/logger.js";
import { logMailer } from "./lib/mailer.js";

// Sign-up, password reset and email changes all depend on emailed codes. The
// only mailer so far writes them to the log, which is fine on your machine and
// a leak anywhere else.
if (env.NODE_ENV === "production") {
  throw new Error("No email provider is configured: codes can't be sent in production. Add one before deploying.");
}

const authSettings = requireAuthSettings(env);
const database = createDatabase(requireDatabaseUrl(env));
const auth = createAuth({
  db: database.db,
  settings: { ...authSettings, webOrigins: env.CORS_ORIGINS },
  mailer: logMailer,
});
const app = createApp({ checks: { database: database.ping }, auth });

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
    database
      .close()
      .catch((err: unknown) => logger.error({ err }, "closing the database pool failed"))
      .finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
