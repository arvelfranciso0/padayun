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
});

export type Env = z.infer<typeof EnvSchema>;

/** The database URL, or a startup error naming the missing setting. */
export function requireDatabaseUrl(config: Pick<Env, "DATABASE_URL">): string {
  if (!config.DATABASE_URL) {
    throw new Error("Invalid environment:\n  DATABASE_URL: required to start the server (see .env.example)");
  }
  return config.DATABASE_URL;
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
