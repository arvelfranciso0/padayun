import { describe, expect, it } from "vitest";

import { createDatabase } from "../src/db/index.js";

describe("createDatabase", () => {
  it("survives Postgres dropping an idle connection instead of crashing the process", async () => {
    // The pool connects lazily, so this never touches the network.
    const database = createDatabase("postgresql://localhost:1/none");

    expect(() =>
      database.pool.emit("error", new Error("terminating connection due to administrator command")),
    ).not.toThrow();

    await database.close();
  });
});
