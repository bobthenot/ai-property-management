import { describe, expect, it } from "vitest";

import { portability, type Asset, type Party, type Property, type PropertyParty, type Space } from "@/modules/records";

const { buildPortableExport, planPropertyImport } = portability;

// Synthetic co-living house (fictional). IDs are fixed so refs are stable.
const W = "00000000-0000-4000-8000-000000000001";
const P = "00000000-0000-4000-8000-0000000000a1";
const sid = (n: number) => `00000000-0000-4000-8000-1000000000${String(n).padStart(2, "0")}`;
const aid = (n: number) => `00000000-0000-4000-8000-2000000000${String(n).padStart(2, "0")}`;
const t = "2026-12-01T00:00:00Z";

const property: Property = {
  id: P, workspaceId: W, label: "Sample co-living house", addressLine1: "1 Fictional Street", addressLine2: null, locality: "Sampleville", region: "Sample Region", postalCode: "00000", countryCode: "ES",
  jurisdictionCode: "ES-AN", timezone: "Europe/Madrid", currency: "EUR", locale: null, managementMode: "self_managed", usageMode: "learning_only", externalActionsEnabled: false, status: "active", createdAt: t, updatedAt: t, version: 3,
};
const space = (n: number, label: string, kind: string, parent: number | null, extra: Partial<Space> = {}): Space => ({
  id: sid(n), workspaceId: W, propertyId: P, parentSpaceId: parent === null ? null : sid(parent), label, kind, accessClass: kind === "bedroom" ? "private" : "shared", description: null, status: "active", sortOrder: n, createdAt: t, updatedAt: t, version: 1, ...extra,
});
const spaces: Space[] = [
  space(1, "Ground floor", "floor", null),
  space(2, "Shared kitchen", "kitchen", 1),
  space(3, "Room A", "bedroom", 1),
  space(4, "Room A bathroom", "bathroom", 3, { accessClass: "private" }),
  space(5, "Old storeroom", "storage", 1, { status: "archived" }),
];
const asset = (n: number, label: string, spaceN: number | null, extra: Partial<Asset> = {}): Asset => ({
  id: aid(n), workspaceId: W, propertyId: P, spaceId: spaceN === null ? null : sid(spaceN), label, category: "appliance", condition: "good", description: null, manufacturer: null, model: null, installedOn: null, warrantyExpiresOn: null, status: "active", createdAt: t, updatedAt: t, version: 1, ...extra,
});
const assets: Asset[] = [asset(1, "Fridge", 2), asset(2, "Old heater", 5, { status: "retired", category: "heating_cooling" }), asset(3, "Spare keys", null, { category: "other" })];
const parties: Party[] = [
  { id: "00000000-0000-4000-8000-300000000001", workspaceId: W, kind: "person", displayName: "Fictional Landlord", status: "active", version: 1 },
  { id: "00000000-0000-4000-8000-300000000002", workspaceId: W, kind: "organization", displayName: "Unrelated Org", status: "active", version: 1 },
];
const relationships: PropertyParty[] = [
  { id: "00000000-0000-4000-8000-400000000001", propertyId: P, partyId: parties[0]!.id, partyDisplayName: "Fictional Landlord", partyKind: "person", role: "landlord", effectiveFrom: "2026-01-01", effectiveTo: null, status: "active", version: 1 },
];
const exported = () => buildPortableExport({ property, spaces, assets, relationships, parties, exportedAt: "2026-12-03T10:00:00.000Z", sourceSchemaVersion: "2026-12-03.m1", dataClassification: "synthetic" });
const ids = () => {
  let n = 0;
  return () => `new-${++n}`;
};
const emptyTarget = { workspaceClassification: "synthetic" as const, existingProperties: [], existingParties: [] };

