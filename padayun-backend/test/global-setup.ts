import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";

import { createDatabase } from "../src/db/index.js";

/**
 * Once per `npm test`: wipe TEST_DATABASE_URL and apply the real migrations.
 * Does nothing without it (the database tests skip themselves).
 */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;

  // This drops every table. Refuse anything that isn't clearly a test database.
  const name = new URL(url).pathname.slice(1);
  if (!/test/i.test(name)) {
    throw new Error(`TEST_DATABASE_URL must point at a database with "test" in its name, got "${name}"`);
  }

  const database = createDatabase(url);
  try {
    await database.db.execute(sql`drop schema if exists public cascade`);
    await database.db.execute(sql`drop schema if exists drizzle cascade`);
    await database.db.execute(sql`create schema public`);
    await migrate(database.db, { migrationsFolder: "./drizzle" });
  } finally {
    await database.close();
  }
}
