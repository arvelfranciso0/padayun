import { describe, expect, it } from "vitest";

import { parseEnv, requireAuthSettings, requireDatabaseUrl, requireRevenueCatSettings } from "../src/config/env.js";
import { logMailer, mailerFor, mustEncrypt } from "../src/lib/mailer.js";

describe("parseEnv", () => {
  it("fills in safe defaults", () => {
    const env = parseEnv({});

    expect(env).toEqual({
      NODE_ENV: "development",
      PORT: 3000,
      LOG_LEVEL: "info",
      CORS_ORIGINS: [],
      TRUST_PROXY: 0,
      S3_REGION: "us-east-1",
      S3_FORCE_PATH_STYLE: false,
      PWNED_PASSWORDS_CHECK: "on",
      REVENUECAT_ENTITLEMENT: "plus",
      REVENUECAT_ALLOW_SANDBOX: false,
      REVENUECAT_ALLOW_TEST_STORE: false,
      ANALYSIS_MODEL: "claude-opus-5-5",
      ANALYSIS_EFFORT: "medium",
      ANALYSIS_USER_DAILY_BUDGET_USD: 2,
      ANALYSIS_DAILY_BUDGET_USD: 25,
    });
  });

  it("checks new passwords against breaches unless told not to, and takes nothing but on or off", () => {
    expect(parseEnv({}).PWNED_PASSWORDS_CHECK).toBe("on");
    expect(parseEnv({ PWNED_PASSWORDS_CHECK: "off" }).PWNED_PASSWORDS_CHECK).toBe("off");
    expect(() => parseEnv({ PWNED_PASSWORDS_CHECK: "no" })).toThrow(/PWNED_PASSWORDS_CHECK/);
  });

  it("treats a blank Claude key as no key, so compose can keep it from the API", () => {
    expect(parseEnv({ ANTHROPIC_API_KEY: "" }).ANTHROPIC_API_KEY).toBeUndefined();
    expect(parseEnv({ ANTHROPIC_API_KEY: "   " }).ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("refuses an effort level or budget that isn't one", () => {
    expect(() => parseEnv({ ANALYSIS_EFFORT: "extreme" })).toThrow(/ANALYSIS_EFFORT/);
    expect(() => parseEnv({ ANALYSIS_DAILY_BUDGET_USD: "0" })).toThrow(/ANALYSIS_DAILY_BUDGET_USD/);
    expect(parseEnv({ ANALYSIS_USER_DAILY_BUDGET_USD: "0.5" }).ANALYSIS_USER_DAILY_BUDGET_USD).toBe(0.5);
  });

  it("reads S3_FORCE_PATH_STYLE as a boolean and refuses anything but true or false", () => {
    expect(parseEnv({ S3_FORCE_PATH_STYLE: "true" }).S3_FORCE_PATH_STYLE).toBe(true);
    expect(parseEnv({ S3_FORCE_PATH_STYLE: "false" }).S3_FORCE_PATH_STYLE).toBe(false);
    expect(() => parseEnv({ S3_FORCE_PATH_STYLE: "yes" })).toThrow();
  });

  it("splits and trims the CORS allowlist", () => {
    const env = parseEnv({ CORS_ORIGINS: " http://localhost:8081 , https://app.example.com " });

    expect(env.CORS_ORIGINS).toEqual(["http://localhost:8081", "https://app.example.com"]);
  });

  it("refuses a wildcard origin", () => {
    expect(() => parseEnv({ CORS_ORIGINS: "*" })).toThrow(/CORS_ORIGINS/);
  });

  it("names every bad setting at once", () => {
    expect(() => parseEnv({ PORT: "eighty", NODE_ENV: "staging" })).toThrow(/PORT[\s\S]*NODE_ENV|NODE_ENV[\s\S]*PORT/);
  });

  it("accepts a postgres URL and rejects anything else", () => {
    expect(parseEnv({ DATABASE_URL: "postgresql://localhost:5432/padayun" }).DATABASE_URL).toBe(
      "postgresql://localhost:5432/padayun",
    );
    expect(() => parseEnv({ DATABASE_URL: "mysql://localhost/padayun" })).toThrow(/DATABASE_URL/);
  });

  it("refuses to start the server without a database URL", () => {
    expect(() => requireDatabaseUrl({})).toThrow(/DATABASE_URL/);
  });

  it("refuses an auth secret shorter than 32 characters", () => {
    expect(() => parseEnv({ BETTER_AUTH_SECRET: "too-short" })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("refuses to start without the auth secret and URL, naming both", () => {
    expect(() => requireAuthSettings({})).toThrow(/BETTER_AUTH_SECRET[\s\S]*BETTER_AUTH_URL/);
  });

  it("logs emails only on an explicit MAILER=log, and never in production", () => {
    expect(mailerFor({ MAILER: "log", NODE_ENV: "development" })).toBe(logMailer);
    expect(() => mailerFor({ NODE_ENV: "development" })).toThrow(/MAILER/);
    expect(() => mailerFor({ MAILER: "log", NODE_ENV: "production" })).toThrow(/refused in production/);
    expect(() => parseEnv({ MAILER: "sendgrid" })).toThrow(/MAILER/);
  });

  it("sends by SMTP only with both SMTP_URL and MAIL_FROM, naming what's missing", () => {
    expect(() => mailerFor({ MAILER: "smtp", NODE_ENV: "development" })).toThrow(/SMTP_URL[\s\S]*MAIL_FROM/);
    expect(() => mailerFor({ MAILER: "smtp", NODE_ENV: "production", SMTP_URL: "smtp://mail.example:587" })).toThrow(
      /MAIL_FROM/,
    );
    const mailer = mailerFor({
      MAILER: "smtp",
      NODE_ENV: "production",
      SMTP_URL: "smtps://user:p%40ss@mail.example:465",
      MAIL_FROM: "Padayon <no-reply@padayon.app>",
    });
    expect(typeof mailer.send).toBe("function");
  });

  it("requires encrypted SMTP except to a local Mailpit outside production", () => {
    expect(mustEncrypt("smtp://localhost:1025", "development")).toBe(false);
    expect(mustEncrypt("smtp://mailpit:1025", "development")).toBe(false);
    expect(mustEncrypt("smtp://127.0.0.1:1025", "test")).toBe(false);
    // A real provider, even when NODE_ENV was left at its development default.
    expect(mustEncrypt("smtp://user:pass@smtp.resend.com:587", "development")).toBe(true);
    expect(mustEncrypt("smtp://localhost.evil.example:587", "development")).toBe(true);
    expect(mustEncrypt("smtp://localhost:1025", "production")).toBe(true);
  });

  it("accepts only smtp:// or smtps:// SMTP URLs, without printing them", () => {
    const env = parseEnv({ SMTP_URL: "smtp://user:p%40ss@mail.example:587", MAIL_FROM: "no-reply@padayon.app" });
    expect(env.SMTP_URL).toBe("smtp://user:p%40ss@mail.example:587");

    for (const bad of ["http://mail.example", "smtp://mail.example/inbox", "smtp://mail.example:587?requireTLS=false"]) {
      expect(() => parseEnv({ SMTP_URL: bad })).toThrow(/SMTP_URL must look like/);
    }
    // The URL can hold a password: the error names the setting, not its value.
    expect(() => parseEnv({ SMTP_URL: "smtp://user:hunter2@mail.example/x" })).not.toThrow(/hunter2/);
    expect(() => parseEnv({ MAIL_FROM: "Padayon" })).toThrow(/MAIL_FROM/);
  });

  it("returns the auth settings when both are set", () => {
    const env = parseEnv({ BETTER_AUTH_SECRET: "s".repeat(32), BETTER_AUTH_URL: "http://localhost:3000" });

    expect(requireAuthSettings(env)).toEqual({ secret: "s".repeat(32), baseURL: "http://localhost:3000" });
  });
});

describe("requireRevenueCatSettings", () => {
  const KEY = "sk_live_example";
  const HOOK = "w".repeat(32);

  it("is off without a secret key, wherever it runs", () => {
    expect(requireRevenueCatSettings(parseEnv({}))).toBeUndefined();
    expect(requireRevenueCatSettings(parseEnv({ NODE_ENV: "production", REVENUECAT_ALLOW_TEST_STORE: "true" }))).toBeUndefined();
  });

  it("counts neither sandbox nor Test Store purchases unless told to", () => {
    expect(requireRevenueCatSettings(parseEnv({ REVENUECAT_SECRET_KEY: KEY }))).toMatchObject({
      allowSandbox: false,
      allowTestStore: false,
    });
    expect(
      requireRevenueCatSettings(
        parseEnv({ REVENUECAT_SECRET_KEY: KEY, REVENUECAT_ALLOW_SANDBOX: "true", REVENUECAT_ALLOW_TEST_STORE: "true" }),
      ),
    ).toMatchObject({ allowSandbox: true, allowTestStore: true });
    expect(() => parseEnv({ REVENUECAT_ALLOW_SANDBOX: "yes" })).toThrow(/REVENUECAT_ALLOW_SANDBOX/);
  });

  it("refuses Test Store purchases in production, where anyone could make one", () => {
    const env = parseEnv({
      NODE_ENV: "production",
      REVENUECAT_SECRET_KEY: KEY,
      REVENUECAT_WEBHOOK_AUTH: HOOK,
      REVENUECAT_ALLOW_TEST_STORE: "true",
    });

    expect(() => requireRevenueCatSettings(env)).toThrow(/REVENUECAT_ALLOW_TEST_STORE: refused in production/);
  });

  it("needs the webhook in production, so refunds and revoked purchases arrive", () => {
    expect(() => requireRevenueCatSettings(parseEnv({ NODE_ENV: "production", REVENUECAT_SECRET_KEY: KEY }))).toThrow(
      /REVENUECAT_WEBHOOK_AUTH: required in production/,
    );
    expect(
      requireRevenueCatSettings(
        parseEnv({ NODE_ENV: "production", REVENUECAT_SECRET_KEY: KEY, REVENUECAT_WEBHOOK_AUTH: HOOK, REVENUECAT_ALLOW_SANDBOX: "true" }),
      ),
    ).toMatchObject({ secretKey: KEY, webhookAuth: HOOK, allowSandbox: true, allowTestStore: false });
  });
});
