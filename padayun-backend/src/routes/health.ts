import { Router } from "express";

const router = Router();

/**
 * Liveness: the process is up and answering. Load balancers and uptime checks
 * poll this, so it touches nothing else. A readiness check that also pings
 * Postgres and Redis comes with the database feature.
 */
router.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

export default router;
