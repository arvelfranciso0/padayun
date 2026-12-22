import { createApp } from "./app.js";
import { env, requireDatabaseUrl } from "./config/env.js";
import { createDatabase } from "./db/index.js";
import { logger } from "./lib/logger.js";

const database = createDatabase(requireDatabaseUrl(env));
const app = createApp({ checks: { database: database.ping } });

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
