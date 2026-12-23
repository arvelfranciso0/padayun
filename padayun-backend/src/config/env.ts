import { z } from "zod";

/**
 * Every setting the server reads, validated once at startup. A bad or missing
 * value stops the process with a list of what's wrong, instead of failing
 * later on the first request that happens to need it.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /**
   * Browser origins allowed by CORS, comma-separated (e.g. the Expo web dev
   * server). Never `*`. The native app sends no Origin header and is unaffected.
   */
  CORS_ORIGINS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url({ message: "CORS_ORIGINS must be full origins like http://localhost:8081" }))),
  /**
   * How many proxies sit in front of the app (CLAUDE.md §6, §7). 0 when the
   * app is reached directly; 1 behind a single load balancer. Getting this
   * wrong makes every request look like it came from the proxy's IP.
   */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /** Postgres connection string. Required to run the server; unit tests don't connect. */
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, { message: "DATABASE_URL must start with postgresql://" })
    .optional(),
  /**
   * Redis, for the job queue (src/jobs). Required to run the API (it queues
   * analysis) and the worker (it runs it).
   */
  REDIS_URL: z
    .string()
    .regex(/^rediss?:\/\//, { message: "REDIS_URL must start with redis:// (or rediss:// for TLS)" })
    .optional(),
  /**
   * S3-compatible storage for uploaded materials (src/lib/storage.ts): RustFS
   * in docker-compose, R2 or S3 in production. The API and the worker
   * require them (uploads, and the nightly sweep); `requireStorageSettings`
   * names whatever is missing. Optional here so unit tests needn't set them.
   *
   * S3_ENDPOINT is where this server reaches storage (leave it out for AWS).
   * S3_PUBLIC_ENDPOINT is the address in the pre-signed URLs handed to the
   * app, when that differs: in compose the server uses http://s3:9000, which a
   * phone can't reach. A signed URL only works for the host it was signed for.
   */
  S3_ENDPOINT: z.url({ message: "S3_ENDPOINT must be a full URL like http://localhost:9000" }).optional(),
  S3_PUBLIC_ENDPOINT: z.url({ message: "S3_PUBLIC_ENDPOINT must be a full URL like http://localhost:9000" }).optional(),
  /** "auto" for R2; RustFS and MinIO accept any, conventionally us-east-1. */
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(3).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** Bucket in the path (http://host/bucket/key) rather than the hostname. RustFS and MinIO need it. */
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /**
   * Signs and encrypts sessions and codes. At least 32 characters; generate one
   * with `openssl rand -base64 32`. Changing it signs everyone out. Required to
   * start the server; unit tests pass their own.
   */
  /**
   * Refuse passwords known from breaches, checked against Have I Been
   * Pwned's Pwned Passwords by k-anonymity (src/auth/breached.ts): only 5
   * characters of the password's SHA-1 leave the server. "off" skips it,
   * for a server with no outbound internet. When the service can't be
   * reached the password is allowed, so an outage never blocks sign-up.
   */
  PWNED_PASSWORDS_CHECK: z.enum(["on", "off"]).default("on"),
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, { message: "BETTER_AUTH_SECRET must be at least 32 characters (openssl rand -base64 32)" })
    .optional(),
  /**
   * How emails are sent; without it the server won't start. "smtp" sends
   * through SMTP_URL. "log" writes them, codes included, to the server log:
   * an explicit opt-in for local development, refused in production.
   */
  MAILER: z.enum(["log", "smtp"]).optional(),
  /**
   * Where MAILER=smtp sends: smtp://user:password@host:587 (upgraded with
   * STARTTLS, which production requires) or smtps://user:password@host:465.
   * Percent-encode special characters in the password.
   */
  SMTP_URL: z
    .string()
    .regex(/^smtps?:\/\/[^/?#\s]+\/?$/, {
      message: "SMTP_URL must look like smtp://user:password@host:587 or smtps://user:password@host:465",
    })
    .refine((value) => URL.canParse(value), { message: "SMTP_URL is not a valid URL" })
    .optional(),
  /** The From header for MAILER=smtp, e.g. "Padayon <no-reply@padayon.app>". */
  MAIL_FROM: z.string().regex(/@/, { message: "MAIL_FROM must contain an email address" }).optional(),
  /**
   * The analysis pipeline (src/analysis), run by the worker only: the key
   * never reaches the API, and nothing in the app's bundle (§6). Without it
   * the worker still starts, and each analysis fails with a message saying
   * analysis isn't set up.
   */
  // Blank counts as unset: docker-compose blanks it for the API service.
  ANTHROPIC_API_KEY: z
    .string()
    .optional()
    .transform((key) => key?.trim() || undefined),
  /** The model analysis uses (§5). Model choice is the owner's call: change it here, not in code. */
  ANALYSIS_MODEL: z.string().min(1).default("claude-opus-5-5"),
  /** How hard the model thinks: the cost and depth lever (§5). Opus 5.5 defaults to medium. */
  ANALYSIS_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
  /**
   * The outbound budget guard (§7, layer 3), in US dollars a day at list
   * price. Past the per-user cap a student can't start another analysis
   * until tomorrow; past the overall cap analyses wait in the queue.
   */
  ANALYSIS_USER_DAILY_BUDGET_USD: z.coerce.number().positive().default(2),
  ANALYSIS_DAILY_BUDGET_USD: z.coerce.number().positive().default(25),
  /**
   * RevenueCat (CLAUDE.md §8e), API only. The secret key (sk_…) reads a
   * customer's Plus from RevenueCat's REST API; it never goes in the app.
   * Without it everyone is on Free and the app offers no purchase.
   */
  REVENUECAT_SECRET_KEY: z
    .string()
    .optional()
    .transform((key) => key?.trim() || undefined),
  /**
   * The Authorization header value set on the webhook in the RevenueCat
   * dashboard, which every webhook must carry. Long and random, like
   * `openssl rand -base64 32`. Without it (or the secret key) the webhook
   * isn't mounted, and Plus only updates when the app asks after a purchase.
   */
  REVENUECAT_WEBHOOK_AUTH: z
    .string()
    .optional()
    .transform((value) => value?.trim() || undefined)
    .refine((value) => value === undefined || value.length >= 32, {
      message: "REVENUECAT_WEBHOOK_AUTH must be at least 32 characters (openssl rand -base64 32)",
    }),
  /** The RevenueCat entitlement that is Plus, as named in its dashboard. */
  REVENUECAT_ENTITLEMENT: z.string().min(1).default("plus"),
  /**
   * Whether App Store and Play *sandbox* purchases count as Plus. They cost
   * nothing, and come from TestFlight testers and store reviewers. Off by
   * default; turn it on for a store review, or on a test server.
   */
  REVENUECAT_ALLOW_SANDBOX: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /**
   * Whether RevenueCat *Test Store* purchases count as Plus. That is what
   * Expo Go and the web build buy with, and its key ships in the app, so
   * anyone can make one: local development only, refused in production.
   */
  REVENUECAT_ALLOW_TEST_STORE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /** The API's public URL, e.g. http://localhost:3000. Required to start the server. */
  BETTER_AUTH_URL: z.url({ message: "BETTER_AUTH_URL must be a full URL like http://localhost:3000" }).optional(),
});

