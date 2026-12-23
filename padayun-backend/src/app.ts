import { toNodeHandler } from "better-auth/node";
import cors from "cors";
import express, { type RequestHandler } from "express";
import helmet from "helmet";

import type { Auth } from "./auth/index.js";
import type { RevenueCat } from "./billing/revenuecat.js";
import { env, type Env } from "./config/env.js";
import type { Database } from "./db/index.js";
import type { AnalysisQueue } from "./jobs/queues.js";
import type { Storage } from "./lib/storage.js";
import { readAuthBody } from "./middleware/auth-body.js";
import { clientIp } from "./middleware/client-ip.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { identify, type RateLimitName } from "./middleware/rate-limits.js";
import { requestLog } from "./middleware/request-log.js";
import { adaptRouter } from "./routes/adapt.js";
import { analysisRouter } from "./routes/analysis.js";
import { billingRouter } from "./routes/billing.js";
import healthRouter from "./routes/health.js";
import { meRouter } from "./routes/me.js";
import { createAdaptRepository } from "./repositories/adapt-repository.js";
import { createAnalysisRepository } from "./repositories/analysis-repository.js";
import { createEntitlementRepository } from "./repositories/entitlement-repository.js";
import { createMaterialRepository } from "./repositories/material-repository.js";
import { createPlanRepository } from "./repositories/plan-repository.js";
import { createTopicRepository } from "./repositories/topic-repository.js";
import { materialsRouter } from "./routes/materials.js";
import { plansRouter } from "./routes/plans.js";
import { readyRouter, type ReadinessChecks } from "./routes/ready.js";
import { topicsRouter } from "./routes/topics.js";
import { createAdaptService } from "./services/adapt-service.js";
import { createAnalysisService } from "./services/analysis-service.js";
import { createBillingService } from "./services/billing-service.js";
import { createMaterialService } from "./services/material-service.js";
import { createPlanService } from "./services/plan-service.js";
import { createTopicService } from "./services/topic-service.js";

/**
 * Builds the Express app without listening, so tests can drive it with
 * supertest and `index.ts` stays a thin start-up file.
 *
 * Order matters:
 * 1. trust proxy, security headers, CORS, request log: they apply to everything.
 * 2. Better Auth at /api/auth/*splat, BEFORE express.json(), or it receives an
 *    empty body (CLAUDE.md §4). readAuthBody caps its body (64 KB), since no
 *    body parser's limit reaches it, and clientIp runs just before it.
 * 3. The rate limits (§7 layer 1), after a single session lookup so they
 *    count per student: one for all of /api, tighter ones on starting an
 *    upload and on asking for analysis. RevenueCat's webhook is left out.
 * 4. JSON body parsing, then routes.
 * 5. 404, then the error handler, always last.
 *
 * Better Auth answers its own errors as `{ code, message }`, the shape its
 * client expects. Every other route uses `{ error: { code, message } }`.
 */
export function createApp({
  config = env,
  checks,
  auth,
  db,
  storage,
  analysisQueue,
  analysisBudgetUsd = env.ANALYSIS_USER_DAILY_BUDGET_USD,
  revenueCat,
  revenueCatWebhookAuth,
  rateLimits,
  now,
}: {
  config?: Pick<Env, "CORS_ORIGINS" | "TRUST_PROXY">;
  /** Dependency pings for GET /ready. Tests pass fakes. */
  checks: ReadinessChecks;
  auth: Auth;
  /**
   * The database behind the resource routes (topics, and what follows).
   * index.ts always passes it. Optional only so tests that never reach those
   * routes needn't build one; without it the routes aren't mounted at all.
   */
  db?: Database;
  /**
   * File storage for materials. index.ts always passes it; without it the
   * material routes aren't mounted, and deleting a topic removes only rows.
   */
  storage?: Storage;
  /**
   * Where analysis jobs go, for the worker. index.ts always passes it;
   * without it (or storage) the analysis routes aren't mounted.
   */
  analysisQueue?: AnalysisQueue;
  /** One student's daily analysis spend cap, in dollars (§7). Tests set a small one. */
  analysisBudgetUsd?: number;
  /** RevenueCat's REST API, to read a student's Plus. Without it everyone is on Free (§8e). */
  revenueCat?: RevenueCat;
  /** The Authorization value RevenueCat's webhook carries. Without it, or `revenueCat`, there's no webhook. */
  revenueCatWebhookAuth?: string;
  /**
   * The abuse limits, from createRateLimits. index.ts always passes them;
   * without them nothing is limited, so tests about other things needn't
   * stay under them.
   */
  rateLimits?: Record<RateLimitName, RequestHandler>;
  /** The clock the services read "today" from. Tests pass a fixed one. */
  now?: () => Date;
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

  app.all("/api/auth/*splat", readAuthBody(), clientIp, toNodeHandler(auth));

  if (rateLimits) {
    // Server to server, authenticated, and from RevenueCat's few addresses: a limit would only drop its retries.
    // Mounted, not compared by hand, so it matches exactly what the routes
    // match: Express ignores case and a trailing slash, and /API/… must count too.
    const limited = express.Router();
    limited.use(identify(auth), rateLimits.api);
    limited.post("/topics/:id/materials", rateLimits.uploads);
    limited.post("/topics/:id/analysis", rateLimits.analysis);
    const isWebhook = (path: string) => path.toLowerCase().replace(/\/+$/, "") === "/billing/revenuecat";
    app.use("/api", (req, res, next) => (isWebhook(req.path) ? next() : limited(req, res, next)));
  }

  app.use(express.json({ limit: "1mb" }));

  app.use(healthRouter);
  app.use(readyRouter(checks));
  app.use(meRouter(auth));
  if (db) {
    // routes -> services -> repositories (CLAUDE.md §4).
    const topicRepository = createTopicRepository(db);
    const billing = createBillingService({
      entitlements: createEntitlementRepository(db),
      ...(revenueCat && { revenueCat }),
      ...(now && { now }),
    });
    const { hasPlus } = billing;
    app.use(billingRouter({ auth, billing, ...(revenueCat && revenueCatWebhookAuth && { webhookAuth: revenueCatWebhookAuth }) }));
    const topics = createTopicService({ topics: topicRepository, hasPlus, ...(storage && { storage }), ...(now && { now }) });
    app.use(topicsRouter({ auth, topics }));
    const plans = createPlanService({
      topics: topicRepository,
      analysis: createAnalysisRepository(db),
      plans: createPlanRepository(db),
      ...(now && { now }),
    });
    app.use(plansRouter({ auth, plans }));
    const adaptations = createAdaptService({ adaptations: createAdaptRepository(db), topics: topicRepository, ...(now && { now }) });
    app.use(adaptRouter({ auth, adaptations }));
    if (storage) {
      const materials = createMaterialService({
        materials: createMaterialRepository(db),
        topics: topicRepository,
        storage,
      });
      app.use(materialsRouter({ auth, materials }));
      if (analysisQueue) {
        const analysis = createAnalysisService({
          analysis: createAnalysisRepository(db),
          topics: topicRepository,
          queue: analysisQueue,
          budgets: { perUserUsd: analysisBudgetUsd },
          hasPlus,
          ...(now && { now }),
        });
        app.use(analysisRouter({ auth, analysis }));
      }
    }
  }

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
