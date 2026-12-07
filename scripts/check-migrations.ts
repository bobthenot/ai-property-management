/**
 * Migration history and upgrade-path check (replaces check-schema-marker.ts).
 *
 *   npm run db:check-migrations            static rules only (no database)
 *   npm run db:check-migrations -- --runtime   also exercises the LOCAL stack
 *
 * Static (scripts/lib/migration-rules.ts): released migrations are
 * byte-for-byte unchanged, history is append-only, historical readiness
 * versions may remain, and only the newest migration reports the version the
 * application expects.
 *
 * Runtime (local Supabase stack only; refuses non-loopback URLs):
 *  1. Fresh install: reset with every migration; the probe reports the
 *     expected version; capture the schema.
 *  2. Incomplete sequence: reset up to the second-to-last migration; the probe
 *     must NOT report the expected version (readiness says "mismatch").
 *  3. Upgrade from the exact released state: reset to the last released
 *     migration; the probe reports that release's version; load a populated
 *     synthetic workspace (tests/fixtures/db/m1-populated-workspace.sql)
 *     through the released commands; apply the remaining migrations
 *     incrementally (`supabase migration up`); the probe reports the expected
 *     version, every fixture row is unchanged, and the upgraded schema is
 *     identical to the fresh install.
 * Leaves the database in the UPGRADED state (fixture + seed), so CI can run
 * the pgTAP suite against it before resetting. Never touches a hosted project.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import pg from "pg";

import { readLocalStack } from "./lib/local-stack";
import { checkAgainstBase, checkMigrationHistory, versionAt, type MigrationFile, type ReleaseManifest } from "./lib/migration-rules";

const DIR = "supabase/migrations";

function fail(message: string): never {
  console.error(`check-migrations: FAIL — ${message}`);
  process.exit(1);
}

const names = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const raw = new Map(names.map((n) => [n, readFileSync(`${DIR}/${n}`)]));
const files: MigrationFile[] = names.map((n) => ({ name: n, content: raw.get(n)!.toString("utf8") }));
const manifest = JSON.parse(readFileSync("supabase/released-migrations.json", "utf8")) as ReleaseManifest;
const expected = /EXPECTED_SCHEMA_VERSION = "([^"]+)"/.exec(readFileSync("src/lib/readiness.ts", "utf8"))?.[1];
if (!expected) fail("EXPECTED_SCHEMA_VERSION not found in src/lib/readiness.ts");

const errors = checkMigrationHistory(files, manifest, expected, raw);
if (errors.length) fail(`\n  - ${errors.join("\n  - ")}`);
// --base <ref>: compare with the base branch (CI on pull requests).
const baseAt = process.argv.indexOf("--base");
if (baseAt > 0) {
  const ref = process.argv[baseAt + 1];
  if (!ref) fail("--base needs a git ref");
  const git = (args: string[]) => execFileSync("git", args, { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  const baseNames = git(["ls-tree", "--name-only", `${ref}:${DIR}`]).toString("utf8").split("\n").filter((n) => n.endsWith(".sql"));
  const baseFiles = new Map(baseNames.map((n) => [n, git(["show", `${ref}:${DIR}/${n}`])]));
  let baseManifest: ReleaseManifest | null = null;
  try {
    baseManifest = JSON.parse(git(["show", `${ref}:supabase/released-migrations.json`]).toString("utf8")) as ReleaseManifest;
  } catch {
    baseManifest = null; // the base branch predates the manifest
  }
  const baseErrors = checkAgainstBase({ files: baseFiles, manifest: baseManifest }, { files: raw, manifest });
  if (baseErrors.length) fail(`\n  - ${baseErrors.join("\n  - ")}`);
  console.info(`base ${ref}: ${baseFiles.size} migrations unchanged; release manifest only appended`);
}

const releasedCount = manifest.releases.reduce((n, r) => n + r.migrations.length, 0);
console.info(`static: ${names.length} migrations; ${releasedCount} released and unchanged; newest ${names.at(-1)} reports ${expected}`);

if (!process.argv.includes("--runtime")) process.exit(0);

const env = { ...process.env, DO_NOT_TRACK: "1", SUPABASE_TELEMETRY_DISABLED: "1" };
const supabase = (args: string[]) => execFileSync("npx", ["supabase", ...args], { env, stdio: "ignore" });
// The CLI honours SUPABASE_WORKDIR (a separate, disposable stack); read the project id from the same config it uses.
const configPath = join(process.env.SUPABASE_WORKDIR ?? ".", "supabase", "config.jsonc");
const projectId = /"project_id":\s*"([^"]+)"/.exec(readFileSync(configPath, "utf8"))?.[1] ?? "property-os";

async function probe(): Promise<{ status: number; version: unknown }> {
  const stack = readLocalStack();
  for (let attempt = 0; attempt < 30; attempt += 1) {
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

/** Schema of the application schemas plus storage buckets and policies, normalised for comparison. */
function schemaSnapshot(): string {
  const dump = execFileSync(
    "docker",
    ["exec", `supabase_db_${projectId}`, "pg_dump", "-U", "postgres", "--schema-only", "--no-comments", "-n", "public", "-n", "private", "postgres"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return dump
    .split("\n")
    .filter((l) => !l.startsWith("--") && !l.startsWith("\\restrict") && !l.startsWith("\\unrestrict") && l.trim() !== "")
    .join("\n");
}

async function query<T extends pg.QueryResultRow>(sql: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: readLocalStack().dbUrl });
  await client.connect();
  try {
    return (await client.query<T>(sql)).rows;
  } finally {
    await client.end();
  }
}