describe("portable export", () => {
  it("keeps structure with stable refs and leaves out users, versions and unrelated parties", () => {
    const doc = exported();
    const json = JSON.stringify(doc);
    expect(doc.spaces.find((s) => s.label === "Room A bathroom")?.parentRef).toBe(`space:${sid(3)}`);
    expect(doc.parties.map((p) => p.displayName)).toEqual(["Fictional Landlord"]);
    expect(json).not.toContain(W);
    for (const forbidden of ["version", "createdBy", "userId", "membership", "usageMode", "externalActionsEnabled", "createdAt"]) expect(json).not.toContain(`"${forbidden}"`);
    expect(JSON.stringify(exported())).toBe(json.replace(/"exportedAt":"[^"]+"/, '"exportedAt":"2026-12-03T10:00:00.000Z"'));
  });

  it("refuses a workspace not declared synthetic or de-identified", () => {
    expect(() => buildPortableExport({ property, spaces, assets, relationships, parties, exportedAt: t, sourceSchemaVersion: "x", dataClassification: "real" })).toThrow();
  });
});

describe("import dry run", () => {
  it("plans parents before children, maps every ref to a new ID, and archives after creating", () => {
    const plan = planPropertyImport(JSON.parse(JSON.stringify(exported())), emptyTarget, ids());
    if (!("commands" in plan)) throw new Error("expected a plan");
    expect(plan.ok).toBe(true);
    const ops = plan.commands.map((c) => `${c.op}:${c.ref.split(":")[0]}`);
    expect(ops[0]).toBe("create_property:property");
    const created = plan.commands.filter((c) => c.op === "create_space").map((c) => c.ref);
    expect(created.indexOf(`space:${sid(1)}`)).toBeLessThan(created.indexOf(`space:${sid(3)}`));
    expect(created.indexOf(`space:${sid(3)}`)).toBeLessThan(created.indexOf(`space:${sid(4)}`));
    const bath = plan.commands.find((c) => c.ref === `space:${sid(4)}`);
    expect(bath?.op === "create_space" && bath.input.parentSpaceId).toBe(plan.idMap[`space:${sid(3)}`]);
    expect(ops.slice(-2)).toEqual(["set_asset_status:asset", "archive_space:space"]);
    expect(Object.values(plan.idMap).every((v) => v.startsWith("new-"))).toBe(true);
    expect(plan.counts).toEqual({ spaces: 5, assets: 3, parties: 1, relationships: 1, skipped: 0 });
  });

  it("can skip archived records, along with their contents", () => {
    const plan = planPropertyImport(exported(), { ...emptyTarget, includeArchived: false }, ids());
    if (!("commands" in plan)) throw new Error("expected a plan");
    expect(plan.counts).toMatchObject({ spaces: 4, assets: 2, skipped: 2 });
    expect(plan.commands.some((c) => c.op === "archive_space" || c.op === "set_asset_status")).toBe(false);
  });

  it("warns about likely duplicates in the target and lets the owner reuse a party", () => {
    const target = {
      ...emptyTarget,
      existingProperties: [{ id: "p-old", label: "Something else", addressLine1: "1 fictional street", locality: "SAMPLEVILLE", postalCode: "00000" }],
      existingParties: [{ id: "00000000-0000-4000-8000-900000000001", kind: "person", displayName: "fictional landlord" }],
    };
    const first = planPropertyImport(exported(), target, ids());
    expect(first.issues.map((i) => i.code)).toEqual(["possible_duplicate_property", "possible_existing_party"]);
    const second = planPropertyImport(exported(), { ...target, reuseParties: { [`party:${parties[0]!.id}`]: "00000000-0000-4000-8000-900000000001" } }, ids());
    if (!("commands" in second)) throw new Error("expected a plan");
    expect(second.commands.find((c) => c.op === "reuse_party")).toBeTruthy();
    const link = second.commands.find((c) => c.op === "link_property_party");
    expect(link?.op === "link_property_party" && link.input.partyId).toBe("00000000-0000-4000-8000-900000000001");
  });

  it("rejects broken references, cycles, and the database's structural rules before anything runs", () => {
    const doc = JSON.parse(JSON.stringify(exported()));
    doc.spaces[0].parentRef = doc.spaces[3].ref; // floor inside the bathroom inside Room A inside the floor
    doc.assets[0].spaceRef = "space:missing";
    doc.relationships[0].partyRef = "party:missing";
    doc.spaces.push({ ...doc.spaces[1], ref: "space:dup-kitchen" });
    doc.spaces.push({ ...doc.spaces[2], ref: "space:active-child", label: "Child", parentRef: doc.spaces[4].ref });
    const plan = planPropertyImport(doc, emptyTarget, ids());
    expect(plan.ok).toBe(false);
    expect(new Set(plan.issues.map((i) => i.code))).toEqual(new Set(["space_cycle", "unknown_space", "unknown_party", "duplicate_sibling_label", "active_under_archived"]));
    expect("commands" in plan).toBe(false);
  });

  it("rejects other formats and malformed files", () => {
    expect(planPropertyImport({ format: "x" }, emptyTarget, ids()).issues[0]?.code).toBe("unsupported_format");
    const bad = { ...exported(), property: { ...exported().property, currency: "euros" } };
    expect(planPropertyImport(bad, emptyTarget, ids()).issues[0]?.code).toBe("invalid_file");
    const extra = { ...exported(), memberships: [] };
    expect(planPropertyImport(extra, emptyTarget, ids()).ok).toBe(false);
  });
});
