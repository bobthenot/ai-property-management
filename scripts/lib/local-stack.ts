import { execFileSync } from "node:child_process";

/**
 * Reads connection details of the LOCAL Supabase stack from the pinned CLI.
 * Refuses anything that is not a loopback address, so tests and local
 * scripts can never be pointed at a hosted project by accident.
 */
export interface LocalStack {
  apiUrl: string;
  publishableKey: string;
  secretKey: string;
  mailpitUrl: string | null;
  dbUrl: string;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function readLocalStack(): LocalStack {
  const raw = execFileSync("npx", ["supabase", "status", "-o", "json"], {
    encoding: "utf8",
    env: { ...process.env, DO_NOT_TRACK: "1", SUPABASE_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  const start = raw.indexOf("{");
  const status = JSON.parse(raw.slice(start)) as Record<string, string | undefined>;
  const apiUrl = status.API_URL;
  const publishableKey = status.PUBLISHABLE_KEY ?? status.ANON_KEY;
  const secretKey = status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;
  if (!apiUrl || !publishableKey || !secretKey || !status.DB_URL) {
    throw new Error("The local Supabase stack is not running. Start it with `npm run db:start`.");
  }
  if (!LOOPBACK.has(new URL(apiUrl).hostname)) {
    throw new Error(`Refusing to use a non-local Supabase API (${new URL(apiUrl).hostname}).`);
  }
  return {
    apiUrl,
    publishableKey,
    secretKey,
    mailpitUrl: status.MAILPIT_URL ?? status.INBUCKET_URL ?? null,
    dbUrl: status.DB_URL,
  };
}
