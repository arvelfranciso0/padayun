import { createHmac } from "node:crypto";

import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { emailOTP } from "better-auth/plugins";
import { and, eq } from "drizzle-orm";

import type { Database } from "../db/index.js";
import * as schema from "../db/schema/index.js";
import { logger } from "../lib/logger.js";
import type { Mailer } from "../lib/mailer.js";
import type { Storage } from "../lib/storage.js";
import { userPrefix } from "../services/material-rules.js";
import { type AccountLimits, type CodeKind, createAccountLimits, type Held, PASSWORD_KINDS, waitFor } from "./account-limits.js";
import type { BreachCheck } from "./breached.js";
import { CODE_EXPIRES_IN_SECONDS, codeEmail, passwordChangedEmail } from "./emails.js";
import { authLog, reportAuthError } from "./log.js";
import { BETTER_AUTH_LENGTH, normalisePassword, type PasswordContext, passwordProblem } from "./password.js";
import { hashPassword, needsRehash, paddedHasher } from "./password-hash.js";

/** The app's URL scheme (app.json `scheme`). The Expo client sends it as the request's origin. */
export const APP_ORIGIN = "padayunmobile://";

/** Expo Go's scheme: a development build of the app opened in Expo Go sends exp://<host>:<port>. */
export const EXPO_GO_ORIGIN = "exp://";

/**
 * The client IP, as Express worked it out under `trust proxy`. The
 * `clientIp` middleware sets this header on every request, replacing anything
 * the client sent, and Better Auth rate-limits by it. Its default is
 * X-Forwarded-For, which any client can forge to dodge the limits.
 */
export const CLIENT_IP_HEADER = "x-padayun-client-ip";

export type AuthSettings = {
  secret: string;
  baseURL: string;
  /** Browser origins allowed to call auth: the same list as CORS_ORIGINS. */
  webOrigins: string[];
  /** Trust Expo Go (exp://). Development only: a release build is padayunmobile://. */
  trustExpoGo: boolean;
};

/**
 * Better Auth endpoints the app doesn't use. Each is a way in that nobody
 * tests, so they answer 404:
 * - sign-in by code: on an account whose email was never verified, it removes
 *   the password and signs the code-holder in. The app has no such screen.
 * - the link-based reset, verify and change-email flows: the app uses codes.
 * - the deprecated alias of request-password-reset.
 */
const DISABLED_PATHS = [
  "/sign-in/email-otp",
  "/forget-password/email-otp",
  "/request-password-reset",
  "/reset-password",
  "/verify-email",
  "/change-email",
  "/delete-user/callback",
  // Checks a password without counting wrong ones per account, and the app never calls it.
  "/verify-password",
];

/**
 * Paths whose body carries a new password, and the field Better Auth reads it
 * from. The names differ per endpoint; a wrong one here silently skips the
 * check, so auth.test.ts sends each through the real endpoint.
 *
 * verify-email isn't Better Auth's: Padayon requires the password there too.
 * See `claimPasswordOnVerify`.
 */
const NEW_PASSWORD_FIELD: Record<string, "password" | "newPassword"> = {
  "/sign-up/email": "password",
  "/change-password": "newPassword",
  "/email-otp/reset-password": "password",
  "/email-otp/verify-email": "password",
};

const VERIFY_EMAIL = "/email-otp/verify-email";
const SEND_CODE = "/email-otp/send-verification-otp";
const SIGN_IN = "/sign-in/email";
const CHANGE_PASSWORD = "/change-password";

/** The email-otp plugin's own wrong-code error, so a refusal here looks no different. */
const invalidCode = () => new APIError("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid OTP" });

/** Where an endpoint finds the address its code goes to (or came from). */
type AddressFrom = "email" | "newEmail" | "session";

/** Where an endpoint's code goes or comes from, and which kind it is ("by-type": its body's `type`). */
type CodeAt = { from: AddressFrom; kind: CodeKind | "by-type" };

/**
 * Endpoints that email a code, for the per-account send limit. Counted
 * whether or not an email actually goes out (unknown address, verified
 * address, taken email on sign-up): a limit that only some addresses hit
 * would tell an attacker which ones have accounts.
 */
