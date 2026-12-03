import { portablePropertyV1, type PortablePropertyV1, type PortableSpace } from "./format";

/**
 * Import DRY RUN. Parses and validates a portable file, checks references
 * and the same structural rules the database enforces, looks for likely
 * duplicates in the target workspace, and returns the ordered list of M1
 * commands an import WOULD run, with a ref → new-ID map. It executes
 * nothing. Applying a plan is a separate, reviewed step (not built).
 */

const MAX_DEPTH = 12;

export type ImportIssueCode =
  | "unsupported_format"
  | "invalid_file"
  | "duplicate_ref"
  | "unknown_parent"
  | "space_cycle"
  | "space_tree_too_deep"
  | "active_under_archived"
  | "duplicate_sibling_label"
  | "unknown_space"
  | "asset_in_archived_space"
  | "unknown_party"
  | "possible_duplicate_property"
  | "possible_existing_party"
  | "skipped_archived"
  | "classification_mismatch";

export interface ImportIssue {
  severity: "error" | "warning" | "info";
  code: ImportIssueCode;
  ref: string | null;
  message: string;
}

export type PlannedCommand =
  | { op: "create_property"; ref: string; newId: string; input: Record<string, unknown> }
  | { op: "create_party"; ref: string; newId: string; input: { kind: string; displayName: string } }
  | { op: "reuse_party"; ref: string; existingId: string; note: string }
  | { op: "link_property_party"; ref: string; newId: string; input: { partyId: string; role: string; effectiveFrom: string | null; effectiveTo: string | null } }
  | { op: "create_space"; ref: string; newId: string; input: { parentSpaceId: string | null; label: string; kind: string; accessClass: string; description: string | null; sortOrder: number } }
  | { op: "archive_space"; ref: string; newId: string }
  | { op: "create_asset"; ref: string; newId: string; input: Record<string, unknown> }
  | { op: "set_asset_status"; ref: string; newId: string; status: string };

export interface ImportTarget {
  workspaceClassification: "synthetic" | "deidentified";
  existingProperties: { id: string; label: string; addressLine1: string | null; locality: string | null; postalCode: string | null }[];
  existingParties: { id: string; kind: string; displayName: string }[];
  /** Party refs the owner chose to map onto existing parties (from a previous dry run). */
  reuseParties?: Record<string, string>;
  /** Recreate archived spaces/retired assets (archived after creation) or skip them. */
  includeArchived?: boolean;
}

