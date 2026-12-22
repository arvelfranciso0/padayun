import type { z } from "zod";

import { HttpError } from "./http-error.js";

/**
 * Checks `value` against a zod schema at the edge of the API, and turns the
 * first problem into a 400 the app can show as is. Each schema carries its own
 * human messages; zod's defaults ("Invalid input: expected string") never
 * reach the client.
 */
export function parseOr400<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  const issue = result.error.issues[0];
  throw new HttpError(400, "invalid_request", issue ? messageFor(issue) : "That request isn’t valid.");
}

/** A key worth naming in a message: a plain identifier of reasonable length. */
const FIELD_NAME = /^[A-Za-z0-9_]{1,40}$/;

function messageFor(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") {
    // Names the key only when it looks like a field name, so arbitrary client
    // text (markup, a huge string) is never reflected back.
    const key = String(issue.keys[0] ?? "");
    return FIELD_NAME.test(key) ? `“${key}” isn’t something you can set here.` : "That field isn’t something you can set here.";
  }
  if (issue.path.length === 0 && issue.code === "invalid_type") {
    return "Send the request body as a JSON object.";
  }
  return issue.message;
}

/**
 * A route's `:id` segment. Anything that isn't a single string becomes "",
 * which the services answer with 404.
 */
export function idParam(params: Record<string, string | string[] | undefined>): string {
  return typeof params.id === "string" ? params.id : "";
}
