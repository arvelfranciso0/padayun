import { describe, expect, it } from "vitest";

import { serviceName } from "../src/lib/logger.js";

describe("serviceName", () => {
  it("labels the worker's logs by its entry file, built or not, on any platform", () => {
    expect(serviceName("/app/src/worker.ts")).toBe("padayun-worker");
    expect(serviceName("/app/dist/worker.js")).toBe("padayun-worker");
    expect(serviceName("C:\\Projects\\padayun\\padayun-backend\\src\\worker.ts")).toBe("padayun-worker");
  });

  it("labels everything else as the API, including the jobs module and tests", () => {
    expect(serviceName("/app/src/index.ts")).toBe("padayun-api");
    expect(serviceName("/app/src/jobs/worker.ts")).toBe("padayun-api");
    expect(serviceName(undefined)).toBe("padayun-api");
  });
});
