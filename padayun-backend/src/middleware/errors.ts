import type { ErrorRequestHandler, RequestHandler } from "express";

import { type ErrorBody, type ErrorDetails, HttpError } from "../lib/http-error.js";
import { logger } from "../lib/logger.js";

/** Any route nothing matched. */
export const notFound: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, "not_found", `Nothing at ${req.method} ${req.path}.`));
};

/** Errors body-parser raises, which carry a `type` and a `status`. */
type ParserError = Error & { type?: string; status?: number };

/**
 * The last middleware. Turns every error into the one JSON shape, and never
 * sends a stack trace or internal message to the client (CLAUDE.md §2: never
 * "an error occurred", never a stack trace).
 */
export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;
  const send = (status: number, code: string, message: string, details?: ErrorDetails) => {
    const body: ErrorBody = { error: { code, message, ...(requestId ? { requestId } : {}), ...(details ? { details } : {}) } };
    res.status(status).json(body);
  };

  if (err instanceof HttpError) {
    send(err.status, err.code, err.message, err.details);
    return;
  }

  const parser = err as ParserError;
  if (parser.type === "entity.parse.failed") {
    send(400, "invalid_json", "The request body isn’t valid JSON.");
    return;
  }
  if (parser.type === "entity.too.large") {
    send(413, "body_too_large", "The request body is too large.");
    return;
  }

  logger.error({ err, requestId }, "unhandled error");
  send(500, "internal_error", "Something went wrong on our side. Try again in a moment.");
};
