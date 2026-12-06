import { beforeAll, describe, expect, it } from "vitest";

import { DOCUMENT_BUCKET, processNextLeaseExtraction } from "../../src/intelligence/lease-intake-worker";
import { LEASE, fakeLlm, sha } from "../support/fake-lease";
import { admin, createTestUser, createWorkspace, grant, runId, signIn, type UserClient } from "../support/local";
import { activate, enterTerms } from "../support/tenancy";

/**
 * Phase 2 lease lifecycle through the real Data API, Storage and the worker
 * (fake model): upload -> draft -> review -> activation -> amendment.
 * Uploading never creates rent obligations, supersedes an agreement,
 * creates participants or activates anything. Synthetic text only.
 */

let owner: UserClient;
let viewer: UserClient;
let outsider: UserClient;
let workspaceId: string;
let propertyId: string;

async function newProperty(label: string, currency = "USD"): Promise<string> {
  const p = await owner.rpc("create_property", {
    p_workspace_id: workspaceId,
    p_label: `${label} ${runId} (fictional)`,
    p_jurisdiction_code: "US-CA",
    p_timezone: "America/Los_Angeles",
    p_currency: currency,
  });
  if (p.error) throw new Error(p.error.message);
  return p.data.id;
}

async function upload(client: UserClient, property: string, body: string, opts: { intakeId?: string } = {}) {
  const bytes = Buffer.from(body);
  const reserved = await client.rpc("reserve_lease_document", {
    p_property_id: property,
    p_original_name: "lease.txt",
    p_media_type: "text/plain",
    p_byte_size: bytes.length,
    p_sha256: sha(bytes),
    p_tenancy_label: "Lease upload",
  });
  if (reserved.error) throw new Error(reserved.error.message);
  const doc = (reserved.data as { document: { id: string; object_key: string } }).document;
  const put = await client.storage.from(DOCUMENT_BUCKET).upload(doc.object_key, bytes, { contentType: "text/plain", upsert: false });
  if (put.error) throw new Error(put.error.message);
  const fin = await client.rpc("finalize_lease_document", { p_document_id: doc.id, ...(opts.intakeId ? { p_intake_id: opts.intakeId } : {}) });
  return { doc, error: fin.error, data: fin.data as { lease_version: { id: string; tenancy_id: string }; intake: { id: string; status: string } } | null };
}

const runWorker = async () => {
  for (;;) {
    const out = await processNextLeaseExtraction({ db: admin(), llm: fakeLlm(), model: "fake" });
    if (out.status === "idle") return;
  }
};

async function auditCount(): Promise<number> {
  const { count } = await owner.from("audit_events").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId);
  return count ?? 0;
}

async function blockers(client: UserClient, leaseVersionId: string): Promise<{ code: string; field?: string }[]> {
  const r = await client.rpc("lease_activation_check", { p_lease_version_id: leaseVersionId });
  if (r.error) throw new Error(r.error.message);
  return (r.data as { blockers: { code: string; field?: string }[] }).blockers;
}

async function verifyExtracted(leaseVersionId: string, fields: string[]) {
  for (const field of fields) {
    const { data } = await owner.from("fact_proposals").select("id, version").eq("lease_version_id", leaseVersionId)
      .eq("field_key", field).eq("status", "pending").single();
    const r = await owner.rpc("review_fact_proposal", { p_proposal_id: data!.id, p_expected_version: data!.version, p_decision: "verify" });
    if (r.error) throw new Error(`${field}: ${r.error.message}`);
  }
}

beforeAll(async () => {
  const [o, v, x] = await Promise.all([createTestUser("life-owner"), createTestUser("life-viewer"), createTestUser("life-outsider")]);
  const ws = await createWorkspace("Lifecycle");
  const other = await createWorkspace("Lifecycle outsider");
  workspaceId = ws.id;
  await grant(ws.id, o, "owner", "Owner (test)");
  await grant(ws.id, v, "viewer", "Viewer (test)");
  await grant(other.id, x, "owner", "Outsider (test)");
  [owner, viewer, outsider] = await Promise.all([signIn(o), signIn(v), signIn(x)]);
  propertyId = await newProperty("Lifecycle house");
  await runWorker();
});

