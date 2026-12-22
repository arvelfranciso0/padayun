import { Router } from "express";

import { logger } from "../lib/logger.js";

/** Each dependency the API needs before it can serve real traffic. Storage is checked when uploads are on. */
export type ReadinessChecks = { database: () => Promise<void>; storage?: () => Promise<void> };

const TIMEOUT_MS = 2_000;

function withTimeout(work: Promise<void>) {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS).unref()),
  ]);
}

/**
 * Readiness: can the API do its job right now? Unlike /health (is the process
 * up?), this pings Postgres (and storage, when uploads are on), so a deploy can
 * hold traffic until they answer. Reports which check failed, never why: the detail goes to the log.
 */
export function readyRouter(checks: ReadinessChecks) {
  const router = Router();

  router.get("/ready", async (_req, res) => {
    const present = Object.entries(checks).filter(
      (entry): entry is [string, () => Promise<void>] => typeof entry[1] === "function",
    );
    const results = await Promise.all(
      present.map(async ([name, check]) => {
        try {
          await withTimeout(check());
          return [name, "ok"] as const;
        } catch (err) {
          logger.warn({ err }, `readiness: ${name} check failed`);
          return [name, "down"] as const;
        }
      }),
    );

    const ready = results.every(([, state]) => state === "ok");
    res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "unavailable", checks: Object.fromEntries(results) });
  });

  return router;
}
