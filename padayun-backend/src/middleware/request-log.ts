import { randomUUID } from "node:crypto";

import type { RequestHandler } from "express";

import { logger } from "../lib/logger.js";

/**
 * Gives every request an id (echoed as X-Request-Id, so a user's bug report
 * can be matched to the log line) and logs one line when the response ends.
 * Logs the path only: query strings can carry tokens.
 */
export const requestLog: RequestHandler = (req, res, next) => {
  const id = randomUUID();
  const started = process.hrtime.bigint();
  res.locals.requestId = id;
  res.setHeader("X-Request-Id", id);

  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    logger.info(
      { requestId: id, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms) },
      "request",
    );
  });

  next();
};
