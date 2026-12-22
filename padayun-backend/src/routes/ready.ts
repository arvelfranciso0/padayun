import { Router } from "express";

import { logger } from "../lib/logger.js";

/** Each dependency the API needs before it can serve real traffic. */
export type ReadinessChecks = { database: () => Promise<void> };

const TIMEOUT_MS = 2_000;

function withTimeout(work: Promise<void>) {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS).unref()),
  ]);
}

/**
 * Readiness: can the API do its job right now? Unlike /health (is the process
 * up?), this pings Postgres, so a deploy can hold traffic until the database
 * answers. Reports which check failed, never why: the detail goes to the log.
 */
export function readyRouter(checks: ReadinessChecks) {
  const router = Router();

  router.get("/ready", async (_req, res) => {
    let database: "ok" | "down" = "ok";
    try {
      await withTimeout(checks.database());
    } catch (err) {
      database = "down";
      logger.warn({ err }, "readiness: database check failed");
    }

    const ready = database === "ok";
    res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "unavailable", checks: { database } });
  });

  return router;
}
