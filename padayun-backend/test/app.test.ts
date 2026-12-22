import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";

const app = createApp({ CORS_ORIGINS: ["http://localhost:8081"], TRUST_PROXY: 0 });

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
