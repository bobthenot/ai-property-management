import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Readiness must never report "ready" for an incomplete schema (release item 1).
 * The probe is stubbed here; scripts/check-migrations.ts --runtime proves the real
 * database behaviour by resetting to a partial migration set.
 */

const ENV = {
  APP_ENV: "local",
  APP_BASE_URL: "http://localhost:3000",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_exampleexampleexample",
};

async function readinessWith(rpc: Response | Error, auth: Response = new Response("{}", { status: 200 })) {
  vi.resetModules();
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/auth/v1/health")) return auth;
      if (rpc instanceof Error) throw rpc;
      return rpc;
    }),
  );
  const { checkReadiness, EXPECTED_SCHEMA_VERSION } = await import("@/lib/readiness");
  return { result: await checkReadiness(500), EXPECTED_SCHEMA_VERSION };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("readiness", () => {
  it("is ready only when the probe returns the expected schema version", async () => {
    const { EXPECTED_SCHEMA_VERSION } = await readinessWith(new Response("{}"));
    const { result } = await readinessWith(
      new Response(JSON.stringify({ status: "ok", schema_version: EXPECTED_SCHEMA_VERSION }), { status: 200 }),
    );
    expect(result).toEqual({ status: "ready", checks: { configuration: "ok", auth: "ok", database: "ok", schema: "ok" } });
  });

  it("reports schema mismatch when the probe is missing (incomplete migration set)", async () => {
    const { result } = await readinessWith(new Response(JSON.stringify({ code: "PGRST202" }), { status: 404 }));
    expect(result).toMatchObject({ status: "not_ready", checks: { database: "ok", schema: "mismatch" } });
  });

  it("reports schema mismatch for an older or newer schema version", async () => {
    const { result } = await readinessWith(new Response(JSON.stringify({ status: "ok", schema_version: "2026-01-01.m0" })));
    expect(result).toMatchObject({ status: "not_ready", checks: { schema: "mismatch" } });
  });

  it("reports the database unreachable on network failure or server error", async () => {
    expect((await readinessWith(new Error("ECONNREFUSED"))).result).toMatchObject({
      status: "not_ready",
      checks: { database: "unreachable" },
    });
    expect((await readinessWith(new Response("", { status: 503 }))).result).toMatchObject({
      status: "not_ready",
      checks: { database: "unreachable" },
    });
  });

  it("is not ready when Auth does not answer", async () => {
    const { EXPECTED_SCHEMA_VERSION } = await readinessWith(new Response("{}"));
    const { result } = await readinessWith(
      new Response(JSON.stringify({ schema_version: EXPECTED_SCHEMA_VERSION })),
      new Response("", { status: 500 }),
    );
    expect(result).toMatchObject({ status: "not_ready", checks: { auth: "unreachable", schema: "ok" } });
  });
});
