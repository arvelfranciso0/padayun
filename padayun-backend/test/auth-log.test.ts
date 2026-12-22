import { Writable } from "node:stream";
import { inspect } from "node:util";

import { APIError } from "better-auth/api";
import { sql } from "drizzle-orm";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { authLog, reportAuthError } from "../src/auth/log.js";
import { createDatabase } from "../src/db/index.js";
import { logger } from "../src/lib/logger.js";
import { captureMailer, FROM_APP, TEST_PASSWORD, testAuth, testDatabaseUrl, WEB_ORIGIN } from "./support.js";

const SQL = 'select * from "user" where "email" = $1';
const EMAIL = "mika@uni.edu";
const LOOKED_UP = "leak-check@uni.edu";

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

describe.skipIf(!testDatabaseUrl)("a query that fails inside an auth request", () => {
  let database: ReturnType<typeof createDatabase>;

  beforeAll(() => {
    database = createDatabase(testDatabaseUrl!);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await database?.close();
  });

  it("leaves the email it was looking up out of every log", async () => {
    const app = createApp({
      config: { CORS_ORIGINS: [WEB_ORIGIN], TRUST_PROXY: 0 },
      checks: { database: database.ping },
      auth: testAuth(database.db, captureMailer().mailer),
    });
    const printed: string[] = [];
    const keep = (...args: unknown[]) => {
      printed.push(args.map((a) => (typeof a === "string" ? a : inspect(a, { depth: 10 }))).join(" "));
    };
    vi.spyOn(console, "error").mockImplementation(keep);
    vi.spyOn(console, "warn").mockImplementation(keep);
    vi.spyOn(console, "log").mockImplementation(keep);
    for (const level of ["error", "warn", "info"] as const) {
      vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => keep(...args)) as never);
    }

    // Break the lookup Better Auth makes on sign-in, for this one request.
    await database.db.execute(sql`alter table "user" rename column email to email_gone`);
    let status: number;
    try {
      const res = await request(app)
        .post("/api/auth/sign-in/email")
        .set(FROM_APP)
        .send({ email: LOOKED_UP, password: `x${TEST_PASSWORD}` });
      status = res.status;
    } finally {
      await database.db.execute(sql`alter table "user" rename column email_gone to email`);
    }

    expect(status).toBe(500);
    const all = printed.join("\n");
    expect(all).toContain("auth: request failed");
    expect(all).not.toContain(LOOKED_UP);
  });
});
