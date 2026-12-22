import { pino } from "pino";

import { env } from "../config/env.js";
import { safeError } from "./safe-error.js";

/**
 * Structured JSON logs. Silent under tests so test output stays readable.
 * Never log request bodies: they will carry passwords and study material.
 */
export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  base: { service: serviceName(process.argv[1]) },
  redact: ["req.headers.authorization", "req.headers.cookie"],
  // Failed queries carry the values they were sent; log the SQL and the code only.
  serializers: { err: safeError },
});

/**
 * Which process is logging, from the file it was started with: the worker
 * (src/worker.ts, or dist/worker.js once built) or the API. Lets one log
 * stream be split by process.
 */
export function serviceName(entry: string | undefined): string {
  return entry && /(src|dist)[\\/]worker\.[jt]s$/.test(entry) ? "padayun-worker" : "padayun-api";
}
