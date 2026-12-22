import type { RequestHandler } from "express";

import { CLIENT_IP_HEADER } from "../auth/index.js";

/**
 * Hands Better Auth the client IP that Express worked out under `trust proxy`
 * (TRUST_PROXY), overwriting any header of that name the client sent. Better
 * Auth reads raw headers, and its default, X-Forwarded-For, is whatever the
 * client says: one spoofed header per request would dodge the login limits.
 */
export const clientIp: RequestHandler = (req, _res, next) => {
  if (req.ip) {
    req.headers[CLIENT_IP_HEADER] = req.ip;
  } else {
    delete req.headers[CLIENT_IP_HEADER];
  }
  next();
};