describe("upload creates a draft with no operational effect", () => {
  let leaseVersionId: string;
  let tenancyId: string;

  it("finalising records a draft tenancy, a proposed version and an intake; nothing else", async () => {
    const res = await upload(owner, propertyId, `${LEASE}\nCopy ${runId}-a`);
    expect(res.error).toBeNull();
    leaseVersionId = res.data!.lease_version.id;
    tenancyId = res.data!.lease_version.tenancy_id;
    expect(res.data!.intake).toMatchObject({ status: "awaiting_review" });
    const { data: t } = await owner.from("tenancies").select("status, scope").eq("id", tenancyId).single();
    expect(t).toEqual({ status: "draft", scope: "whole_property" });
    const { data: lv } = await owner.from("lease_versions").select("status, confirmed_terms").eq("id", leaseVersionId).single();
    expect(lv).toEqual({ status: "proposed", confirmed_terms: null });
    const { count } = await owner.from("tenancy_participants").select("id", { count: "exact", head: true }).eq("tenancy_id", tenancyId);
    expect(count).toBe(0);
    expect((await admin().rpc("agent_current_lease", { p_property_id: propertyId })).data).toBeNull();
  });

  it("activation is refused before the document is verified and the terms confirmed, and leaves no records", async () => {
    const before = await auditCount();
    const codes = (await blockers(owner, leaseVersionId)).map((b) => b.code);
    expect(codes).toEqual(expect.arrayContaining(["document_not_verified", "term_not_confirmed"]));
    const r = await activate(owner, leaseVersionId);
    expect(r.error?.message).toBe("activation_blocked");
    expect(await auditCount()).toBe(before);
  });

  it("after extraction and review, only the missing essentials block activation", async () => {
    await runWorker();
    await verifyExtracted(leaseVersionId, ["tenant_names", "lease_start", "lease_end", "rent_amount", "rent_frequency", "rent_due_day"]);
    expect((await blockers(owner, leaseVersionId)).map((b) => b.field).sort()).toEqual(["premises_address", "term_type"]);
    // Terms the document does not state: entered by the owner, with a reason.
    const noReason = await owner.rpc("enter_lease_term", { p_lease_version_id: leaseVersionId, p_field_key: "term_type", p_value: "fixed", p_reason: "" });
    expect(noReason.error?.message).toBe("reason_required");
    expect((await viewer.rpc("enter_lease_term", { p_lease_version_id: leaseVersionId, p_field_key: "term_type", p_value: "fixed", p_reason: "x" })).error).toBeTruthy();
    for (const [key, value] of [["term_type", "fixed"], ["premises_address", "12 Test Street, Unit 3"]] as const) {
      const r = await owner.rpc("enter_lease_term", { p_lease_version_id: leaseVersionId, p_field_key: key, p_value: value, p_reason: "Not stated in the synthetic lease" });
      expect(r.error).toBeNull();
    }
    expect(await blockers(owner, leaseVersionId)).toEqual([]);
  });

  it("only an editor or above activates, with the current tenancy version", async () => {
    expect((await activate(viewer, leaseVersionId)).error).toBeTruthy();
    const { data: t } = await owner.from("tenancies").select("version").eq("id", tenancyId).single();
    const stale = await owner.rpc("activate_tenancy", { p_lease_version_id: leaseVersionId, p_expected_tenancy_version: t!.version + 1 });
    expect(stale.error?.message).toBe("version_conflict");
    expect((await outsider.rpc("activate_tenancy", { p_lease_version_id: leaseVersionId, p_expected_tenancy_version: t!.version })).error?.message).toBe("not_found");
    expect((await outsider.rpc("lease_activation_check", { p_lease_version_id: leaseVersionId })).error?.message).toBe("not_found");
  });

  it("activation is atomic: active tenancy, verified version with a frozen snapshot, participants, intake closed", async () => {
    const r = await activate(owner, leaseVersionId);
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ already_active: false, tenancy: { status: "active", start_on: "2026-01-01", end_on: "2026-12-31" } });
    const { data: lv } = await owner.from("lease_versions").select("status, effective_from, effective_to, confirmed_terms").eq("id", leaseVersionId).single();
    expect(lv).toMatchObject({ status: "verified", effective_from: "2026-01-01", effective_to: "2026-12-31" });
    const terms = (lv!.confirmed_terms as { terms: Record<string, { value: unknown; source: string }> }).terms;
    expect(terms.rent_amount).toMatchObject({ value: { amount_minor: 240000, currency: "USD" }, source: "document" });
    expect(terms.premises_address).toMatchObject({ source: "owner_entered" });
    const { data: parts } = await owner.from("tenancy_participants").select("role, status, parties(display_name)").eq("tenancy_id", tenancyId).order("role");
    expect(parts?.map((p) => [p.role, (p.parties as unknown as { display_name: string }).display_name])).toEqual([
      ["co_tenant", "Sam Sample"],
      ["leaseholder", "Alex Example"],
    ]);
    const { data: intake } = await owner.from("lease_intakes").select("status").eq("lease_version_id", leaseVersionId).single();
    expect(intake?.status).toBe("activated");
    const agentTerms = await admin().rpc("agent_lease_terms", { p_property_id: propertyId });
    expect(agentTerms.data).toMatchObject({ verified: { rent_amount: { amount_minor: 240000 } } });
  });

  it("activating again changes nothing", async () => {
    const before = await auditCount();
    const r = await activate(owner, leaseVersionId);
    expect(r.data).toMatchObject({ already_active: true });
    expect(await auditCount()).toBe(before);
  });

  it("an active agreement's terms are frozen: no new confirmations or re-reads", async () => {
    const enter = await owner.rpc("enter_lease_term", { p_lease_version_id: leaseVersionId, p_field_key: "grace_period_days", p_value: 3, p_reason: "late change" });
    expect(enter.error?.message).toBe("lease_not_under_review");
    const { data: lv } = await owner.from("lease_versions").select("source_document_id").eq("id", leaseVersionId).single();
    expect((await owner.rpc("request_lease_extraction", { p_document_id: lv!.source_document_id! })).error?.message).toBe("lease_not_under_review");
  });

  it("a second whole-property agreement overlapping the active one cannot be activated", async () => {
    const res = await upload(owner, propertyId, `${LEASE}\nCopy ${runId}-b`);
    expect(res.error).toBeNull();
    await runWorker();
    const second = res.data!.lease_version.id;
    await enterTerms(owner, second, { tenantNames: ["Other Person"], premises: "12 Test Street", termType: "periodic", start: "2026-06-01", rentMinor: 100000, currency: "USD", frequency: "monthly", dueDay: "1" });
    expect((await blockers(owner, second)).map((b) => b.code)).toContain("overlaps_active_tenancy");
    // The first agreement is untouched by the upload.
    const { data: lv } = await owner.from("lease_versions").select("status").eq("id", leaseVersionId).single();
    expect(lv?.status).toBe("verified");
  });

  describe("amendments", () => {
    let amendmentId: string;

    it("an amendment upload is proposed beside the agreement in force, which stays operative", async () => {
      const intake = await owner.rpc("start_lease_intake", { p_workspace_id: workspaceId, p_property_id: propertyId, p_amends_tenancy_id: tenancyId });
      expect(intake.error).toBeNull();
      const res = await upload(owner, propertyId, `${LEASE}\nAmendment ${runId}`, { intakeId: intake.data!.id });
      expect(res.error).toBeNull();
      amendmentId = res.data!.lease_version.id;
      expect(res.data!.lease_version.tenancy_id).toBe(tenancyId);
      const { data: versions } = await owner.from("lease_versions").select("id, status").eq("tenancy_id", tenancyId);
      expect(versions).toEqual(expect.arrayContaining([{ id: leaseVersionId, status: "verified" }, { id: amendmentId, status: "proposed" }]));
      expect((await admin().rpc("agent_lease_terms", { p_property_id: propertyId })).data).toMatchObject({ leaseVersionId });
      // Only one amendment under review at a time.
      const again = await owner.rpc("start_lease_intake", { p_workspace_id: workspaceId, p_property_id: propertyId, p_amends_tenancy_id: tenancyId });
      const res2 = await upload(owner, propertyId, `${LEASE}\nAmendment two ${runId}`, { intakeId: again.data!.id });
      expect(res2.error?.message).toBe("amendment_pending");
    });

    it("an amendment must start after the version it replaces", async () => {
      await runWorker();
      await enterTerms(owner, amendmentId, { tenantNames: ["Alex Example", "Jo Newcomer"], premises: "12 Test Street, Unit 3", termType: "fixed", start: "2026-01-01", end: "2027-06-30", rentMinor: 250000, currency: "USD", frequency: "monthly", dueDay: "1" });
      expect((await blockers(owner, amendmentId)).map((b) => b.code)).toContain("amendment_must_start_later");
      const r = await owner.rpc("enter_lease_term", { p_lease_version_id: amendmentId, p_field_key: "lease_start", p_value: "2026-07-01", p_reason: "Amendment starts in July" });
      expect(r.error).toBeNull();
      expect(await blockers(owner, amendmentId)).toEqual([]);
    });

    it("accepting it supersedes the old version the day before, carries forward and changes participants", async () => {
      const r = await activate(owner, amendmentId);
      expect(r.error).toBeNull();
      const { data: old } = await owner.from("lease_versions").select("status, effective_to").eq("id", leaseVersionId).single();
      expect(old).toEqual({ status: "superseded", effective_to: "2026-06-30" });
      const { data: t } = await owner.from("tenancies").select("status, start_on, end_on").eq("id", tenancyId).single();
      expect(t).toEqual({ status: "active", start_on: "2026-01-01", end_on: "2027-06-30" });
      const { data: parts } = await owner.from("tenancy_participants").select("status, effective_to, parties(display_name)").eq("tenancy_id", tenancyId);
      const byName = Object.fromEntries((parts ?? []).map((p) => [(p.parties as unknown as { display_name: string }).display_name, [p.status, p.effective_to]]));
      expect(byName).toEqual({ "Alex Example": ["active", null], "Sam Sample": ["ended", "2026-06-30"], "Jo Newcomer": ["active", null] });
      expect((await admin().rpc("agent_lease_terms", { p_property_id: propertyId })).data).toMatchObject({ leaseVersionId: amendmentId, verified: { rent_amount: { amount_minor: 250000 } } });
    });
  });
});

