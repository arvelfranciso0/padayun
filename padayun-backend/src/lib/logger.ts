import { pino } from "pino";

import { env } from "../config/env.js";

/**
 * Structured JSON logs. Silent under tests so test output stays readable.
 * Never log request bodies: they will carry passwords and study material.
 */
export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  base: { service: "padayun-api" },
  redact: ["req.headers.authorization", "req.headers.cookie"],
});