const storageSnapshot = async () =>
  JSON.stringify(
    await query(`select (select json_agg(b order by b.id) from (select id, public, file_size_limit, allowed_mime_types from storage.buckets) b) as buckets,
                        (select json_agg(p order by p.policyname) from (select policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'storage') p) as policies`),
  );

/**
 * A content hash of every fixture-workspace row in the M1 tables, per table.
 * Rows are hashed as JSON without null fields, so a later migration that adds
 * a nullable column (left NULL on existing rows, e.g. properties.locale)
 * does not count as a change, while any changed or removed value still does.
 */
const FIXTURE_WS = "(select id from public.workspaces where slug = 'upgrade-fixture')";
const M1_TABLES = [
  "workspaces:id", "workspace_memberships:workspace_id", "properties:workspace_id", "authority_versions:workspace_id",
  "parties:workspace_id", "property_parties:workspace_id", "spaces:workspace_id", "assets:workspace_id",
  "audit_events:workspace_id",
];
async function fixtureFingerprint(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const spec of M1_TABLES) {
    const [table, col] = spec.split(":") as [string, string];
    const rows = await query<{ n: string; h: string | null }>(
      `select count(*)::text as n, md5(string_agg(jsonb_strip_nulls(to_jsonb(t))::text, '|' order by t.id)) as h from public.${table} t where t.${col} = ${FIXTURE_WS}`,
    );
    out[table] = `${rows[0]!.n}:${rows[0]!.h}`;
  }
  const ev = await query<{ n: string }>(`select count(*)::text as n from private.domain_events where workspace_id = ${FIXTURE_WS}`);
  const ob = await query<{ n: string }>(`select count(*)::text as n from private.outbox o join private.domain_events e on e.id = o.event_id where e.workspace_id = ${FIXTURE_WS}`);
  out["private.domain_events"] = ev[0]!.n;
  out["private.outbox"] = ob[0]!.n;
  return out;
}

/** The consolidated candidate (PR #19), the base the Phase 2 migrations upgrade. */
const CONSOLIDATED_POINT = "20261204010000_consolidated_platform.sql";