const SENDS_CODE: Record<string, CodeAt> = {
  "/sign-up/email": { from: "email", kind: "verification" },
  "/send-verification-email": { from: "email", kind: "verification" },
  [SEND_CODE]: { from: "email", kind: "by-type" },
  "/email-otp/request-password-reset": { from: "email", kind: "reset" },
  // To the new address. The code it checks from the current one is below.
  "/email-otp/request-email-change": { from: "newEmail", kind: "email_change" },
};

/**
 * Endpoints that check a code or a password, for the per-account limit on
 * wrong ones. A password is counted against the address it's for whether
 * or not that address has an account, as codes are, so the limit can't be
 * used to learn which emails have one.
 */
const CHECKS_CODE: Record<string, CodeAt> = {
  [SIGN_IN]: { from: "email", kind: "password" },
  // The current password, from a signed-in session: its own streak, so failed
  // logins by someone else can't stop the owner changing it (account-limits.ts).
  [CHANGE_PASSWORD]: { from: "session", kind: "session_password" },
  "/delete-user": { from: "session", kind: "session_password" },
  "/email-otp/check-verification-otp": { from: "email", kind: "by-type" },
  [VERIFY_EMAIL]: { from: "email", kind: "verification" },
  "/email-otp/reset-password": { from: "email", kind: "reset" },
  // The current address's code, which is an email-verification code.
  "/email-otp/request-email-change": { from: "session", kind: "verification" },
  "/email-otp/change-email": { from: "newEmail", kind: "email_change" },
};

/**
 * A `type` in the body, as the kind of code it sends or checks. The other
 * types never reach a code: sign-in codes are switched off (refused below),
 * and the plugin refuses change-email on send-verification-otp; on
 * check-verification-otp those codes are filed under the user's id, which its
 * email check refuses. So they count nothing.
 */
const KIND_OF_TYPE = new Map<unknown, CodeKind>([
  ["email-verification", "verification"],
  ["forget-password", "reset"],
]);

/**
 * Endpoints that need a session. Without one they answer 401 whatever the
 * email, so they count nothing: otherwise anyone could name someone else's
 * address as `newEmail` and use up its limits.
 */
const NEEDS_SESSION = new Set(["/email-otp/request-email-change", "/email-otp/change-email", CHANGE_PASSWORD, "/delete-user"]);

/** Better Auth's answers to a code or password that didn't check out. Any other outcome gives the attempt back. */
const CODE_FAILURES = new Set(["INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS", "INVALID_EMAIL_OR_PASSWORD", "INVALID_PASSWORD"]);

const LIMITED: Record<Held["limit"], { code: string; message: (wait: string) => string }> = {
  send: {
    code: "TOO_MANY_CODES",
    message: (wait) =>
      `We've sent this email several codes in the last hour. Use the newest one, or ask again in ${wait}.`,
  },
  failure: {
    code: "TOO_MANY_WRONG_CODES",
    message: (wait) =>
      `That's several wrong codes in a row, so we've paused codes for this email to keep the account safe. ` +
      `Try again in ${wait}.`,
  },
};

/** Said the same whether or not the email has an account: the streak is counted for any address. */
const WRONG_PASSWORDS = {
  code: "TOO_MANY_WRONG_PASSWORDS",
  message: (wait: string) =>
    `That's several wrong passwords in a row, so we've paused logging in to this account to keep it safe. ` +
    `Try again in ${wait}, or reset your password by email now.`,
};

/** The current password, asked for by changing it or deleting the account. */
const WRONG_CURRENT_PASSWORDS = {
  code: "TOO_MANY_WRONG_PASSWORDS",
  message: (wait: string) =>
    `That's several wrong passwords in a row, so we've paused changing the password and deleting this account ` +
    `to keep it safe. Try again in ${wait}, or reset your password by email now.`,
};

/** What an auth hook is handed. */
type AuthContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/** Wrong-code attempts held by each request, until its after-hook knows whether the code was wrong. */
const heldFailures = new WeakMap<Request, Held[]>();

/**
 * Checks Better Auth doesn't make on its own, run before every auth endpoint.
 * Errors carry a stable `code` the app maps to copy.
 */
