import { beforeAll, describe, expect, it } from "vitest";

import { DOCUMENT_BUCKET, processNextLeaseExtraction } from "../../src/intelligence/lease-intake-worker";
import { FAKE_LEASE_MODEL, fakeLeaseModel } from "../../src/intelligence/fake-lease-model";
import { getCase } from "../../src/modules/cases";
import { tenancyFinance } from "../../src/modules/money";
import { COLIVING_ROOM_TEXT, sha } from "../support/coliving";
import { admin, createTestUser, createWorkspace, grant, runId, signIn, type UserClient } from "../support/local";
import { activate, enterTerms } from "../support/tenancy";

/**
 * Co-living (the Triana arrangement, synthetic): several room agreements
 * active at once on one property, private bathrooms, a shared kitchen.
 * Room-level rights are optional and recorded by an owner; they decide who
 * a problem affects, never who pays.
 */

let owner: UserClient;
let workspaceId: string;
let propertyId: string;
const spaces: Record<string, string> = {};
const tenancies: Record<string, string> = {};

async function space(label: string, kind: string, access: string, parent?: string) {
  const r = await owner.rpc("create_space", { p_property_id: propertyId, p_label: label, p_kind: kind, p_access_class: access, ...(parent ? { p_parent_space_id: spaces[parent] } : {}) } as never);
  if (r.error) throw new Error(`${label}: ${r.error.message}`);
  spaces[label] = (r.data as { id: string }).id;
}

async function roomAgreement(room: string, resident: string) {
  const text = COLIVING_ROOM_TEXT.replace("Alex Rivera (fictional)", resident).replace("Bedroom 2 with ensuite", room) + `\nRef ${runId}`;
  const bytes = Buffer.from(text);
  const reserved = await owner.rpc("reserve_lease_document", {
    p_property_id: propertyId, p_original_name: `${room}.txt`, p_media_type: "text/plain", p_byte_size: bytes.length, p_sha256: sha(bytes), p_tenancy_label: room,
  });
  const doc = (reserved.data as { document: { id: string; object_key: string } }).document;
  await owner.storage.from(DOCUMENT_BUCKET).upload(doc.object_key, bytes, { contentType: "text/plain" });
  const fin = await owner.rpc("finalize_lease_document", { p_document_id: doc.id, p_tenancy_label: room });
  const lv = (fin.data as { lease_version: { id: string; tenancy_id: string } }).lease_version;
  for (;;) if ((await processNextLeaseExtraction({ db: admin(), llm: fakeLeaseModel(), model: FAKE_LEASE_MODEL })).status === "idle") break;
  await enterTerms(owner, lv.id, { tenantNames: [resident], premises: `${room}, Calle Ejemplo 1`, termType: "periodic", start: "2026-03-01", rentMinor: 72000, currency: "EUR", frequency: "monthly", dueDay: "1" });
  const act = await activate(owner, lv.id, "part");
  if (act.error) throw new Error(`${room}: ${act.error.message}`);
  tenancies[room] = lv.tenancy_id;
}

beforeAll(async () => {
  const o = await createTestUser("coliving-owner");
  const ws = await createWorkspace("Co-living");
  workspaceId = ws.id;
  await grant(ws.id, o, "owner", "Owner (test)");
  owner = await signIn(o);
  const p = await owner.rpc("create_property", { p_workspace_id: ws.id, p_label: `Co-living house ${runId} (fictional)`, p_jurisdiction_code: "ES-MD", p_timezone: "Europe/Madrid", p_currency: "EUR" });
  if (p.error) throw new Error(p.error.message);
  propertyId = p.data.id;
  await space("Room A", "bedroom", "private");
  await space("Room A bathroom", "bathroom", "private", "Room A");
  await space("Room B", "bedroom", "private");
  await space("Room C", "bedroom", "private");
  await space("Shared kitchen", "kitchen", "shared");
  for (;;) if ((await processNextLeaseExtraction({ db: admin(), llm: fakeLeaseModel(), model: FAKE_LEASE_MODEL })).status === "idle") break;
  await roomAgreement("Room A", "Ana Example (fictional)");
  await roomAgreement("Room B", "Ben Example (fictional)");
  await roomAgreement("Room C", "Cai Example (fictional)");
});