describe("document-first onboarding", () => {
  it("an intake can create a minimal property; discarding it archives that property and the draft", async () => {
    const start = await owner.rpc("start_lease_intake", {
      p_workspace_id: workspaceId, p_jurisdiction_code: "AU-NSW", p_timezone: "Australia/Sydney", p_currency: "AUD",
      p_idempotency_key: `intake-${runId}`,
    });
    expect(start.error).toBeNull();
    expect(start.data).toMatchObject({ creates_property: true, status: "awaiting_upload" });
    // Replaying the same request returns the same intake and property.
    const replay = await owner.rpc("start_lease_intake", {
      p_workspace_id: workspaceId, p_jurisdiction_code: "AU-NSW", p_timezone: "Australia/Sydney", p_currency: "AUD",
      p_idempotency_key: `intake-${runId}`,
    });
    expect(replay.data).toMatchObject({ id: start.data!.id, property_id: start.data!.property_id });
    const shell = start.data!.property_id;
    const { data: p } = await owner.from("properties").select("label, jurisdiction_code, currency, status").eq("id", shell).single();
    expect(p).toEqual({ label: "New property", jurisdiction_code: "AU-NSW", currency: "AUD", status: "active" });

    const res = await upload(owner, shell, `${LEASE}\nShell ${runId}`, { intakeId: start.data!.id });
    expect(res.error).toBeNull();
    // A USD rent on an AUD property cannot be activated.
    await runWorker();
    await enterTerms(owner, res.data!.lease_version.id, { tenantNames: ["Pat Example"], premises: "1 Example Lane", termType: "periodic", start: "2026-03-01", rentMinor: 50000, currency: "USD", frequency: "weekly", dueDay: "monday" });
    expect((await blockers(owner, res.data!.lease_version.id)).map((b) => b.code)).toContain("currency_mismatch");

    const { data: intake } = await owner.from("lease_intakes").select("id, version").eq("id", start.data!.id).single();
    expect((await viewer.rpc("discard_lease_intake", { p_intake_id: intake!.id, p_expected_version: intake!.version })).error).toBeTruthy();
    const discarded = await owner.rpc("discard_lease_intake", { p_intake_id: intake!.id, p_expected_version: intake!.version });
    expect(discarded.error).toBeNull();
    const { data: after } = await owner.from("properties").select("status").eq("id", shell).single();
    expect(after?.status).toBe("archived");
    const { data: t } = await owner.from("tenancies").select("status").eq("id", res.data!.lease_version.tenancy_id).single();
    expect(t?.status).toBe("discarded");
  });

  it("an outsider cannot start an intake in another workspace", async () => {
    const r = await outsider.rpc("start_lease_intake", { p_workspace_id: workspaceId, p_jurisdiction_code: "AU-NSW", p_timezone: "Australia/Sydney", p_currency: "AUD" });
    expect(r.error).toBeTruthy();
    const r2 = await outsider.rpc("start_lease_intake", { p_workspace_id: workspaceId, p_property_id: propertyId });
    expect(r2.error?.message).toBe("not_found");
  });
});