function guardFor(limits: AccountLimits, breached: BreachCheck) {
  return createAuthMiddleware(async (ctx) => {
    const body = (ctx.body ?? {}) as Record<string, unknown>;
    const session = NEEDS_SESSION.has(ctx.path) ? await getSessionFromCtx(ctx) : undefined;

    const field = NEW_PASSWORD_FIELD[ctx.path];
    if (field) {
      const password = body[field];
      if (typeof password !== "string" || password.length === 0) {
        throw new APIError("BAD_REQUEST", { code: "PASSWORD_REQUIRED", message: "Enter your password." });
      }
      const problem = passwordProblem(password, passwordContext(ctx.path, body, session?.user));
      if (problem) throw new APIError("BAD_REQUEST", { code: problem.code, message: problem.message });
      if (
        ctx.path === CHANGE_PASSWORD &&
        typeof body.currentPassword === "string" &&
        normalisePassword(body.currentPassword) === normalisePassword(password)
      ) {
        throw new APIError("BAD_REQUEST", {
          code: "SAME_PASSWORD",
          message: "That’s your current password. Choose a new one.",
        });
      }
      // Last, as it goes over the network. Unreachable answers undefined, and the password is allowed.
      if (await breached(password)) {
        throw new APIError("BAD_REQUEST", {
          code: "BREACHED_PASSWORD",
          message:
            "That password has turned up in a data breach elsewhere, so attackers will try it. Choose one you haven’t used before.",
        });
      }
      // Held for claimPasswordOnVerify, which runs once the code checks out.
      if (ctx.path === VERIFY_EMAIL && ctx.request) passwordToClaim.set(ctx.request, password);
    }

    // Without a password, Better Auth deletes the account for any session under a
    // day old: someone holding an unlocked phone could wipe it. The delete screen
    // already asks for the password, so require it.
    if (ctx.path === "/delete-user" && (typeof body.password !== "string" || body.password.length === 0)) {
      throw new APIError("BAD_REQUEST", {
        code: "PASSWORD_REQUIRED",
        message: "Enter your password to delete your account.",
      });
    }

    // Sign-in codes are switched off, so don't email one either.
    if (ctx.path === SEND_CODE && body.type === "sign-in") {
      throw new APIError("BAD_REQUEST", { code: "SIGN_IN_CODES_DISABLED", message: "Log in with your password." });
    }

    // Per-account limits, after the refusals above (which neither send nor
    // check a code) and before the answers below (which must count the same
    // as any other send or check, or they'd stand out).
    const counted = !NEEDS_SESSION.has(ctx.path) || session;
    const addressOf = (from: AddressFrom | undefined) => {
      const value = from === "session" ? session?.user.email : from && body[from];
      return typeof value === "string" ? value : undefined;
    };
    const counting = (at: CodeAt | undefined) => {
      const kind = at?.kind === "by-type" ? KIND_OF_TYPE.get(body.type) : at?.kind;
      const address = counted && addressOf(at?.from);
      return kind && address ? { kind, address } : undefined;
    };
    const wanted: { limit: Held["limit"]; kind: CodeKind; address: string }[] = [];
    const checked = counting(CHECKS_CODE[ctx.path]);
    if (checked) wanted.push({ limit: "failure", ...checked });
    const sent = counting(SENDS_CODE[ctx.path]);
    if (sent) wanted.push({ limit: "send", ...sent });

    const held: Held[] = [];
    for (const { limit, kind, address } of wanted) {
      const taken = limit === "send" ? await limits.takeSend(kind, address) : await limits.takeFailure(kind, address);
      if (!taken.ok) {
        await Promise.all(held.map((h) => limits.release(h)));
        const { code, message } =
          kind === "password" ? WRONG_PASSWORDS : kind === "session_password" ? WRONG_CURRENT_PASSWORDS : LIMITED[limit];
        throw new APIError(
          "TOO_MANY_REQUESTS",
          { code, message: message(waitFor(taken.retryAfterSeconds)) },
          { "Retry-After": String(taken.retryAfterSeconds) },
        );
      }
      held.push(taken.held);
    }
    // A check is counted as a failure now and given back once it passes
    // (releaseHeldFailures), so concurrent guesses can't all start under the limit.
    const failures = held.filter((h) => h.limit === "failure");
    if (failures.length > 0 && ctx.request) heldFailures.set(ctx.request, failures);

    const email = typeof body.email === "string" ? body.email.toLowerCase() : undefined;

    // verify-email signs you in. On an account that's already verified, that
    // would be logging in with only a code: refuse, exactly as a wrong code is
    // refused (and counted as one), so it can't be used to learn which emails
    // are verified.
    if (ctx.path === VERIFY_EMAIL && email) {
      const found = await ctx.context.internalAdapter.findUserByEmail(email);
      if (found?.user.emailVerified) throw invalidCode();
    }

    // A code to a verified address is only ever the first step of changing that
    // user's email, asked for from their own session. Anyone else gets the usual
    // answer and no email: codes can't be sprayed at other people's inboxes.
    if (ctx.path === SEND_CODE && body.type === "email-verification" && email) {
      const found = await ctx.context.internalAdapter.findUserByEmail(email);
      if (found?.user.emailVerified) {
        const signedIn = await getSessionFromCtx(ctx);
        if (signedIn?.user.id !== found.user.id) return ctx.json({ success: true });
      }
    }

    // A new password logs every other device out, whatever the request asked:
    // someone changing it may be locking out whoever learned the old one.
    if (ctx.path === CHANGE_PASSWORD) return { context: { body: { ...body, revokeOtherSessions: true } } };
  });
}

