import { z } from "zod";

/**
 * Server-side configuration, validated on every access and failing closed
 * (contract §5 "Environment variables").
 *
 * - `local` and `ci` must point at a loopback Supabase stack.
 * - `staging` must point at exactly SUPABASE_EXPECTED_PROJECT_REF over HTTPS.
 * - `preview` may run without a data backend (fixture-only mode) and must
 *   never point at the staging project.
 * - `production` is refused: customer production is not provisioned.
 * - A secret or service-role key in the web runtime is refused outright.
 * - APP_ENV is required; there is no default. Empty values count as unset.
 * - On Vercel, the platform's own VERCEL_ENV must agree with APP_ENV: a
 *   preview deployment must declare APP_ENV=preview and carries no Supabase
 *   variables; the staging project's "production" deployment must declare
 *   APP_ENV=staging. A preview can therefore never run as staging, even if
 *   staging variables are copied into the Preview scope by mistake.
 * - APP_ENV=staging additionally REQUIRES VERCEL_ENV=production. Staging
 *   only runs as the Vercel staging project's production deployment, and
 *   this makes the guard fail closed if Vercel's system environment
 *   variables are not exposed to the deployment (or to a local run).
 */

export type AppEnv = "local" | "ci" | "preview" | "staging";

export type AppConfig =
  | {
      status: "ready";
      appEnv: AppEnv;
      baseUrl: string;
      dataMode: "synthetic";
      supabaseUrl: string;
      supabasePublishableKey: string;
    }
  | {
      status: "unconfigured";
      appEnv: AppEnv;
      baseUrl: string | null;
      reason: string;
    };

export class ConfigurationError extends Error {
  override name = "ConfigurationError";
}

const STAGING_HOST_PATTERN = /^([a-z0-9]{20})\.supabase\.co$/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

const rawSchema = z.object({
  APP_ENV: z.enum(["local", "ci", "preview", "staging", "production"], {
    error: "APP_ENV is required (local, ci, preview or staging)",
  }),
  APP_BASE_URL: z.url().optional(),
  APP_DATA_MODE: z.string().default("synthetic"),
  NEXT_PUBLIC_SUPABASE_URL: z.url().optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
  SUPABASE_EXPECTED_PROJECT_REF: z
    .string()
    .regex(/^[a-z0-9]{20}$/)
    .optional()
    .or(z.literal("").transform(() => undefined)),
  SUPABASE_SECRET_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  /** Set by Vercel on every deployment: production | preview | development. */
  VERCEL_ENV: z.enum(["production", "preview", "development"]).optional(),
});

/** Vercel (and some shells) can supply empty strings; treat them as unset. */
function withoutEmpty(env: RawEnv): RawEnv {
  return Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));
}

type RawEnv = Record<string, string | undefined>;

function looksPrivileged(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const parts = key.split(".");
  if (parts.length === 3 && parts[1]) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { role?: unknown };
      return payload.role === "service_role";
    } catch {
      return false;
    }
  }
  return false;
}

