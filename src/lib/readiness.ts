import "server-only";

import { getAppConfig } from "@/lib/env";

/**
 * Readiness (review item D), distinct from liveness (/api/v1/health).
 * Proves, with the PUBLISHABLE key only, that Supabase Auth answers and
 * that PostgREST reaches the database with the expected schema contract
 * (public.platform_readiness). Touches no records and needs no privileged
 * credential. Outcomes are coarse labels; error text never leaves the server.
 */

/** Must match the version string returned by public.platform_readiness(). */
export const EXPECTED_SCHEMA_VERSION = "2026-12-03.m1-maintenance-contacts";

type Check = "ok" | "unreachable" | "mismatch" | "not_configured" | "error";

export interface Readiness {
  status: "ready" | "not_ready";
  checks: { configuration: Check; auth?: Check; database?: Check; schema?: Check };
}

async function probe(url: string, init: RequestInit, timeoutMs: number): Promise<Response | null> {
  try {
    return await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return null;
  }
}

export async function checkReadiness(timeoutMs = 3000): Promise<Readiness> {
  let config;
  try {
    config = getAppConfig();
  } catch {
    return { status: "not_ready", checks: { configuration: "error" } };
  }
  if (config.status !== "ready") return { status: "not_ready", checks: { configuration: "not_configured" } };

  const headers = { apikey: config.supabasePublishableKey };
  const [auth, rpc] = await Promise.all([
    probe(`${config.supabaseUrl}/auth/v1/health`, { headers }, timeoutMs),
    probe(
      `${config.supabaseUrl}/rest/v1/rpc/platform_readiness`,
      { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}" },
      timeoutMs,
    ),
  ]);

  const authCheck: Check = auth?.ok ? "ok" : "unreachable";
  let database: Check = "unreachable";
  let schema: Check = "unreachable";
  if (rpc?.ok) {
    database = "ok";
    const body = (await rpc.json().catch(() => null)) as { schema_version?: unknown } | null;
    schema = body?.schema_version === EXPECTED_SCHEMA_VERSION ? "ok" : "mismatch";
  } else if (rpc && rpc.status === 404) {
    // Reached PostgREST, but the probe function is missing: migrations not applied.
    database = "ok";
    schema = "mismatch";
  }

  const ready = authCheck === "ok" && database === "ok" && schema === "ok";
  return { status: ready ? "ready" : "not_ready", checks: { configuration: "ok", auth: authCheck, database, schema } };
}