/**
 * What a new password mustn't be built from: the person's email, and on
 * sign-up and change-password, their name. A reset and verify-email use
 * the email in the body only, never the account behind it, so a refusal
 * there can't tell a stranger anything about whose account it is.
 */
function passwordContext(path: string, body: Record<string, unknown>, user: { email: string; name: string } | undefined): PasswordContext {
  const text = (v: unknown) => (typeof v === "string" ? v : undefined);
  if (path === CHANGE_PASSWORD) return { email: user?.email, name: user?.name };
  if (path === "/sign-up/email") return { email: text(body.email), name: text(body.name) };
  return { email: text(body.email) };
}

/**
 * After every auth endpoint: wrong codes and passwords are settled, and a
 * password changed or used to log in is followed up.
 */
function afterAuth(limits: AccountLimits, db: Database, mailer: Mailer) {
  return createAuthMiddleware(async (ctx) => {
    await settleHeldFailures(limits, ctx);
    const failed = isAPIError(ctx.context.returned);
    if (failed) return;
    const body = (ctx.body ?? {}) as Record<string, unknown>;

    // A login is the one moment the password is in hand: an account still on
    // an older hash (Better Auth's scrypt, or Argon2id with older settings) is
    // hashed again as it is now. Failing that only leaves the old hash, which
    // still works, so it's logged and the login goes ahead.
    const signedIn = ctx.context.newSession?.user.id;
    if (ctx.path === SIGN_IN && signedIn && typeof body.password === "string") {
      await rehashIfOld(db, signedIn, body.password).catch((err: unknown) => {
        logger.warn({ err }, "auth: upgrading a password hash failed; the old one still works");
      });
    }

    if (ctx.path === CHANGE_PASSWORD) {
      const email = ctx.context.session?.user.email;
      if (email) notifyPasswordChanged(mailer, email, "changed");
    }
  });
}

async function rehashIfOld(db: Database, userId: string, password: string) {
  const [row] = await db
    .select({ id: schema.account.id, password: schema.account.password })
    .from(schema.account)
    .where(and(eq(schema.account.userId, userId), eq(schema.account.providerId, "credential")))
    .limit(1);
  if (!row?.password || !needsRehash(row.password)) return;
  // Only if it's still the hash just checked: a password changed meanwhile wins.
  await db
    .update(schema.account)
    .set({ password: await hashPassword(password), updatedAt: new Date() })
    .where(and(eq(schema.account.id, row.id), eq(schema.account.password, row.password)));
}

/** Not awaited, like the code emails: a slow mail provider mustn't hold up the answer. */
function notifyPasswordChanged(mailer: Mailer, email: string, how: "changed" | "reset") {
  mailer.send(passwordChangedEmail(email, how)).catch((err: unknown) => {
    logger.error({ err, type: `password-${how}` }, "auth: sending a password-changed email failed");
  });
}

/**
 * After every auth endpoint, a check held as a wrong code is settled:
 * - wrong (or expired) code: it stays counted;
 * - right code: that kind's streak of wrong codes is cleared;
 * - refused for another reason before a code was compared: given back.
 * Failing to settle only over-counts, so it's logged rather than failing a
 * request that otherwise succeeded.
 */
async function settleHeldFailures(limits: AccountLimits, ctx: AuthContext) {
    const held = ctx.request && heldFailures.get(ctx.request);
    if (!held) return;
    heldFailures.delete(ctx.request!);

    const returned: unknown = ctx.context.returned;
    const failed = isAPIError(returned);
    const code = failed ? (returned.body as { code?: unknown } | undefined)?.code : undefined;
    if (typeof code === "string" && CODE_FAILURES.has(code)) return;

    try {
      await Promise.all(held.map((h) => (failed ? limits.release(h) : limits.clearFailures(h))));
    } catch (err) {
      logger.warn({ err }, "auth: settling a code attempt failed");
    }
}

