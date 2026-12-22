import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit only: `npm run db:generate` diffs src/db/schema against the last
 * migration and writes a new one; `npm run db:migrate` applies pending ones to
 * DATABASE_URL. Lives outside src so it isn't compiled into dist.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
});