export type ImportPlan =
  | { ok: false; issues: ImportIssue[] }
  | {
      ok: boolean;
      issues: ImportIssue[];
      document: PortablePropertyV1;
      idMap: Record<string, string>;
      commands: PlannedCommand[];
      counts: { spaces: number; assets: number; parties: number; relationships: number; skipped: number };
    };

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function planPropertyImport(file: unknown, target: ImportTarget, newId: () => string): ImportPlan {
  const head = file as { format?: unknown; formatVersion?: unknown } | null;
  if (!head || head.format !== "property-os.portable-property" || head.formatVersion !== 1) {
    return { ok: false, issues: [{ severity: "error", code: "unsupported_format", ref: null, message: "Not a portable property file (version 1)." }] };
  }
  const parsed = portablePropertyV1.safeParse(file);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.slice(0, 50).map((i) => ({ severity: "error" as const, code: "invalid_file" as const, ref: null, message: `${i.path.join(".")}: ${i.message}` })),
    };
  }
  const doc = parsed.data;
  const issues: ImportIssue[] = [];
  const err = (code: ImportIssueCode, ref: string | null, message: string) => issues.push({ severity: "error", code, ref, message });
  const warn = (code: ImportIssueCode, ref: string | null, message: string, severity: "warning" | "info" = "warning") => issues.push({ severity, code, ref, message });

  if (doc.dataClassification === "deidentified" && target.workspaceClassification === "synthetic") {
    warn("classification_mismatch", null, "The file is declared de-identified but the target workspace is declared synthetic.");
  }

  // Unique refs across the document.
  const allRefs = [doc.property.ref, ...doc.spaces.map((s) => s.ref), ...doc.assets.map((a) => a.ref), ...doc.parties.map((p) => p.ref), ...doc.relationships.map((r) => r.ref)];
  const seen = new Set<string>();
  for (const r of allRefs) {
    if (seen.has(r)) err("duplicate_ref", r, `Reference ${r} appears more than once.`);
    seen.add(r);
  }

  // Space tree: parents, cycles, depth, archived parents, sibling labels.
  const spaces = new Map(doc.spaces.map((s) => [s.ref, s]));
  const depth = new Map<string, number>();
  const depthOf = (s: PortableSpace): number => {
    const path = new Set<string>();
    let d = 1;
    let cur: PortableSpace | undefined = s;
    while (cur?.parentRef) {
      if (path.has(cur.ref)) return Infinity;
      path.add(cur.ref);
      cur = spaces.get(cur.parentRef);
      if (!cur) return d;
      d++;
    }
    return d;
  };
  for (const s of doc.spaces) {
    if (s.parentRef && !spaces.has(s.parentRef)) err("unknown_parent", s.ref, `“${s.label}” refers to a parent that is not in the file.`);
    const d = depthOf(s);
    depth.set(s.ref, d);
    if (d === Infinity) err("space_cycle", s.ref, `“${s.label}” is inside itself.`);
    else if (d > MAX_DEPTH) err("space_tree_too_deep", s.ref, `“${s.label}” is nested more than ${MAX_DEPTH} levels deep.`);
    const parent = s.parentRef ? spaces.get(s.parentRef) : undefined;
    if (s.status === "active" && parent?.status === "archived") err("active_under_archived", s.ref, `Active “${s.label}” is inside an archived space.`);
  }
  const siblings = new Map<string, string>();
  for (const s of doc.spaces.filter((x) => x.status === "active")) {
    const key = `${s.parentRef ?? "root"}|${s.label.toLowerCase()}`;
    if (siblings.has(key)) err("duplicate_sibling_label", s.ref, `Two active spaces named “${s.label}” share a parent.`);
    siblings.set(key, s.ref);
  }

  for (const a of doc.assets) {
    if (a.spaceRef && !spaces.has(a.spaceRef)) err("unknown_space", a.ref, `“${a.label}” is placed in a space that is not in the file.`);
    if (a.spaceRef && a.status === "active" && spaces.get(a.spaceRef)?.status === "archived") err("asset_in_archived_space", a.ref, `Active “${a.label}” is in an archived space.`);
  }
  const parties = new Map(doc.parties.map((p) => [p.ref, p]));
  for (const r of doc.relationships) if (!parties.has(r.partyRef)) err("unknown_party", r.ref, "A relationship refers to a party that is not in the file.");

  // Likely duplicates in the target (warnings: the owner decides).
  const addr = norm(`${doc.property.addressLine1} ${doc.property.locality} ${doc.property.postalCode}`);
  for (const p of target.existingProperties) {
    const sameAddress = addr.length > 0 && addr === norm(`${p.addressLine1} ${p.locality} ${p.postalCode}`);
    if (sameAddress || norm(p.label) === norm(doc.property.label)) {
      warn("possible_duplicate_property", doc.property.ref, `The workspace already has “${p.label}” (${sameAddress ? "same address" : "same name"}). Importing creates a separate property.`);
    }
  }
  for (const p of doc.parties) {
    const match = target.existingParties.find((e) => e.kind === p.kind && norm(e.displayName) === norm(p.displayName));
    if (match && !target.reuseParties?.[p.ref]) warn("possible_existing_party", p.ref, `“${p.displayName}” may already exist. Choose to reuse it, or a new party is created.`, "info");
  }

  const hasErrors = issues.some((i) => i.severity === "error");
  if (hasErrors) return { ok: false, issues };

  // Plan: property, parties, links, spaces parents-first, assets.
  const includeArchived = target.includeArchived ?? true;
  const idMap: Record<string, string> = {};
  const commands: PlannedCommand[] = [];
  let skipped = 0;
  const id = (ref: string) => (idMap[ref] ??= newId());
  const pr = doc.property;
  commands.push({
    op: "create_property",
    ref: pr.ref,
    newId: id(pr.ref),
    input: { label: pr.label, addressLine1: pr.addressLine1, addressLine2: pr.addressLine2, locality: pr.locality, region: pr.region, postalCode: pr.postalCode, countryCode: pr.countryCode, jurisdictionCode: pr.jurisdictionCode, timezone: pr.timezone, currency: pr.currency, managementMode: pr.managementMode },
  });

  const usedParties = new Set(doc.relationships.filter((r) => includeArchived || r.status === "active").map((r) => r.partyRef));
  for (const p of doc.parties.filter((x) => usedParties.has(x.ref))) {
    const reuse = target.reuseParties?.[p.ref];
    if (reuse && target.existingParties.some((e) => e.id === reuse)) {
      idMap[p.ref] = reuse;
      commands.push({ op: "reuse_party", ref: p.ref, existingId: reuse, note: "Owner chose an existing party" });
    } else {
      commands.push({ op: "create_party", ref: p.ref, newId: id(p.ref), input: { kind: p.kind, displayName: p.displayName } });
    }
  }
  for (const r of doc.relationships) {
    if (!includeArchived && r.status !== "active") {
      skipped++;
      continue;
    }
    commands.push({ op: "link_property_party", ref: r.ref, newId: id(r.ref), input: { partyId: idMap[r.partyRef]!, role: r.role, effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo } });
  }

  const ordered = [...doc.spaces].sort((a, b) => (depth.get(a.ref) ?? 0) - (depth.get(b.ref) ?? 0) || a.sortOrder - b.sortOrder || a.ref.localeCompare(b.ref));
  const skippedSpaces = new Set<string>();
  for (const s of ordered) {
    const parentSkipped = s.parentRef !== null && skippedSpaces.has(s.parentRef);
    if ((!includeArchived && s.status === "archived") || parentSkipped) {
      skippedSpaces.add(s.ref);
      skipped++;
      continue;
    }
    commands.push({
      op: "create_space",
      ref: s.ref,
      newId: id(s.ref),
      input: { parentSpaceId: s.parentRef ? idMap[s.parentRef]! : null, label: s.label, kind: s.kind, accessClass: s.accessClass, description: s.description, sortOrder: s.sortOrder },
    });
  }
  const assetsPlanned: string[] = [];
  for (const a of doc.assets) {
    if ((!includeArchived && a.status !== "active") || (a.spaceRef && skippedSpaces.has(a.spaceRef))) {
      skipped++;
      continue;
    }
    assetsPlanned.push(a.ref);
    commands.push({
      op: "create_asset",
      ref: a.ref,
      newId: id(a.ref),
      input: { spaceId: a.spaceRef ? idMap[a.spaceRef]! : null, label: a.label, category: a.category, condition: a.condition, description: a.description, manufacturer: a.manufacturer, model: a.model, installedOn: a.installedOn, warrantyExpiresOn: a.warrantyExpiresOn },
    });
  }
  // Retire/archive after creation, children before parents (the database refuses archiving a space with active contents).
  for (const a of doc.assets.filter((x) => x.status !== "active" && assetsPlanned.includes(x.ref))) commands.push({ op: "set_asset_status", ref: a.ref, newId: idMap[a.ref]!, status: a.status });
  for (const s of [...ordered].reverse().filter((x) => x.status === "archived" && !skippedSpaces.has(x.ref))) commands.push({ op: "archive_space", ref: s.ref, newId: idMap[s.ref]! });
  if (skipped > 0) warn("skipped_archived", null, `${skipped} archived or ended record(s) will not be recreated.`, "info");

  return {
    ok: true,
    issues,
    document: doc,
    idMap,
    commands,
    counts: {
      spaces: commands.filter((c) => c.op === "create_space").length,
      assets: commands.filter((c) => c.op === "create_asset").length,
      parties: commands.filter((c) => c.op === "create_party" || c.op === "reuse_party").length,
      relationships: commands.filter((c) => c.op === "link_property_party").length,
      skipped,
    },
  };
}
