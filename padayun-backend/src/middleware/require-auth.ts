import { fromNodeHeaders } from "better-auth/node";
import type { RequestHandler, Response } from "express";

import type { Auth } from "../auth/index.js";
import { HttpError } from "../lib/http-error.js";

export type SignedIn = Auth["$Infer"]["Session"];

declare global {
  namespace Express {
    interface Locals {
      /** Set by requireAuth, or by identify ahead of the rate limits. */
      auth?: SignedIn;
      /** identify has looked the session up: `auth` is the answer, absent if signed out. */
      identified?: boolean;
    }
  }
}

/**
 * Lets a request through only with a valid session (the cookie the app sends),
 * and puts the user on `res.locals.auth`. Every route that touches a user's
 * data sits behind this, and every query it runs filters by that user's id:
 * the session says who you are, the query makes sure you only see yours
 * (CLAUDE.md §6, IDOR).
 */
export function requireAuth(auth: Auth): RequestHandler {
  return async (req, res, next) => {
    const signedIn = res.locals.identified
      ? res.locals.auth
      : await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!signedIn) {
      throw new HttpError(401, "unauthenticated", "Log in to continue.");
    }
    res.locals.auth = signedIn;
    next();
  };
}

/** The signed-in user, inside a route behind requireAuth. */
export function currentUser(res: Response): SignedIn["user"] {
  if (!res.locals.auth) {
    throw new Error("currentUser() called on a route without requireAuth");
  }
  return res.locals.auth.user;
}
