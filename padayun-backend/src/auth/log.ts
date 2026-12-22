import type { Logger } from "pino";

import { isAPIError } from "better-auth/api";

import { safeError } from "../lib/safe-error.js";

type Level = "debug" | "info" | "warn" | "error";

/**
 * Better Auth sometimes logs an error's message as the log line itself, and a
 * failed query's message ends with "params: …", the values it was sent.
 */
export function authLogMessage(message: unknown): string {
  if (typeof message !== "string") return "(non-text message omitted)";
  const params = message.indexOf("\nparams:");
  return params === -1 ? message : `${message.slice(0, params)} (params omitted from logs)`;
}

/** Better Auth's `logger.log`: every argument goes through the same scrubbing as pino's `err`. */
export function authLog(log: Logger) {
  return (level: Level, message: unknown, ...args: unknown[]) =>
    log[level]({ args: args.map(safeError) }, `auth: ${authLogMessage(message)}`);
}

/** Fields that name things (the SQL text, a Postgres code or constraint), never values. */
const KEEP = new Set(["query", "code", "constraint", "table", "column", "dataType", "routine", "severity"]);

/**
 * Empties an error of everything that can quote input: its message, its stack
 * and any other field, down its cause chain. For an error that is about to be
 * thrown away and that something else will print.
 */
function scrubInPlace(err: unknown, depth = 0): void {
  if (!(err instanceof Error) || depth > 8) return;
  scrubInPlace(err.cause, depth + 1);
  const fields = err as unknown as Record<string, unknown>;
  for (const key of Object.keys(fields)) {
    if (key !== "cause" && !KEEP.has(key)) delete fields[key];
  }
  err.message = "Internal error (logged by padayun-api without its values)";
  err.stack = `${err.name}: ${err.message}`;
}

/**
 * Better Auth's `onAPIError.onError`. Without it, the router logs `e.message`
 * raw for any error that mentions a table or column, which a failed query's
 * message always does. Client errors (a wrong password, a bad code) are not
 * failures of ours and are not logged.
 *
 * Whatever this returns, better-call then prints a non-APIError itself with
 * console.error ("# SERVER_ERROR:"). So once it is logged safely here, the
 * error is scrubbed in place, and that print shows only what is safe.
 */
export function reportAuthError(log: Logger) {
  return (error: unknown) => {
    if (isAPIError(error) && error.status !== "INTERNAL_SERVER_ERROR") return;
    // Not under `err`: it is already scrubbed, and must not depend on the logger's serializers.
    log.error({ error: safeError(error) }, "auth: request failed");
    if (!isAPIError(error)) scrubInPlace(error);
  };
}
