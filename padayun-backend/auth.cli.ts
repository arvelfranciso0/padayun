import { noBreachCheck } from "./src/auth/breached.js";
import { createAuth } from "./src/auth/index.js";
import { createDatabase } from "./src/db/index.js";
import { logMailer } from "./src/lib/mailer.js";

/**
 * For the Better Auth CLI only, which needs an `auth` export to read the
 * config from. It never connects: the pool opens nothing until a query runs.
 *
 *   npx auth@1.7.31 generate --config ./auth.cli.ts --output ./src/db/schema/auth.ts
 *
 * then reshape the output to the schema conventions (snakeCase.table) and run
 * `npm run db:generate`. Lives outside src so it isn't built.
 */
export const auth = createAuth({
  db: createDatabase("postgresql://localhost/unused").db,
  settings: { secret: "cli-only-not-a-real-secret-0123456789", baseURL: "http://localhost:3000", webOrigins: [], trustExpoGo: false },
  mailer: logMailer,
  breached: noBreachCheck,
});
