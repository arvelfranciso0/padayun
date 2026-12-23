import { z } from "zod";

import { logger } from "../lib/logger.js";
import type { PlusState } from "../repositories/entitlement-repository.js";

const API = "https://api.revenuecat.com/v1";

/** How long a call to RevenueCat may take. A webhook is answered well inside its 60 seconds. */
const TIMEOUT_MS = 10_000;

/** RevenueCat couldn't be asked, or its answer couldn't be read. Nothing is stored. */
export class RevenueCatUnavailable extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "RevenueCatUnavailable";
  }
}

const date = z.string().datetime({ offset: true });

/** The parts of `GET /v1/subscribers/{id}` used here. Anything else in it is ignored. */
const SubscriberResponse = z.object({
  subscriber: z.object({
    entitlements: z.record(
      z.string(),
      z.object({
        expires_date: date.nullable(),
        grace_period_expires_date: date.nullable().optional(),
        product_identifier: z.string().min(1),
      }),
    ),
    subscriptions: z
      .record(
        z.string(),
        z.object({
          period_type: z.string().optional(),
          store: z.string().optional(),
          is_sandbox: z.boolean().optional(),
          unsubscribe_detected_at: date.nullable().optional(),
          billing_issues_detected_at: date.nullable().optional(),
        }),
      )
      .default({}),
    /** One-off purchases, by product: each purchase of it, oldest first. */
    non_subscriptions: z
      .record(z.string(), z.array(z.object({ store: z.string().optional(), is_sandbox: z.boolean().optional() })))
      .default({}),
    management_url: z.string().url().nullable().optional(),
  }),
});

const PERIOD_TYPES = new Set(["trial", "intro", "normal", "promotional", "prepaid"]);

/** The later of two ISO dates, as a Date. */
const later = (a: string, b: string | null | undefined) => new Date(Math.max(Date.parse(a), b ? Date.parse(b) : 0));

/**
 * Reads a customer's Plus from RevenueCat's REST API with the secret key
 * (server-side only, §6). This, not the app or a webhook body, is where an
 * entitlement comes from: RevenueCat recommends fetching after every webhook.
 *
 * Asking about an id RevenueCat hasn't seen creates that customer there, so
 * only ever ask about accounts that exist here.
 */
export function createRevenueCat({
  secretKey,
  entitlementId,
  allowSandbox = false,
  allowTestStore = false,
  fetch = globalThis.fetch,
}: {
  secretKey: string;
  /** The entitlement that is Plus, as named in the RevenueCat dashboard. */
  entitlementId: string;
  /** Store sandbox purchases count as Plus (TestFlight, store review). Off unless asked for. */
  allowSandbox?: boolean;
  /** RevenueCat Test Store purchases count as Plus. Anyone can make one: development only. */
  allowTestStore?: boolean;
  fetch?: typeof globalThis.fetch;
}) {
  return {
    /** The customer's Plus, ended or not; null if they have never had it. */
    async plusFor(appUserId: string): Promise<PlusState | null> {
      let res: Response;
      try {
        res = await fetch(`${API}/subscribers/${encodeURIComponent(appUserId)}`, {
          headers: { Authorization: `Bearer ${secretKey}`, Accept: "application/json" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err) {
        throw new RevenueCatUnavailable("RevenueCat couldn't be reached", { cause: err });
      }
      if (!res.ok) throw new RevenueCatUnavailable(`RevenueCat answered ${res.status}`);
      const parsed = SubscriberResponse.safeParse(await res.json().catch(() => undefined));
      if (!parsed.success) throw new RevenueCatUnavailable("RevenueCat's answer wasn't the expected shape", { cause: parsed.error });

      const { entitlements, subscriptions, non_subscriptions, management_url } = parsed.data.subscriber;
      const plus = entitlements[entitlementId];
      if (!plus) return null;
      const sub = subscriptions[plus.product_identifier];
      // Where Plus came from decides whether it counts, so a purchase whose
      // origin can't be read doesn't count (§6): fail closed, and say so.
      const purchase = sub ?? non_subscriptions[plus.product_identifier]?.at(-1);
      if (!purchase?.store) {
        logger.warn({ product: plus.product_identifier }, "billing: Plus without a readable purchase record, not counted");
        return null;
      }
      const store = purchase.store.toLowerCase();
      // Unsaid is taken as a test purchase.
      const sandbox = purchase.is_sandbox ?? true;
      // A purchase that cost nothing isn't Plus unless this server was told to let it be (§6).
      if (store === "test_store" ? !allowTestStore : sandbox && !allowSandbox) return null;
      const periodType = sub?.period_type?.toLowerCase() ?? "normal";
      return {
        productId: plus.product_identifier,
        periodType: PERIOD_TYPES.has(periodType) ? periodType : "normal",
        store,
        sandbox,
        expiresAt: plus.expires_date === null ? null : later(plus.expires_date, plus.grace_period_expires_date),
        willRenew: sub !== undefined && plus.expires_date !== null && !sub.unsubscribe_detected_at,
        billingIssue: Boolean(sub?.billing_issues_detected_at),
        managementUrl: management_url ?? null,
      };
    },
  };
}

export type RevenueCat = ReturnType<typeof createRevenueCat>;
