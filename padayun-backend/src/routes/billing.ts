import { createHash, timingSafeEqual } from "node:crypto";

import { Router } from "express";
import { z } from "zod";

import type { Auth } from "../auth/index.js";
import { RevenueCatUnavailable } from "../billing/revenuecat.js";
import { HttpError } from "../lib/http-error.js";
import { logger } from "../lib/logger.js";
import { parseOr400 } from "../lib/validate.js";
import { currentUser, requireAuth } from "../middleware/require-auth.js";
import type { BillingService, SubscriptionStatus } from "../services/billing-service.js";

const id = z.string().max(200);

/** A RevenueCat webhook body: `{ api_version, event }`. Only who it names is read. */
const webhookBody = z.object({
  event: z.object({
    id: z.string().min(1).max(200),
    type: z.string().min(1).max(100),
    app_user_id: id.optional(),
    original_app_user_id: id.optional(),
    aliases: z.array(id).max(100).optional(),
    transferred_from: z.array(id).max(100).optional(),
    transferred_to: z.array(id).max(100).optional(),
  }),
});

/** Compares two strings in constant time, whatever their lengths. */
function sameSecret(given: string, expected: string): boolean {
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** The subscription as the app reads it. An explicit list, so a column added later isn't sent by accident. */
function statusJson(s: SubscriptionStatus) {
  return {
    plan: s.plan,
    plus: s.plus && {
      productId: s.plus.productId,
      periodType: s.plus.periodType,
      store: s.plus.store,
      sandbox: s.plus.sandbox,
      expiresAt: s.plus.expiresAt,
      willRenew: s.plus.willRenew,
      billingIssue: s.plus.billingIssue,
      managementUrl: s.plus.managementUrl,
    },
    limits: s.limits,
    purchases: s.purchases,
  };
}

/**
 * GET /api/subscription, POST /api/subscription/refresh, and RevenueCat's
 * webhook. `webhookAuth` is the Authorization value set on the webhook in
 * the RevenueCat dashboard; without it the webhook isn't mounted.
 */
export function billingRouter({ auth, billing, webhookAuth }: { auth: Auth; billing: BillingService; webhookAuth?: string }) {
  const router = Router();

  router.get("/api/subscription", requireAuth(auth), async (_req, res) => {
    res.json(statusJson(await billing.status(currentUser(res).id)));
  });

  router.post("/api/subscription/refresh", requireAuth(auth), async (_req, res) => {
    res.json(statusJson(await billing.refresh(currentUser(res).id)));
  });

  if (webhookAuth) {
    router.post("/api/billing/revenuecat", async (req, res) => {
      const given = req.get("authorization");
      if (!given || !sameSecret(given, webhookAuth)) {
        throw new HttpError(401, "unauthenticated", "This webhook needs RevenueCat's authorization header.");
      }
      const { event } = parseOr400(webhookBody, req.body);
      try {
        const { synced } = await billing.onWebhook(event);
        logger.info({ eventId: event.id, type: event.type, synced }, "billing: webhook handled");
      } catch (err) {
        if (!(err instanceof RevenueCatUnavailable)) throw err;
        // Not a 200, so RevenueCat delivers it again later (up to five times).
        logger.warn({ err, eventId: event.id }, "billing: webhook left for RevenueCat to retry");
        throw new HttpError(503, "billing_unavailable", "RevenueCat couldn't be reached. Send it again later.");
      }
      res.json({ ok: true });
    });
  }

  return router;
}