describe("co-living: several room agreements on one property", () => {
  it("three room agreements are active at the same time, each with its own rent", async () => {
    const { data } = await owner.from("tenancies").select("id, status, scope, label").eq("property_id", propertyId).eq("status", "active");
    expect(data).toHaveLength(3);
    expect(data!.every((t) => t.scope === "part")).toBe(true);
    // Labels come from the confirmed tenants, not the upload label.
    expect(data!.map((t) => t.label).sort()).toEqual(["Room A", "Room B", "Room C"]);
    const f = await tenancyFinance(owner, workspaceId, tenancies["Room A"]!, "2026-12-03");
    expect(f.balance).toMatchObject({ currency: "EUR", expectedToDateMinor: 10 * 72000 });
  });

  it("room rights are recorded by an owner; an exclusive room cannot be given twice", async () => {
    for (const room of ["Room A", "Room B", "Room C"]) {
      expect((await owner.rpc("record_space_right", { p_tenancy_id: tenancies[room]!, p_space_id: spaces[room]!, p_kind: "exclusive" })).error).toBeNull();
      expect((await owner.rpc("record_space_right", { p_tenancy_id: tenancies[room]!, p_space_id: spaces["Shared kitchen"]!, p_kind: "shared" })).error).toBeNull();
    }
    const clash = await owner.rpc("record_space_right", { p_tenancy_id: tenancies["Room B"]!, p_space_id: spaces["Room A"]!, p_kind: "exclusive" });
    expect(clash.error?.message).toBe("space_exclusively_held");
    const shared = await owner.rpc("record_space_right", { p_tenancy_id: tenancies["Room B"]!, p_space_id: spaces["Room A"]!, p_kind: "shared" });
    expect(shared.error?.message).toBe("space_exclusively_held");
  });

  it("a leak in Room A's private bathroom affects only Room A's agreement", async () => {
    const r = await owner.rpc("open_maintenance_case", { p_property_id: propertyId, p_title: "Leak under the basin", p_category: "plumbing", p_urgency: "urgent", p_space_ids: [spaces["Room A bathroom"]!] });
    expect(r.error).toBeNull();
    const d = await getCase(owner, workspaceId, (r.data as { case: { id: string } }).case.id);
    expect(d.affected.map((a) => [a.label, a.basis])).toEqual([["Room A", "exclusive_space"]]);
  });

  it("a broken fridge in the shared kitchen affects all three agreements", async () => {
    const r = await owner.rpc("open_maintenance_case", { p_property_id: propertyId, p_title: "Fridge not cooling", p_category: "appliance", p_urgency: "routine", p_space_ids: [spaces["Shared kitchen"]!] });
    const d = await getCase(owner, workspaceId, (r.data as { case: { id: string } }).case.id);
    expect(d.affected.map((a) => [a.label, a.basis]).sort()).toEqual([["Room A", "shared_space"], ["Room B", "shared_space"], ["Room C", "shared_space"]]);
    // Who pays is not derived from occupancy.
    expect(d.case.responsibilityStatus).toBe("not_assessed");
  });

  it("a report with no location lists room agreements as 'location to confirm'", async () => {
    const r = await owner.rpc("open_maintenance_case", { p_property_id: propertyId, p_title: "Strange smell", p_category: "other", p_urgency: "routine" });
    const d = await getCase(owner, workspaceId, (r.data as { case: { id: string } }).case.id);
    expect(new Set(d.affected.map((a) => a.basis))).toEqual(new Set(["location_unknown"]));
  });
});