describe("concurrent activation", () => {
  const essentials = (name: string, start: string) => ({
    tenantNames: [name], premises: "5 Race Street", termType: "periodic" as const, start, rentMinor: 90000,
    currency: "USD", frequency: "monthly" as const, dueDay: "1",
  });

  async function readyDraft(property: string, tag: string, name: string, start: string): Promise<string> {
    const res = await upload(owner, property, `${LEASE}\nRace ${tag} ${runId}`);
    if (res.error) throw new Error(res.error.message);
    await runWorker();
    await enterTerms(owner, res.data!.lease_version.id, essentials(name, start));
    return res.data!.lease_version.id;
  }

  for (const round of [1, 2]) {
    it(`two simultaneous activations of one agreement apply it once (round ${round})`, async () => {
      const property = await newProperty(`Race same ${round}`);
      const lv = await readyDraft(property, `same-${round}`, `Racer ${round}`, "2026-02-01");
      const { data: before } = await owner.from("audit_events").select("id").eq("property_id", property).eq("event_type", "tenancy.activated");
      const [a, b] = await Promise.all([activate(owner, lv), activate(owner, lv)]);
      expect([a.error, b.error]).toEqual([null, null]);
      expect([a.data, b.data].map((d) => (d as { already_active: boolean }).already_active).sort()).toEqual([false, true]);
      const { data: after } = await owner.from("audit_events").select("id").eq("property_id", property).eq("event_type", "tenancy.activated");
      expect(after!.length - before!.length).toBe(1);
      const { count } = await owner.from("tenancy_participants").select("id", { count: "exact", head: true }).eq("property_id", property);
      expect(count).toBe(1);
    });

    it(`two overlapping whole-property agreements activated at once: exactly one wins (round ${round})`, async () => {
      const property = await newProperty(`Race overlap ${round}`);
      const first = await readyDraft(property, `ov-a-${round}`, `First ${round}`, "2026-02-01");
      const second = await readyDraft(property, `ov-b-${round}`, `Second ${round}`, "2026-03-01");
      const results = await Promise.all(round === 1 ? [activate(owner, first), activate(owner, second)] : [activate(owner, second), activate(owner, first)]);
      expect(results.filter((r) => r.error === null)).toHaveLength(1);
      expect(results.find((r) => r.error)?.error?.message).toBe("activation_blocked");
      const { count } = await owner.from("tenancies").select("id", { count: "exact", head: true }).eq("property_id", property).eq("status", "active");
      expect(count).toBe(1);
    });
  }
});

