import { Writable } from "node:stream";

import { DrizzleQueryError } from "drizzle-orm/errors";
import { pino } from "pino";
import { describe, expect, it } from "vitest";

import { safeError } from "../src/lib/safe-error.js";

/** A pg DatabaseError as node-postgres builds it: the values sit in message and detail. */
function pgError() {
  return Object.assign(new Error('invalid input syntax for type uuid: "private-topic-name"'), {
    code: "23505",
    detail: "Key (email)=(mika@uni.edu) already exists.",
    constraint: "user_email_unique",
    table: "user",
    routine: "_bt_check_unique",
  });
}

function failedQuery() {
  return new DrizzleQueryError(
    'insert into "topic" ("name", "user_id") values ($1, $2)',
    ["BIO 101 midterm", "user_secret_id"],
    pgError(),
  );
}

/** Everything a pino logger with this serializer writes for one error. */
function logged(err: unknown): string {
  let out = "";
  const sink = new Writable({
    write(chunk, _encoding, done) {
      out += String(chunk);
      done();
    },
  });
  pino({ serializers: { err: safeError } }, sink).error({ err }, "boom");
  return out;
}

describe("safeError", () => {
  it("logs a failed query's SQL and Postgres code, never the values it was sent", () => {
    const line = logged(failedQuery());

    expect(line).toContain('insert into \\"topic\\"');
    expect(line).toContain("23505");
    expect(line).toContain("user_email_unique");
    for (const value of ["BIO 101 midterm", "user_secret_id", "mika@uni.edu", "private-topic-name"]) {
      expect(line).not.toContain(value);
    }
  });

  it("drops the quoted value from a bare Postgres error too", () => {
    const line = logged(pgError());

    expect(line).toContain("_bt_check_unique");
    expect(line).not.toContain("mika@uni.edu");
    expect(line).not.toContain("private-topic-name");
  });

  it("follows a cause chain", () => {
    const line = logged(new Error("saving the topic failed", { cause: failedQuery() }));

    expect(line).toContain("saving the topic failed");
    expect(line).not.toContain("user_secret_id");
  });

  it("leaves ordinary errors and non-errors as they were", () => {
    expect(logged(new Error("plain"))).toContain("plain");
    expect(safeError("just a string")).toBe("just a string");
  });
});