/** The password sent with each verify-email request, until that request is done. */
const passwordToClaim = new WeakMap<Request, string>();

/**
 * Whoever proves the email chooses the password.
 *
 * Without this, someone could sign up first with your email and their own
 * password. Your later sign-up answers "check your email" (it can't say the
 * address is taken), you enter the code, and their password still opens what
 * is now your account. So verify-email carries the password the person typed
 * (the app has it from the sign-up or login screen), and the account's
 * password becomes that one, replacing whatever was set before the email was
 * proven. Any sessions go too.
 *
 * It runs as Better Auth's beforeEmailVerification: after the code is
 * checked, before the account is marked verified or a session is issued. If
 * anything here fails, it throws, and the account stays unverified with
 * nobody signed in: it fails closed. Change-email also passes through this
 * callback; it has no password to claim and is left alone.
 */
function claimPasswordOnVerify(db: Database) {
  return async (user: { id: string }, request?: Request) => {
    if (!request || !new URL(request.url).pathname.endsWith(VERIFY_EMAIL)) return;

    const password = passwordToClaim.get(request);
    if (!password) {
      throw new APIError("INTERNAL_SERVER_ERROR", {
        code: "VERIFY_FAILED",
        message: "Something went wrong on our side. Try again in a moment.",
      });
    }

    const hash = await hashPassword(password);
    await db.transaction(async (tx) => {
      await tx
        .update(schema.account)
        .set({ password: hash })
        .where(and(eq(schema.account.userId, user.id), eq(schema.account.providerId, "credential")));
      await tx.delete(schema.session).where(eq(schema.session.userId, user.id));
    });
  };
}

/**
 * Better Auth, wired to Padayon's rules. Built once at startup with the shared
 * database; tests build their own with a capturing mailer.
 *
 * Better Auth owns the `user`, `session`, `account`, `verification` and
 * `rate_limit` tables (src/db/schema/auth.ts) and session rotation
 * (CLAUDE.md §6). Passwords are hashed with Argon2id (password-hash.ts)
 * and checked against the policy in password.ts.
 */
