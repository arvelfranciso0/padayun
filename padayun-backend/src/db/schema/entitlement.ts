import { sql } from "drizzle-orm";
import { boolean, check, snakeCase, text, timestamp } from "drizzle-orm/pg-core";

import { user } from "./auth.js";

/**
 * A user's Plus, as RevenueCat last reported it (CLAUDE.md §8e): the server
 * is the only authority on it (§6), and it is only ever written from
 * RevenueCat's own REST API, never from what the app or a webhook body claims.
 *
 * No row: never had Plus. A row whose `expiresAt` has passed: had it, and it
 * ended. A null `expiresAt` never ends (a lifetime grant).
 */
export const entitlement = snakeCase.table(
  "entitlement",
  {
    userId: text()
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The store product behind it, e.g. the monthly plan. */
    productId: text().notNull(),
    /** RevenueCat's period type: trial, intro, normal, promotional or prepaid. */
    periodType: text().notNull(),
    /** Where it was bought: app_store, play_store, test_store, promotional… */
    store: text().notNull(),
    /** A store sandbox purchase. Stored only when REVENUECAT_ALLOW_SANDBOX lets it count. */
    sandbox: boolean().notNull(),
    /** When Plus ends, grace period included. Null: it doesn't. */
    expiresAt: timestamp({ withTimezone: true }),
    /** False once the user has turned renewal off: Plus runs to `expiresAt`, then stops. */
    willRenew: boolean().notNull(),
    /** The store couldn't take the latest payment. Plus continues through any grace period. */
    billingIssue: boolean().notNull(),
    /** Where the user manages or cancels it, from RevenueCat. */
    managementUrl: text(),
    syncedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    check(
      "entitlement_period_type",
      sql`${t.periodType} in ('trial', 'intro', 'normal', 'promotional', 'prepaid')`,
    ),
  ],
);

/**
 * When each user's Plus was last asked of RevenueCat, kept whatever the answer
 * (a "no Plus" answer leaves no entitlement row to date). A webhook and a
 * refresh can ask at once and finish in either order: only an answer to a
 * later question than the one stored may be written, so an older answer
 * can't put back Plus that a newer one removed, or the reverse.
 */
export const entitlementCheck = snakeCase.table("entitlement_check", {
  userId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** When the question that was last written was asked: before RevenueCat answered. */
  askedAt: timestamp({ withTimezone: true }).notNull(),
});
