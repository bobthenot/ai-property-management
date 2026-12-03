/**
 * Regression check for the readiness schema marker (release item 1).
 *
 * The marker public.platform_readiness() must live in the NEWEST migration,
 * so an incomplete migration sequence can never report "ready":
 *   1. static: only the last migration file creates it, and its version
 *      string matches EXPECTED_SCHEMA_VERSION in src/lib/readiness.ts;
 *   2. runtime (local stack only): reset to the second-to-last migration and
 *      confirm the probe is unreachable through the Data API (what
 *      /api/v1/ready sees, so it reports schema "mismatch"); then reset fully
 *      and confirm it answers with the expected version.
 * Leaves the local database fully migrated and seeded.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

import { readLocalStack } from "./lib/local-stack";

function fail(message: string): never {
  console.error(`check-schema-marker: FAIL — ${message}`);
  process.exit(1);
}

const dir = "supabase/migrations";
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const last = files.at(-1);
const previous = files.at(-2);
if (!last || !previous) fail("expected at least two migrations");

const creators = files.filter((f) => /create (or replace )?function public\.platform_readiness\(/i.test(readFileSync(`${dir}/${f}`, "utf8")));
if (creators.length !== 1 || creators[0] !== last) {
  fail(`platform_readiness must be created only in the newest migration (${last}); found in: ${creators.join(", ") || "none"}`);
}
const declared = /'schema_version',\s*'([^']+)'/.exec(readFileSync(`${dir}/${last}`, "utf8"))?.[1];
const expected = /EXPECTED_SCHEMA_VERSION = "([^"]+)"/.exec(readFileSync("src/lib/readiness.ts", "utf8"))?.[1];
if (!declared || declared !== expected) fail(`schema version mismatch: migration ${declared} vs app ${expected}`);
console.info(`static: marker only in ${last}, version ${declared} matches the app`);

const env = { ...process.env, DO_NOT_TRACK: "1", SUPABASE_TELEMETRY_DISABLED: "1" };
const reset = (args: string[]) => execFileSync("npx", ["supabase", "db", "reset", ...args], { env, stdio: "ignore" });

async function probe(): Promise<{ status: number; version: unknown }> {
  const stack = readLocalStack();
  // PostgREST reloads its schema cache after a reset; allow it a moment.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const res = await fetch(`${stack.apiUrl}/rest/v1/rpc/platform_readiness`, {
      method: "POST",
      headers: { apikey: stack.publishableKey, "Content-Type": "application/json" },
      body: "{}",
    }).catch(() => null);
    if (res && res.status !== 502 && res.status !== 503) {
      const body = (await res.json().catch(() => null)) as { schema_version?: unknown } | null;
      return { status: res.status, version: body?.schema_version };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { status: 0, version: undefined };
}

async function main() {
  const partialVersion = previous!.split("_")[0]!;
  reset(["--version", partialVersion]);
  const partial = await probe();
  if (partial.status !== 404) fail(`with migrations up to ${partialVersion} the probe answered ${partial.status} (expected 404)`);
  console.info(`runtime: migrations up to ${partialVersion} -> probe absent (404), readiness would report schema mismatch`);

  reset([]);
  const full = await probe();
  if (full.status !== 200 || full.version !== expected) fail(`fully migrated probe answered ${full.status} ${String(full.version)}`);
  console.info(`runtime: all ${files.length} migrations -> probe answers ${String(full.version)}`);
}

main().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
