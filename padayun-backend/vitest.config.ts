import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // Resets and migrates TEST_DATABASE_URL once, before any file runs.
    globalSetup: ["test/global-setup.ts"],
    // The database files share one database and clear tables between tests;
    // run files one at a time so they can't clear each other's rows.
    fileParallelism: false,
  },
});
