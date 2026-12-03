import { describe, expect, it } from "vitest";

import { checkAgainstBase, checkMigrationHistory, sha256, versionAt, type MigrationFile, type ReleaseManifest } from "../../scripts/lib/migration-rules";

const probe = (version: string) =>
  `create or replace function public.platform_readiness() returns jsonb language sql as $$ select jsonb_build_object('status', 'ok', 'schema_version', '${version}') $$;`;

const m1: MigrationFile[] = [
  { name: "20261203044849_foundation.sql", content: "create schema private;" },
  { name: "20261203044859_membership.sql", content: `create table t (id int);\n${probe("2026-12-03.m1").replace("or replace ", "")}` },
];
const manifest: ReleaseManifest = {
  releases: [{ name: "M1", schema_version: "2026-12-03.m1", migrations: m1.map((f) => ({ file: f.name, sha256: sha256(f.content) })) }],
};
const next = (version = "2026-12-04.next"): MigrationFile => ({ name: "20261204010000_next.sql", content: `alter table t add column x int;\n${probe(version)}` });

describe("migration history rules", () => {
  it("accepts released history plus a forward migration that reports the new version", () => {
    expect(checkMigrationHistory([...m1, next()], manifest, "2026-12-04.next")).toEqual([]);
  });

  it("keeps historical versions in historical migrations and reports each prefix's version", () => {
    const files = [...m1, next()];
    expect(versionAt(files, "20261203044849_foundation.sql")).toBeNull();
    expect(versionAt(files, "20261203044859_membership.sql")).toBe("2026-12-03.m1");
    expect(versionAt(files, "20261204010000_next.sql")).toBe("2026-12-04.next");
  });

  it("rejects a modified released migration (the PR #16 change)", () => {
    const edited = [{ ...m1[0]! }, { ...m1[1]!, content: "create table t (id int);\n-- probe moved" }, next()];
    expect(checkMigrationHistory(edited, manifest, "2026-12-04.next").join("\n")).toMatch(/membership\.sql \(M1\) was modified/);
  });

  it("rejects a deleted or renamed released migration", () => {
    expect(checkMigrationHistory([m1[1]!, next()], manifest, "2026-12-04.next").join("\n")).toMatch(/foundation\.sql \(M1\) is missing/);
  });

  it("rejects a migration inserted before the released history", () => {
    const inserted = { name: "20261203044850_sneaky.sql", content: "select 1;" };
    expect(checkMigrationHistory([...m1, inserted, next()], manifest, "2026-12-04.next").join("\n")).toMatch(/sorts before released/);
  });

  it("requires the newest migration to report the expected version", () => {
    const stale = { name: "20261204020000_later.sql", content: "alter table t add column y int;" };
    expect(checkMigrationHistory([...m1, next(), stale], manifest, "2026-12-04.next").join("\n")).toMatch(/newest migration .* must \(re\)create/);
    expect(checkMigrationHistory([...m1, next("2026-12-04.other")], manifest, "2026-12-04.next").join("\n")).toMatch(/schema version mismatch/);
  });

  it("rejects reusing a historical version, so an incomplete sequence can never look complete", () => {
    expect(checkMigrationHistory([...m1, next("2026-12-03.m1")], manifest, "2026-12-03.m1").join("\n")).toMatch(/already declared/);
  });

  it("checks byte-for-byte when raw bytes are given", () => {
    const raw = new Map(m1.map((f) => [f.name, Buffer.from(f.content.replace(/\n/g, "\r\n"))]));
    expect(checkMigrationHistory([...m1, next()], manifest, "2026-12-04.next", raw).join("\n")).toMatch(/membership\.sql \(M1\) was modified/);
  });
});

describe("comparison with the base branch", () => {
  const files = (list: MigrationFile[]) => new Map(list.map((f) => [f.name, Buffer.from(f.content)]));
  it("accepts unchanged base migrations and an appended release", () => {
    const grown: ReleaseManifest = { releases: [...manifest.releases, { name: "M2", schema_version: "x", migrations: [] }] };
    expect(checkAgainstBase({ files: files(m1), manifest }, { files: files([...m1, next()]), manifest: grown })).toEqual([]);
    expect(checkAgainstBase({ files: files(m1), manifest: null }, { files: files([...m1, next()]), manifest })).toEqual([]);
  });
  it("rejects editing a released file together with its recorded hash", () => {
    const edited = [{ ...m1[0]! }, { ...m1[1]!, content: "-- moved" }];
    const rehashed: ReleaseManifest = { releases: [{ ...manifest.releases[0]!, migrations: edited.map((f) => ({ file: f.name, sha256: sha256(f.content) })) }] };
    expect(checkMigrationHistory([...edited, next()], rehashed, "2026-12-04.next").join("\n")).not.toMatch(/was modified/);
    const errors = checkAgainstBase({ files: files(m1), manifest }, { files: files([...edited, next()]), manifest: rehashed }).join("\n");
    expect(errors).toMatch(/membership\.sql exists on the base branch and was modified/);
    expect(errors).toMatch(/release M1 was changed or removed/);
  });
});
