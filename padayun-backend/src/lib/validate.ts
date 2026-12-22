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

function messageFor(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") {
    // Echoes the client's own key back, cut short so a huge one stays small.
    const key = String(issue.keys[0] ?? "").slice(0, 40);
    return `“${key}” isn’t something you can set here.`;
  }
  if (issue.path.length === 0 && issue.code === "invalid_type") {
    return "Send the request body as a JSON object.";
  }
  return issue.message;
}