describe("review fixes", () => {
  it("an editor or above activates (not a viewer); owner-entered terms need a real reason", async () => {
    const e = await createTestUser("life-editor");
    await grant(workspaceId, e, "editor", "Editor (test)");
    const editor = await signIn(e);
    const property = await newProperty("Fixes house");
    const res = await upload(owner, property, `${LEASE}\nFixes ${runId}`);
    await runWorker();
    const lv = res.data!.lease_version.id;
    const short = await editor.rpc("enter_lease_term", { p_lease_version_id: lv, p_field_key: "term_type", p_value: "fixed", p_reason: "ok" });
    expect(short.error?.message).toBe("reason_required");
    await enterTerms(editor, lv, { tenantNames: ["Editor Entered"], premises: "3 Fix Street", termType: "periodic", start: "2026-02-01", rentMinor: 100000, currency: "USD", frequency: "monthly", dueDay: "1" });
    expect((await activate(viewer, lv)).error).toBeTruthy();
    expect((await activate(editor, lv)).error).toBeNull();
  });

  it("discarding an amendment frees the slot for the next one", async () => {
    const property = await newProperty("Amend fix house");
    const first = await upload(owner, property, `${LEASE}\nAmend base ${runId}`);
    await runWorker();
    await enterTerms(owner, first.data!.lease_version.id, { tenantNames: ["Base Tenant"], premises: "4 Fix Street", termType: "periodic", start: "2026-01-01", rentMinor: 100000, currency: "USD", frequency: "monthly", dueDay: "1" });
    expect((await activate(owner, first.data!.lease_version.id)).error).toBeNull();
    const tenancy = first.data!.lease_version.tenancy_id;
    const i1 = await owner.rpc("start_lease_intake", { p_workspace_id: workspaceId, p_property_id: property, p_amends_tenancy_id: tenancy });
    const a1 = await upload(owner, property, `${LEASE}\nAmend one ${runId}`, { intakeId: i1.data!.id });
    expect(a1.error).toBeNull();
    const { data: intake } = await owner.from("lease_intakes").select("id, version").eq("id", i1.data!.id).single();
    expect((await owner.rpc("discard_lease_intake", { p_intake_id: intake!.id, p_expected_version: intake!.version })).error).toBeNull();
    const { data: withdrawn } = await owner.from("lease_versions").select("status").eq("id", a1.data!.lease_version.id).single();
    expect(withdrawn?.status).toBe("withdrawn");
    const { data: t } = await owner.from("tenancies").select("status").eq("id", tenancy).single();
    expect(t?.status).toBe("active");
    const i2 = await owner.rpc("start_lease_intake", { p_workspace_id: workspaceId, p_property_id: property, p_amends_tenancy_id: tenancy });
    const a2 = await upload(owner, property, `${LEASE}\nAmend two ${runId}`, { intakeId: i2.data!.id });
    expect(a2.error).toBeNull();
  });

  it("a tenancy cannot be ended with a future date (a notice records a future end)", async () => {
    const { data: t } = await owner.from("tenancies").select("version").eq("id", (await owner.from("tenancies").select("id").eq("workspace_id", workspaceId).eq("status", "active").limit(1).single()).data!.id).single();
    const { data: row } = await owner.from("tenancies").select("id").eq("workspace_id", workspaceId).eq("status", "active").limit(1).single();
    const r = await owner.rpc("end_tenancy", { p_tenancy_id: row!.id, p_expected_version: t!.version, p_ended_on: "2099-01-01", p_reason: "vacated" });
    expect(r.error?.message).toBe("invalid_field");
  });
});
