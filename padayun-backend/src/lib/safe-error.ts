/**
 * Postgres error fields that name things, never values. `detail` is left out
 * on purpose: it quotes the offending value ("Key (email)=(mika@uni.edu)
 * already exists").
 */
const PG_FIELDS = ["code", "constraint", "table", "column", "dataType", "routine", "severity"] as const;

type Loggable = Record<string, unknown>;

/**
 * Turns an error into something safe to log. A failed query's message, stack
 * and `params` repeat the values it was sent: topic names, emails, password
 * and code hashes. Those are dropped; the SQL text (placeholders only) and the
 * Postgres code and constraint are kept, which is what debugging needs.
 *
 * Built by hand rather than with pino's standard serializer, because that one
 * folds every cause's message and stack into the outer error's, which would
 * carry a wrapped query's params straight back in.
 */
export function safeError(err: unknown): unknown {
  if (!(err instanceof Error)) return err;
  const fields = err as unknown as Loggable;

  if (err.name === "DrizzleQueryError" && "query" in err) {
    return {
      type: "DrizzleQueryError",
      message: "Failed query (params omitted from logs)",
      query: fields.query,
      // Whatever the driver threw: treated as a database error whatever its shape.
      ...(err.cause === undefined ? {} : { cause: databaseError(err.cause) }),
    };
  }

  // pg's DatabaseError, met outside a Drizzle wrapper.
  if (typeof fields.code === "string" && "routine" in err) return databaseError(err);

  const cause = err.cause === undefined ? {} : { cause: safeError(err.cause) };

  // Anything else: its own message and stack, plus simple fields like an HTTP status.
  const out: Loggable = { type: err.constructor.name, message: err.message, stack: err.stack };
  for (const [key, value] of Object.entries(err)) {
    if (key !== "cause" && (typeof value === "string" || typeof value === "number" || typeof value === "boolean")) {
      out[key] = value;
    }
  }
  return { ...out, ...cause };
}

/**
 * A driver error. Both `detail` and the message itself can quote the input
 * ('invalid input syntax for type uuid: "…"'), so only the named fields stay.
 */
function databaseError(err: unknown): Loggable {
  if (!(err instanceof Error)) return { type: typeof err, message: "Database error (omitted from logs)" };
  const fields = err as unknown as Loggable;
  const out: Loggable = { type: err.constructor.name, message: "Database error (message omitted from logs)" };
  for (const field of PG_FIELDS) {
    if (fields[field] !== undefined) out[field] = fields[field];
  }
  return err.cause === undefined ? out : { ...out, cause: databaseError(err.cause) };
}
