import cors from "cors";
import express from "express";
import helmet from "helmet";

import { env, type Env } from "./config/env.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { requestLog } from "./middleware/request-log.js";
import healthRouter from "./routes/health.js";
import { readyRouter, type ReadinessChecks } from "./routes/ready.js";

/**
 * Builds the Express app without listening, so tests can drive it with
 * supertest and `index.ts` stays a thin start-up file.
 *
 * Order matters:
 * 1. trust proxy, security headers, CORS, request log: they apply to everything.
 * 2. (Better Auth goes here: `app.all("/api/auth/*splat", toNodeHandler(auth))`,
 *    BEFORE express.json(), or it receives an empty body. CLAUDE.md §4.)
 * 3. JSON body parsing, then routes.
 * 4. 404, then the error handler, always last.
 */
export function createApp({
  config = env,
  checks,
}: {
  config?: Pick<Env, "CORS_ORIGINS" | "TRUST_PROXY">;
  /** Dependency pings for GET /ready. Tests pass fakes. */
  checks: ReadinessChecks;
}) {
  const app = express();

  app.set("trust proxy", config.TRUST_PROXY);

  app.use(helmet());
  app.use(
    cors({
      // A function, not the list itself: an unknown origin gets no CORS headers
      // (the browser blocks it) rather than an error. No Origin header (the
      // native app, curl, health checks) passes, since CORS doesn't apply to them.
      origin: (origin, callback) => callback(null, !origin || config.CORS_ORIGINS.includes(origin)),
      credentials: true,
    }),
  );
  app.use(requestLog);

  app.use(express.json({ limit: "1mb" }));

  app.use(healthRouter);
  app.use(readyRouter(checks));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