export function createAuth({
  db,
  settings,
  mailer,
  storage,
  breached,
}: {
  db: Database;
  settings: AuthSettings;
  mailer: Mailer;
  /** Where the user's files are, so deleting the account removes them (§6). The CLI and some tests leave it out. */
  storage?: Storage;
  /** Whether a new password is known from breaches (breached.ts). */
  breached: BreachCheck;
}) {
  const limits = createAccountLimits(db, settings.secret);
  // Set once the instance below exists: a new code for an email, made and
  // stored the way a normal send makes it, but sent by us.
  let issueCode: (email: string) => Promise<string> = async () => {
    throw new Error("auth is still starting");
  };

  const auth = betterAuth({
    appName: "Padayon",
    secret: settings.secret,
    baseURL: settings.baseURL,
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    // Expo Go is listed here, not left to the Expo plugin. The plugin adds
    // exp:// after Better Auth has copied this list, so requests see it but
    // the step that emails a code after sign-up doesn't: that sign-up answered
    // 200 and the code was never sent ("Invalid origin" in the log).
    trustedOrigins: [APP_ORIGIN, ...(settings.trustExpoGo ? [EXPO_GO_ORIGIN] : []), ...settings.webOrigins],
    disabledPaths: DISABLED_PATHS,
    telemetry: { enabled: false },

    emailAndPassword: {
      enabled: true,
      // No session until the email is confirmed. This also makes sign-up answer
      // the same way whether or not the email is taken, so it can't be used to
      // find out who has an account.
      requireEmailVerification: true,
      // The policy proper is in the guard (password.ts); these only keep Better Auth's own length checks out of its way.
      minPasswordLength: BETTER_AUTH_LENGTH.min,
      maxPasswordLength: BETTER_AUTH_LENGTH.max,
      password: paddedHasher(),
      // A reset is what you do when you think someone else has your password.
      revokeSessionsOnPasswordReset: true,
      // Tell the owner, and end both streaks of wrong passwords: whoever reset it holds the inbox.
      onPasswordReset: async ({ user }) => {
        notifyPasswordChanged(mailer, user.email, "reset");
        await Promise.all(PASSWORD_KINDS.map((kind) => limits.clearStreak(kind, user.email))).catch((err: unknown) => {
          logger.warn({ err }, "auth: clearing wrong passwords after a reset failed");
        });
      },
      // Signing up again with an email that was never confirmed sends a new
      // code, as the first sign-up did. Without it, someone whose first code
      // never arrived waits for one that never comes. The code goes only to
      // that inbox, and the answer is the same as for a new email, so this
      // reveals nothing; the sign-up already counts against the send limit.
      // A confirmed email gets nothing: logging in or a reset is the way in.
      onExistingUserSignUp: async ({ user }) => {
        if (user.emailVerified) return;
        const otp = await issueCode(user.email);
        // Not awaited, as in sendVerificationOTP below.
        mailer.send(codeEmail(user.email, otp, "email-verification")).catch((err: unknown) => {
          logger.error({ err, type: "email-verification" }, "auth: sending a code failed");
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      // The verify screen goes straight on to creating a topic.
      autoSignInAfterVerification: true,
      beforeEmailVerification: claimPasswordOnVerify(db),
    },

    user: {
      additionalFields: {
        /** What Home greets you with ("Hello, Mika"). Optional; the app falls back to the first name. */
        preferredName: { type: "string", required: false, input: true },
      },
      // Deleting the user cascades to their topics and everything under them,
      // then their files go from storage (CLAUDE.md §6). Storage trouble is
      // logged, not thrown, since the account is gone either way; the nightly
      // sweep removes files left without a row.
      deleteUser: {
        enabled: true,
        afterDelete: async (user) => {
          await storage?.removeAll(userPrefix(user.id)).catch((err: unknown) => {
            logger.warn({ err }, "auth: removing a deleted account's files failed; the nightly sweep will retry");
          });
        },
      },
    },

    rateLimit: {
      // On in every environment, so it's tested the way it runs.
      enabled: true,
      // In Postgres, so limits hold across restarts and instances. Moves to
      // Redis with the job queue (CLAUDE.md §7).
      storage: "database",
      window: 60,
      max: 100,
      // Per IP. Generous enough for a campus behind one shared address, tight
      // enough to make password guessing slow. Code sends and checks have the
      // email-otp plugin's own limit (3 a minute) and 3 attempts per code, and
      // per-account limits across IPs and reissued codes (account-limits.ts).
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/change-password": { window: 60, max: 5 },
        "/delete-user": { window: 60, max: 5 },
      },
    },

    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      // Better Auth skips its origin and CSRF checks when NODE_ENV is "test"
      // unless this is set. Set it, so the tests run the checks production runs.
      disableOriginCheck: false,
    },

    logger: {
      level: "warn",
      // Better Auth passes its adapter's query errors here, outside the `err` key.
      log: authLog(logger),
    },
    onAPIError: { onError: reportAuthError(logger) },

    hooks: { before: guardFor(limits, breached), after: afterAuth(limits, db, mailer) },

    plugins: [
      expo(),
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_EXPIRES_IN_SECONDS,
        // Codes are stored as an HMAC keyed with the server secret. The plugin's
        // "hashed" is plain SHA-256, and with only a million 6-digit codes, a
        // leaked table would give up every live code at once. Keyed, the
        // database alone isn't enough. Rotating the secret voids live codes.
        storeOTP: { hash: async (otp) => createHmac("sha256", settings.secret).update(otp).digest("base64url") },
        // Codes never create accounts; only sign-up does.
        disableSignUp: true,
        // Sign-up and "verify your email" send a code, not a link.
        overrideDefaultEmailVerification: true,
        // Changing email takes a code from the current address and then one
        // from the new address. One code alone would let a stolen session move
        // the account to an attacker's email.
        changeEmail: { enabled: true, verifyCurrentEmail: true },
        sendVerificationOTP: async ({ email, otp, type }) => {
          // Not awaited: a slow mail provider would otherwise make responses
          // for real accounts measurably slower than for unknown emails.
          mailer.send(codeEmail(email, otp, type)).catch((err: unknown) => {
            logger.error({ err, type }, "auth: sending a code failed");
          });
        },
      }),
    ],
  });

  issueCode = (email) => auth.api.createVerificationOTP({ body: { email, type: "email-verification" } });
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