export function parseAppConfig(env: RawEnv): AppConfig {
  const parsed = rawSchema.safeParse(withoutEmpty(env));
  if (!parsed.success) {
    throw new ConfigurationError(
      `Invalid environment: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`,
    );
  }
  const e = parsed.data;

  if (e.APP_ENV === "production") {
    throw new ConfigurationError("APP_ENV=production is refused: customer production is not provisioned.");
  }
  if (e.SUPABASE_SECRET_KEY || e.SUPABASE_SERVICE_ROLE_KEY) {
    throw new ConfigurationError(
      "A Supabase secret/service-role key is present in the web runtime. Remove it: admin keys belong only to scripts/admin.ts.",
    );
  }
  if (e.APP_DATA_MODE !== "synthetic") {
    throw new ConfigurationError("APP_DATA_MODE must be 'synthetic' until the real-data gates are met.");
  }

  const appEnv: AppEnv = e.APP_ENV;
  const baseUrl = e.APP_BASE_URL ?? null;

  // Platform metadata must agree with the declared environment.
  if (e.VERCEL_ENV === "preview" && appEnv !== "preview") {
    throw new ConfigurationError(`A Vercel preview deployment must set APP_ENV=preview (got ${appEnv}).`);
  }
  if (e.VERCEL_ENV === "production" && appEnv !== "staging") {
    throw new ConfigurationError(`The staging project's production deployment must set APP_ENV=staging (got ${appEnv}).`);
  }
  if (appEnv === "staging" && e.VERCEL_ENV !== "production") {
    throw new ConfigurationError(
      "APP_ENV=staging requires VERCEL_ENV=production: enable Vercel's system environment variables for the project.",
    );
  }
  if (e.VERCEL_ENV === "preview" && (e.NEXT_PUBLIC_SUPABASE_URL || e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || e.SUPABASE_EXPECTED_PROJECT_REF)) {
    throw new ConfigurationError("Vercel preview deployments must not receive Supabase variables.");
  }

  if (!e.NEXT_PUBLIC_SUPABASE_URL || !e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    if (appEnv === "preview") {
      return { status: "unconfigured", appEnv, baseUrl, reason: "Preview deployments run without a data backend." };
    }
    throw new ConfigurationError("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY are required.");
  }
  if (!baseUrl) {
    throw new ConfigurationError("APP_BASE_URL is required.");
  }
  if (looksPrivileged(e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
    throw new ConfigurationError("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a privileged key. Use the publishable key.");
  }

  const url = new URL(e.NEXT_PUBLIC_SUPABASE_URL);
  const stagingMatch = STAGING_HOST_PATTERN.exec(url.hostname);

  switch (appEnv) {
    case "local":
    case "ci":
      if (!LOOPBACK_HOSTS.has(url.hostname)) {
        throw new ConfigurationError(`APP_ENV=${appEnv} must use a loopback Supabase stack, not ${url.hostname}.`);
      }
      break;
    case "staging":
      if (url.protocol !== "https:" || !stagingMatch) {
        throw new ConfigurationError("APP_ENV=staging requires https://<project-ref>.supabase.co.");
      }
      if (!e.SUPABASE_EXPECTED_PROJECT_REF || stagingMatch[1] !== e.SUPABASE_EXPECTED_PROJECT_REF) {
        throw new ConfigurationError("Supabase project ref does not match SUPABASE_EXPECTED_PROJECT_REF.");
      }
      if (new URL(baseUrl).protocol !== "https:") {
        throw new ConfigurationError("APP_BASE_URL must be https in staging.");
      }
      break;
    case "preview":
      if (!LOOPBACK_HOSTS.has(url.hostname)) {
        // Previews never receive staging (or any hosted) credentials.
        throw new ConfigurationError("Preview deployments must not connect to a hosted Supabase project.");
      }
      break;
  }

  return {
    status: "ready",
    appEnv,
    baseUrl: baseUrl.replace(/\/$/, ""),
    dataMode: "synthetic",
    supabaseUrl: e.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, ""),
    supabasePublishableKey: e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  };
}

let cached: AppConfig | undefined;

/** Validated configuration for the running server. Throws when misconfigured. */
export function getAppConfig(): AppConfig {
  // NEXT_PUBLIC_* values are inlined at build time; read them explicitly so
  // the bundler can substitute them.
  cached ??= parseAppConfig({
    APP_ENV: process.env.APP_ENV,
    APP_BASE_URL: process.env.APP_BASE_URL,
    APP_DATA_MODE: process.env.APP_DATA_MODE,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_EXPECTED_PROJECT_REF: process.env.SUPABASE_EXPECTED_PROJECT_REF,
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    VERCEL_ENV: process.env.VERCEL_ENV,
  });
  return cached;
}

export function requireReadyConfig(): Extract<AppConfig, { status: "ready" }> {
  const config = getAppConfig();
  if (config.status !== "ready") {
    throw new ConfigurationError(config.reason);
  }
  return config;
}
