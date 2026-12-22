import { Router } from "express";

import type { Auth } from "../auth/index.js";
import { currentUser, requireAuth } from "../middleware/require-auth.js";

/**
 * GET /api/me: who is signed in, for Home's greeting and the Account screen.
 * An explicit list of fields, so a column added to `user` later isn't sent by
 * accident.
 */
export function meRouter(auth: Auth) {
  const router = Router();

  router.get("/api/me", requireAuth(auth), (_req, res) => {
    const user = currentUser(res);
    res.json({
      user: {
        id: user.id,
        name: user.name,
        preferredName: user.preferredName ?? null,
        email: user.email,
        emailVerified: user.emailVerified,
        image: user.image ?? null,
        createdAt: user.createdAt,
      },
    });
  });

  return router;
}
