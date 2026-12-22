import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { offlineAuth } from "./support.js";

const config = { CORS_ORIGINS: ["http://localhost:8081"], TRUST_PROXY: 0 };
const auth = offlineAuth();
const app = createApp({ config, checks: { database: async () => {} }, auth });

describe("GET /health", () => {
  it("answers ok with uptime and a timestamp", async () => {
    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ok" });
    expect(typeof res.body.uptime).toBe("number");
    expect(new Date(res.body.timestamp).toString()).not.toBe("Invalid Date");
  });

  it("tags the response with a request id", async () => {
    const res = await request(app).get("/health");

    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("GET /ready", () => {
  it("is ready when the database answers", async () => {
    const res = await request(app).get("/ready");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ready", checks: { database: "ok" } });
  });

  it("answers 503 when the database is down, without leaking why", async () => {
    const down = createApp({
      config,
      auth,
      checks: {
        database: async () => {
          throw new Error("connect ECONNREFUSED 10.0.0.5:5432 password=hunter2");
        },
      },
    });
    const res = await request(down).get("/ready");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "unavailable", checks: { database: "down" } });
    expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED|hunter2/);
  });

  it("checks storage too when uploads are on, and says which one is down", async () => {
    const down = createApp({
      config,
      auth,
      checks: {
        database: async () => {},
        storage: async () => {
          throw new Error("getaddrinfo ENOTFOUND s3");
        },
      },
    });
    const res = await request(down).get("/ready");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "unavailable", checks: { database: "ok", storage: "down" } });
  });
});

describe("security headers", () => {
  it("sets helmet's headers and hides the framework", async () => {
    const res = await request(app).get("/health");

    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("CORS", () => {
  it("allows a listed origin", async () => {
    const res = await request(app).get("/health").set("Origin", "http://localhost:8081");

    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:8081");
  });

  it("gives an unlisted origin no CORS headers, so the browser blocks it", async () => {
    const res = await request(app).get("/health").set("Origin", "https://evil.example");

    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("lets requests without an Origin through (the native app, health checks)", async () => {
    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
  });
});

describe("auth wiring", () => {
  it("refuses GET /api/me without a session, in the API's error shape", async () => {
    const res = await request(app).get("/api/me");

    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({ code: "unauthenticated", message: "Log in to continue." });
  });
});

describe("errors", () => {
  it("answers an unknown route with the JSON error shape", async () => {
    const res = await request(app).get("/nope");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: "not_found", message: "Nothing at GET /nope.", requestId: res.headers["x-request-id"] },
    });
  });

  it("rejects malformed JSON with a readable message, not a stack trace", async () => {
    const res = await request(app).post("/anything").set("Content-Type", "application/json").send("{not json");

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_json");
    expect(JSON.stringify(res.body)).not.toMatch(/at .+\.js/);
  });

  it("rejects a body over the 1mb limit", async () => {
    const res = await request(app)
      .post("/anything")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ text: "x".repeat(1_100_000) }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("body_too_large");
  });
});
