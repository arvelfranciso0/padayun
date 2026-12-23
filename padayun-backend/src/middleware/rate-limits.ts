import { fromNodeHeaders } from "better-auth/node";
import type { Request, RequestHandler, Response } from "express";
import { ipKeyGenerator, rateLimit, type RateLimitInfo } from "express-rate-limit";
import type { Redis } from "ioredis";
import { RedisStore, type RedisReply } from "rate-limit-redis";

import type { Auth } from "../auth/index.js";
import { HttpError } from "../lib/http-error.js";

/** The code every limit answers with, so the app can tell it from a quota (CLAUDE.md §7: two layers, never conflated). */
export const RATE_LIMITED = "rate_limited";

const MINUTE = 60_000;

/**
 * Abuse limits (CLAUDE.md §7, layer 1), per student when signed in and per
 * IP otherwise. Not the product quotas: those are billing's, and say so.
 *
 * - `api`: everything under /api but sign-in (Better Auth limits that itself,
 *   per IP, in auth/index.ts) and RevenueCat's webhook. Far above what the app
 *   sends, polling included; a script hammering the API meets it.
 * - `uploads`: starting an upload. Each one signs a storage URL and holds a row.
 * - `analysis`: asking for analysis, retries included. Every one costs money.
 */
export const RATE_LIMITS = {
  api: { windowMs: MINUTE, limit: 300 },
  uploads: { windowMs: 15 * MINUTE, limit: 40 },
  analysis: { windowMs: 60 * MINUTE, limit: 20 },
} as const;

export type RateLimitName = keyof typeof RATE_LIMITS;
export type RateLimitSettings = Record<RateLimitName, { windowMs: number; limit: number }>;

/** What each limit says when it is reached. `wait` is the human wait, like "3 minutes". */
const MESSAGES: Record<RateLimitName, (wait: string) => string> = {
  api: (wait) => `That’s a lot of requests in a short time. Wait ${wait} and try again.`,
  uploads: (wait) => `That’s a lot of uploads started in a short time. Try again in ${wait}.`,
  analysis: (wait) =>
    `That’s a lot of analyses asked for in a short time, and each one costs money to run. Try again in ${wait}.`,
};

/** "a minute", "4 minutes": how long until a limit lets the student back in. */
function waitFor(resetTime: Date | undefined, windowMs: number, now = Date.now()): string {
  const ms = resetTime ? resetTime.getTime() - now : windowMs;
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  return minutes === 1 ? "a minute" : `${minutes} minutes`;
}

/** The signed-in student if `identify` found one, otherwise the client's IP (IPv6 by its /56, so one host can't rotate addresses). */
function keyFor(req: Request, res: Response): string {
  const userId = res.locals.auth?.user.id;
  if (userId) return `user:${userId}`;
  return `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
}

/**
 * Looks up the session once, before the limits, so they can count per
 * student. Never refuses anything itself: requireAuth still guards each
 * route, and reuses what this found rather than asking again.
 */
export function identify(auth: Auth): RequestHandler {
  return async (req, res, next) => {
    const signedIn = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (signedIn) res.locals.auth = signedIn;
    res.locals.identified = true;
    next();
  };
}

/**
 * The three limiters. With Redis (the API always has it) the counts are shared
 * by every API instance and survive a restart; without it (tests) they are
 * kept in this process.
 *
 * If Redis stops answering, the API and upload limits let requests through
 * rather than take the app down with it; the analysis limit refuses, as
 * analysis can't be queued without Redis anyway, and it is the one that costs.
 */
export function createRateLimits({
  redis,
  settings = RATE_LIMITS,
  prefix = "rl:",
}: {
  redis?: Redis;
  settings?: RateLimitSettings;
  /** Redis key prefix; tests give each run its own. */
  prefix?: string;
} = {}): Record<RateLimitName, RequestHandler> {
  const make = (name: RateLimitName, passOnStoreError: boolean): RequestHandler => {
    const { windowMs, limit } = settings[name];
    return rateLimit({
      windowMs,
      limit,
      identifier: name,
      keyGenerator: keyFor,
      // RateLimit and RateLimit-Policy (IETF draft 8), and Retry-After once a limit is reached.
      standardHeaders: "draft-8",
      legacyHeaders: false,
      passOnStoreError,
      ...(redis && {
        store: new RedisStore({
          sendCommand: (command: string, ...args: string[]) => redis.call(command, ...args) as Promise<RedisReply>,
          prefix: `${prefix}${name}:`,
        }),
      }),
      handler: (req, _res, next) => {
        // express-rate-limit puts this request's count on `req.rateLimit`.
        const info = (req as Request & { rateLimit?: RateLimitInfo }).rateLimit;
        const message = MESSAGES[name](waitFor(info?.resetTime, windowMs));
        next(new HttpError(429, RATE_LIMITED, message));
      },
    });
  };
  return { api: make("api", true), uploads: make("uploads", true), analysis: make("analysis", false) };
}
