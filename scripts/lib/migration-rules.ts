import { createHash } from "node:crypto";

/**
 * Static rules for the migration history (replaces the old "readiness marker
 * only in the newest migration" rule, which forced edits to a released
 * migration). Pure, so it is unit tested without a database.
 *
 *  1. Released migrations (supabase/released-migrations.json) are immutable:
 *     each file must exist with exactly the recorded SHA-256. Editing,
 *     renaming or deleting one fails.
 *  2. History is append-only: no unreleased migration may sort before the
 *     newest released one, and released files keep their recorded order.
 *  3. Historical schema versions may stay in historical migrations: any
 *     migration may define public.platform_readiness(), but each definition
 *     declares a distinct version, so a database that stopped part-way
 *     reports an older version, never the current one.
 *  4. The newest migration (re)defines platform_readiness() with exactly the
 *     version the application expects (EXPECTED_SCHEMA_VERSION), so only a
 *     complete sequence reports it.
 *  5. Each release's last migration reports that release's schema version.
 */

export interface MigrationFile {
  name: string;
  content: string;
}

export interface ReleaseManifest {
  releases: {
    name: string;
    schema_version: string;
    migrations: { file: string; sha256: string }[];
  }[];
}

export interface ReadinessDefinition {
  file: string;
  version: string;
}

const NAME = /^(\d{14})_[a-z0-9_]+\.sql$/;
const DEFINES = /create\s+(or\s+replace\s+)?function\s+public\.platform_readiness\s*\(/i;
const VERSION = /'schema_version'\s*,\s*'([^']+)'/;

export function sha256(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Every migration that defines the readiness probe, in order, with its declared version. */
export function readinessDefinitions(files: MigrationFile[]): ReadinessDefinition[] {
  return [...files]
    .sort((a, b) => a.name.localeCompare(b.name))
    .filter((f) => DEFINES.test(f.content))
    .map((f) => ({ file: f.name, version: VERSION.exec(f.content.slice(f.content.search(DEFINES)))?.[1] ?? "" }));
}

/** The version a database migrated up to and including `lastApplied` reports (null: probe absent). */
export function versionAt(files: MigrationFile[], lastApplied: string): string | null {
  const defs = readinessDefinitions(files.filter((f) => f.name <= lastApplied));
  return defs.at(-1)?.version ?? null;
}

/**
 * Against the base branch (CI on pull requests): every migration that already
 * exists on the base branch is byte-identical here, and the release manifest
 * only grows (existing releases unchanged). This stops a PR from editing a
 * released file and its recorded hash together.
 */
export function checkAgainstBase(
  base: { files: Map<string, Buffer>; manifest: ReleaseManifest | null },
  head: { files: Map<string, Buffer>; manifest: ReleaseManifest },
): string[] {
  const errors: string[] = [];
  for (const [name, bytes] of base.files) {
    const now = head.files.get(name);
    if (!now) errors.push(`${name} exists on the base branch and was removed or renamed`);
    else if (!now.equals(bytes)) errors.push(`${name} exists on the base branch and was modified: add a new migration instead`);
  }
  const before = base.manifest?.releases ?? [];
  before.forEach((release, i) => {
    if (JSON.stringify(head.manifest.releases[i]) !== JSON.stringify(release)) {
      errors.push(`released-migrations.json: release ${release.name} was changed or removed; releases may only be appended`);
    }
  });
  return errors;
}

export function checkMigrationHistory(
  files: MigrationFile[],
  manifest: ReleaseManifest,
  expectedVersion: string,
  rawBytes?: Map<string, Buffer>,
): string[] {
  const errors: string[] = [];
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name));
  const byName = new Map(sorted.map((f) => [f.name, f]));
  if (sorted.length === 0) return ["no migrations found"];

  const stamps = new Set<string>();
  for (const f of sorted) {
    const m = NAME.exec(f.name);
    if (!m) errors.push(`${f.name}: name must be <14-digit timestamp>_<snake_case>.sql`);
    else if (stamps.has(m[1]!)) errors.push(`${f.name}: duplicate timestamp ${m[1]}`);
    else stamps.add(m[1]!);
  }

  // 1 + 2: released migrations are immutable and stay first, in order.
  const released = manifest.releases.flatMap((r) => r.migrations.map((m) => m.file));
  const lastReleased = released.at(-1);
  for (const release of manifest.releases) {
    for (const m of release.migrations) {
      const f = byName.get(m.file);
      if (!f) {
        errors.push(`released migration ${m.file} (${release.name}) is missing: released migrations may not be renamed or deleted`);
        continue;
      }
      const actual = sha256(rawBytes?.get(m.file) ?? f.content);
      if (actual !== m.sha256) {
        errors.push(`released migration ${m.file} (${release.name}) was modified (sha256 ${actual}, released ${m.sha256}): add a new forward-only migration instead`);
      }
    }
    const last = release.migrations.at(-1)?.file;
    if (last && byName.has(last)) {
      const v = versionAt(sorted, last);
      if (v !== release.schema_version) {
        errors.push(`release ${release.name} must report schema ${release.schema_version} at ${last}; it reports ${v ?? "nothing"}`);
      }
    }
  }
  if (released.join("|") !== [...released].sort().join("|")) errors.push("released migrations are listed out of order");
  if (lastReleased) {
    for (const f of sorted) {
      if (f.name < lastReleased && !released.includes(f.name)) {
        errors.push(`${f.name} sorts before released ${lastReleased}: new migrations must come after the released history`);
      }
    }
  }

  // 3: every definition declares a distinct version.
  const defs = readinessDefinitions(sorted);
  const seen = new Map<string, string>();
  for (const d of defs) {
    if (!d.version) errors.push(`${d.file}: platform_readiness() must return a literal 'schema_version'`);
    else if (seen.has(d.version)) errors.push(`${d.file}: schema version ${d.version} is already declared by ${seen.get(d.version)}`);
    else seen.set(d.version, d.file);
  }

  // 4: the newest migration reports exactly the application's version.
  const newest = sorted.at(-1)!;
  const newestDef = defs.at(-1);
  if (!newestDef || newestDef.file !== newest.name) {
    errors.push(`the newest migration (${newest.name}) must (re)create public.platform_readiness() with the current schema version`);
  } else if (newestDef.version !== expectedVersion) {
    errors.push(`schema version mismatch: ${newest.name} declares ${newestDef.version}, the application expects ${expectedVersion}`);
  }
  return errors;
}
