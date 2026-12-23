import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { logger } from "../lib/logger.js";

/**
 * One pool per process. Created by `index.ts` at startup (and by integration
 * tests against their own database), never at import time, so importing a
 * module that uses the type doesn't need a live database.
 */
export function createDatabase(url: string) {
  const pool = new Pool({
    connectionString: url,
    max: 10,
    // Fail fast when Postgres is unreachable instead of hanging a request.
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  // When Postgres drops an idle connection (restart, failover, network blip), pg
  // emits "error" on the pool. Unhandled, that event kills the process; handled,
  // the pool discards the dead client and opens a fresh one on the next query.
  pool.on("error", (err) => logger.warn({ err }, "postgres: idle client error"));
  const db = drizzle({ client: pool });

  return {
    db,
    pool,
    /** Resolves when Postgres answers a trivial query; used by GET /ready. */
    ping: async () => {
      await db.execute(sql`select 1`);
    },
    close: () => pool.end(),
  };
}

export type Database = ReturnType<typeof createDatabase>["db"];

/** A transaction, as `db.transaction` hands it over. */
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** What a query can run on: the pool, or a transaction already open. */
export type Queryable = Database | Transaction;