export type Env = z.infer<typeof EnvSchema>;

/** The auth settings, or a startup error naming every missing one. */
export function requireAuthSettings(config: Pick<Env, "BETTER_AUTH_SECRET" | "BETTER_AUTH_URL">) {
  const missing = (["BETTER_AUTH_SECRET", "BETTER_AUTH_URL"] as const).filter((key) => !config[key]);
  if (missing.length > 0) {
    const lines = missing.map((key) => `  ${key}: required to start the server (see .env.example)`);
    throw new Error(`Invalid environment:\n${lines.join("\n")}`);
  }
  return { secret: config.BETTER_AUTH_SECRET!, baseURL: config.BETTER_AUTH_URL! };
}

/** The database URL, or a startup error naming the missing setting. */
export function requireDatabaseUrl(config: Pick<Env, "DATABASE_URL">): string {
  if (!config.DATABASE_URL) {
    throw new Error("Invalid environment:\n  DATABASE_URL: required to start the server (see .env.example)");
  }
  return config.DATABASE_URL;
}

/** The storage settings, or a startup error naming every missing one. */
export function requireStorageSettings(
  config: Pick<
    Env,
    | "S3_ENDPOINT"
    | "S3_PUBLIC_ENDPOINT"
    | "S3_REGION"
    | "S3_BUCKET"
    | "S3_ACCESS_KEY_ID"
    | "S3_SECRET_ACCESS_KEY"
    | "S3_FORCE_PATH_STYLE"
  >,
) {
  const missing = (["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const).filter((key) => !config[key]);
  if (missing.length > 0) {
    const lines = missing.map((key) => `  ${key}: required for file storage (see .env.example)`);
    throw new Error(`Invalid environment:\n${lines.join("\n")}`);
  }
  return {
    endpoint: config.S3_ENDPOINT,
    publicEndpoint: config.S3_PUBLIC_ENDPOINT ?? config.S3_ENDPOINT,
    region: config.S3_REGION,
    bucket: config.S3_BUCKET!,
    accessKeyId: config.S3_ACCESS_KEY_ID!,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
  };
}

/**
 * RevenueCat, if it is set up: undefined without a secret key (everyone is
 * on Free). In production, refuses Test Store purchases counting as Plus,
 * and a secret key without the webhook: without it a refund or a revoked
 * purchase only reaches this server when the student next buys or restores.
 */
export function requireRevenueCatSettings(
  config: Pick<
    Env,
    | "NODE_ENV"
    | "REVENUECAT_SECRET_KEY"
    | "REVENUECAT_WEBHOOK_AUTH"
    | "REVENUECAT_ENTITLEMENT"
    | "REVENUECAT_ALLOW_SANDBOX"
    | "REVENUECAT_ALLOW_TEST_STORE"
  >,
) {
  if (config.REVENUECAT_SECRET_KEY === undefined) return undefined;
  if (config.NODE_ENV === "production") {
    const problems: string[] = [];
    if (config.REVENUECAT_ALLOW_TEST_STORE) {
      problems.push("  REVENUECAT_ALLOW_TEST_STORE: refused in production (anyone can make a Test Store purchase)");
    }
    if (!config.REVENUECAT_WEBHOOK_AUTH) {
      problems.push("  REVENUECAT_WEBHOOK_AUTH: required in production alongside REVENUECAT_SECRET_KEY (see .env.example)");
    }
    if (problems.length > 0) throw new Error(`Invalid environment:\n${problems.join("\n")}`);
  }
  return {
    secretKey: config.REVENUECAT_SECRET_KEY,
    webhookAuth: config.REVENUECAT_WEBHOOK_AUTH,
    entitlementId: config.REVENUECAT_ENTITLEMENT,
    allowSandbox: config.REVENUECAT_ALLOW_SANDBOX,
    allowTestStore: config.REVENUECAT_ALLOW_TEST_STORE,
  };
}

/** The Redis URL, or a startup error naming the missing setting. */
export function requireRedisUrl(config: Pick<Env, "REDIS_URL">): string {
  if (!config.REDIS_URL) {
    throw new Error("Invalid environment:\n  REDIS_URL: required to start the API and the worker (see .env.example)");
  }
  return config.REDIS_URL;
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid environment:\n${problems.join("\n")}`);
  }
  return result.data;
}

export const env = parseEnv(process.env);
