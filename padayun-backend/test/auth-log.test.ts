import { Writable } from "node:stream";

import { APIError } from "better-auth/api";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { pino } from "pino";
import { describe, expect, it } from "vitest";

import { authLog, reportAuthError } from "../src/auth/log.js";

const SQL = 'select * from "user" where "email" = $1';
const EMAIL = "mika@uni.edu";

function failedQuery() {
  return new DrizzleQueryError(SQL, [EMAIL], new Error(`column "x" does not exist for ${EMAIL}`));
}

/** A pino logger that keeps what it writes. */
function capture() {
  let out = "";
  const sink = new Writable({
    write(chunk, _encoding, done) {
      out += String(chunk);
      done();
    },
  });
  return { log: pino({ level: "debug" }, sink), written: () => out };
}

describe("Better Auth's log lines", () => {
  it("drop a failed query's params when its message is the log line", () => {
    const { log, written } = capture();
    authLog(log)("error", failedQuery().message);

    expect(written()).toContain("select * from");
    expect(written()).not.toContain(EMAIL);
  });

  it("drop the values when the error is passed as an argument", () => {
    const { log, written } = capture();
    authLog(log)("error", "INTERNAL_SERVER_ERROR", failedQuery());

    expect(written()).toContain("select * from");
    expect(written()).not.toContain(EMAIL);
  });

  it("keep an ordinary message as it is", () => {
    const { log, written } = capture();
    authLog(log)("warn", "Rate limit exceeded");

    expect(written()).toContain("auth: Rate limit exceeded");
  });
});

describe("Better Auth's API errors", () => {
  it("are logged without the query's values", () => {
    const { log, written } = capture();
    reportAuthError(log)(failedQuery());

    expect(written()).toContain("auth: request failed");
    expect(written()).toContain("select * from");
    expect(written()).not.toContain(EMAIL);
  });

  it("are not logged when they are the client's mistake, like a wrong password", () => {
    const { log, written } = capture();
    reportAuthError(log)(new APIError("UNAUTHORIZED", { message: `Invalid email or password for ${EMAIL}` }));

    expect(written()).toBe("");
  });

  it("are logged when Better Auth itself answers 500", () => {
    const { log, written } = capture();
    reportAuthError(log)(new APIError("INTERNAL_SERVER_ERROR", { message: "Failed to create user" }));

    expect(written()).toContain("Failed to create user");
  });
});