async function main() {
  const last = names.at(-1)!;
  const previous = names.at(-2)!;
  // The populated-upgrade check starts from M1: its fixture is M1-shaped
  // (tests/fixtures/db/m1-populated-workspace.sql). Later releases are covered
  // by the static hash check and the consolidated upgrade below.
  const release = manifest.releases.find((r) => r.name === "M1") ?? manifest.releases[0]!;
  const releasePoint = release.migrations.at(-1)!.file;
  const stamp = (f: string) => f.split("_")[0]!;

  // 1. Fresh install.
  supabase(["db", "reset"]);
  const fresh = await probe();
  if (fresh.status !== 200 || fresh.version !== expected) fail(`fresh install probe answered ${fresh.status} ${String(fresh.version)}`);
  const freshSchema = schemaSnapshot();
  if (!freshSchema.includes("CREATE TABLE public.workspaces")) fail("schema snapshot looks empty");
  const freshStorage = await storageSnapshot();
  console.info(`fresh: ${names.length} migrations -> probe reports ${expected}`);

  // 2. Incomplete sequence.
  supabase(["db", "reset", "--version", stamp(previous)]);
  const partial = await probe();
  if (partial.status === 200 && partial.version === expected) fail(`stopping before ${last} still reports ${expected}`);
  const historical = versionAt(files, previous);
  if ((historical === null && partial.status !== 404) || (historical !== null && partial.version !== historical)) {
    fail(`up to ${previous} the probe answered ${partial.status} ${String(partial.version)}; expected ${historical ?? "404"}`);
  }
  console.info(`incomplete: up to ${previous} -> probe reports ${String(partial.version ?? partial.status)} (readiness: schema mismatch)`);

  // 3. Upgrade from the exact released state, with a populated workspace.
  supabase(["db", "reset", "--version", stamp(releasePoint)]);
  const atRelease = await probe();
  if (atRelease.version !== release.schema_version) fail(`at ${releasePoint} the probe answered ${String(atRelease.version)}, expected ${release.schema_version}`);
  // psql inside the stack's own database container (no host psql needed).
  execFileSync("docker", ["exec", "-i", `supabase_db_${projectId}`, "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], {
    input: readFileSync("tests/fixtures/db/m1-populated-workspace.sql"),
    stdio: ["pipe", "ignore", "inherit"],
  });
  const before = await fixtureFingerprint();
  if (before.properties?.startsWith("0:")) fail("the M1 fixture loaded no property");
  console.info(`released: ${release.name} (${releasePoint}) reports ${release.schema_version}; fixture loaded: ${Object.entries(before).map(([k, v]) => `${k}=${v.split(":")[0]}`).join(", ")}`);

  supabase(["migration", "up", "--local"]);
  const upgraded = await probe();
  if (upgraded.status !== 200 || upgraded.version !== expected) fail(`after upgrade the probe answered ${upgraded.status} ${String(upgraded.version)}`);
  const after = await fixtureFingerprint();
  for (const [table, fp] of Object.entries(before)) {
    // Upgrades must not rewrite existing rows; only new rows (e.g. events) may appear in new tables.
    if (after[table] !== fp) fail(`upgrade changed fixture rows in ${table}: ${fp} -> ${after[table]}`);
  }
  const upgradedSchema = schemaSnapshot();
  if (upgradedSchema !== freshSchema) {
    const a = freshSchema.split("\n");
    const b = upgradedSchema.split("\n");
    const diff = a.filter((l) => !b.includes(l)).slice(0, 10).map((l) => `- ${l}`).concat(b.filter((l) => !a.includes(l)).slice(0, 10).map((l) => `+ ${l}`));
    fail(`upgraded schema differs from a fresh install:\n${diff.join("\n")}`);
  }
  if ((await storageSnapshot()) !== freshStorage) fail("upgraded storage buckets/policies differ from a fresh install");
  console.info(`upgrade: ${release.name} + ${names.length - names.indexOf(releasePoint) - 1} migrations -> probe reports ${expected}; fixture rows unchanged; schema and storage identical to fresh install`);

  // 4. Upgrade from the consolidated candidate (PR #19), with lease-intake rows
  //    as that schema recorded them: nothing may be activated, rewritten or lost.
  if (names.includes(CONSOLIDATED_POINT) && names.at(-1) !== CONSOLIDATED_POINT) {
    supabase(["db", "reset", "--version", stamp(CONSOLIDATED_POINT)]);
    const atConsolidated = await probe();
    if (atConsolidated.version !== versionAt(files, CONSOLIDATED_POINT)) fail(`at ${CONSOLIDATED_POINT} the probe answered ${String(atConsolidated.version)}`);
    for (const fixture of ["tests/fixtures/db/m1-populated-workspace.sql", "tests/fixtures/db/consolidated-lease-intake.sql"]) {
      execFileSync("docker", ["exec", "-i", `supabase_db_${projectId}`, "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], {
        input: readFileSync(fixture),
        stdio: ["pipe", "ignore", "inherit"],
      });
    }
    const leaseRows = async () =>
      JSON.stringify(
        await query(`select
          (select json_agg(t order by t.id) from (select id, status, label, start_on, end_on, version from public.tenancies) t) as tenancies,
          (select json_agg(l order by l.id) from (select id, tenancy_id, status, version_no, source_document_id, effective_from, version from public.lease_versions) l) as leases,
          (select md5(string_agg(f::text, '|' order by f.id)) from public.fact_proposals f) as proposals,
          (select md5(string_agg(v::text, '|' order by v.id)) from public.verified_facts v) as facts,
          (select md5(string_agg(e::text, '|' order by e.id)) from public.evidence e) as evidence,
          (select md5(string_agg(d::text, '|' order by d.id)) from public.documents d) as documents`),
      );
    const beforeLease = await leaseRows();
    const m1Before = await fixtureFingerprint();
    supabase(["migration", "up", "--local"]);
    const up = await probe();
    if (up.status !== 200 || up.version !== expected) fail(`after the consolidated upgrade the probe answered ${up.status} ${String(up.version)}`);
    if ((await leaseRows()) !== beforeLease) fail("the upgrade from the consolidated schema changed existing tenancy, lease, fact, evidence or document rows");
    const m1After = await fixtureFingerprint();
    for (const [table, fp] of Object.entries(m1Before)) {
      if (table.startsWith("private.")) continue;
      if (m1After[table] !== fp) fail(`the consolidated upgrade changed fixture rows in ${table}`);
    }
    const [intakes] = await query<{ n: string; s: string | null }>("select count(*)::text as n, string_agg(distinct status, ',') as s from public.lease_intakes");
    if (intakes?.n !== "1" || intakes.s !== "awaiting_review") fail(`expected one backfilled intake awaiting review, found ${intakes?.n} (${intakes?.s})`);
    const [active] = await query<{ n: string }>("select count(*)::text as n from public.tenancies where status = 'active'");
    if (active?.n !== "0") fail("the upgrade activated a tenancy");
    if (schemaSnapshot() !== freshSchema) fail("the schema upgraded from the consolidated candidate differs from a fresh install");
    if ((await storageSnapshot()) !== freshStorage) fail("storage after the consolidated upgrade differs from a fresh install");
    console.info(`consolidated: ${CONSOLIDATED_POINT} + populated lease intake -> ${expected}; existing rows unchanged, nothing activated, 1 intake backfilled; schema identical to fresh install`);
  }
}

main().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
