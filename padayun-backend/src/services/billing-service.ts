import { FREE_LIMITS } from "../billing/limits.js";
import { type RevenueCat, RevenueCatUnavailable } from "../billing/revenuecat.js";
import { HttpError } from "../lib/http-error.js";
import { logger } from "../lib/logger.js";
import type { EntitlementRepository, EntitlementRow } from "../repositories/entitlement-repository.js";

/** How soon after a check the app may ask for another, per student: a refresh is a call to RevenueCat. */
export const REFRESH_EVERY_MS = 5_000;

/** A RevenueCat webhook's event, the parts used here: who it is about. Its other fields aren't trusted. */
export type WebhookEvent = {
  id: string;
  type: string;
  app_user_id?: string | undefined;
  original_app_user_id?: string | undefined;
  aliases?: string[] | undefined;
  transferred_from?: string[] | undefined;
  transferred_to?: string[] | undefined;
};

export type SubscriptionStatus = {
  plan: "free" | "plus";
  /** The latest Plus, even one that has ended (`plan` says whether it is in force). Null: never had it. */
  plus: EntitlementRow | null;
  /** What the student holds now against the free limits. `max` null: no limit (Plus). */
  limits: { topics: { used: number; max: number | null }; pages: { used: number; max: number | null } };
  /** Whether this server can confirm a purchase. Without it the app doesn't offer one. */
  purchases: boolean;
};

const notSetUp = () =>
  new HttpError(503, "billing_not_set_up", "Subscriptions aren’t set up on this server yet. Nothing has been charged.");

const unavailable = () =>
  new HttpError(
    503,
    "billing_unavailable",
    "We couldn’t check your subscription just now. Anything you bought is safe: try again in a minute.",
  );

/**
 * Plus, from the server's side (CLAUDE.md §6, §8e): the app buys through the
 * store, RevenueCat tells this server, and only what this server stored
 * from RevenueCat's REST API decides what a student may do.
 */
export function createBillingService({
  entitlements,
  revenueCat,
  now = () => new Date(),
}: {
  entitlements: EntitlementRepository;
  /** Undefined when the server has no RevenueCat secret key: everyone is on Free, and nothing can be bought. */
  revenueCat?: RevenueCat;
  now?: () => Date;
}) {
  /** When each student's Plus was last fetched, in this process, for REFRESH_EVERY_MS. */
  const lastRefresh = new Map<string, number>();

  async function sync(userId: string) {
    if (!revenueCat) throw notSetUp();
    // Timed before asking, so a slower answer to an earlier question can't win (save drops it).
    const askedAt = now();
    const state = await revenueCat.plusFor(userId);
    await entitlements.save(userId, state, askedAt);
  }

  async function status(userId: string): Promise<SubscriptionStatus> {
    const [row, usage] = await Promise.all([entitlements.find(userId), entitlements.usage(userId)]);
    const plus = row !== undefined && (row.expiresAt === null || row.expiresAt > now());
    return {
      plan: plus ? "plus" : "free",
      plus: row ?? null,
      limits: {
        topics: { used: usage.topics, max: plus ? null : FREE_LIMITS.topics },
        pages: { used: usage.pages, max: plus ? null : FREE_LIMITS.pages },
      },
      purchases: revenueCat !== undefined,
    };
  }

  return {
    status,

    hasPlus: (userId: string) => entitlements.hasPlus(userId, now()),

    /**
     * Asks RevenueCat again, right after the app bought or restored Plus,
     * since the webhook may not have arrived yet. At most every few seconds
     * per student; inside that it answers with what is stored.
     */
    async refresh(userId: string): Promise<SubscriptionStatus> {
      if (!revenueCat) throw notSetUp();
      const last = lastRefresh.get(userId);
      if (last === undefined || now().getTime() - last >= REFRESH_EVERY_MS) {
        lastRefresh.set(userId, now().getTime());
        try {
          await sync(userId);
        } catch (err) {
          if (!(err instanceof RevenueCatUnavailable)) throw err;
          logger.warn({ err }, "billing: refreshing from RevenueCat failed");
          throw unavailable();
        }
      }
      return status(userId);
    },

    /**
     * A webhook from RevenueCat: something changed for these customers. The
     * event only says who; what they have is fetched again from RevenueCat,
     * so a forged or replayed event can at most cause a fetch. Ids that
     * aren't accounts here (anonymous ones, or deleted accounts) are skipped.
     * Throws when RevenueCat can't be reached, so the webhook answers with
     * an error and RevenueCat delivers it again later.
     */
    async onWebhook(event: WebhookEvent): Promise<{ synced: number }> {
      if (event.type === "TEST") return { synced: 0 };
      const named = [
        event.app_user_id,
        event.original_app_user_id,
        ...(event.aliases ?? []),
        ...(event.transferred_from ?? []),
        ...(event.transferred_to ?? []),
      ].filter((id): id is string => typeof id === "string" && id.length > 0);
      const users = await entitlements.existingUsers([...new Set(named)]);
      for (const userId of users) await sync(userId);
      return { synced: users.length };
    },
  };
}

export type BillingService = ReturnType<typeof createBillingService>;
