import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { executeApprovedActions, fakeSender } from "../../src/intelligence/action-executor";
import { SupabaseMaintenanceContacts } from "../../src/intelligence/maintenance/contacts";
import { SupabaseOutboundApprovals } from "../../src/intelligence/outbound-approvals";
import { call } from "../../src/integrations/supabase/agent-db";
import { admin, createTestUser, createWorkspace, grant, runId, signIn, type UserClient } from "../support/local";

/**
 * Phase 2 operations through the real Data API: one outbound-action approval
 * lifecycle enforced by the database, dispatches that cannot be sent without
 * it, and maintenance cases above logged requests. Fake sending only.
 */

let owner: UserClient;
let editor: UserClient;
let viewer: UserClient;
let outsider: UserClient;
let workspaceId: string;
let propertyId: string;
let contactId: string;
const db = () => admin() as never;

async function logRequest(summary: string): Promise<string> {
  const id = randomUUID();
  const t = new Date().toISOString();
  await call(db(), "agent_save_maintenance_request", {
    p_property_id: propertyId,
    p_contact: `+1555555${Math.floor(1000 + Math.random() * 8999)}`,
    p_request: { requestId: id, status: "logged", version: 1, category: "plumbing", urgency: "routine", summary, language: "en",
      spaceIds: [], assetIds: [], openedAt: t, updatedAt: t, loggedAt: t },
  } as never);
  return id;
}

async function openDispatch(requestId: string, extra: Record<string, unknown> = {}) {
  return (await call(db(), "agent_open_dispatch", {
    p_property_id: propertyId, p_request_id: requestId,
    p_dispatch: { attemptNo: 1, contactName: "Fictional Plumbing", method: "sms", address: "+15555550101", status: "awaiting_owner",
      replyCode: `C${Math.floor(100 + Math.random() * 899)}`, deadlineAt: new Date(Date.now() + 86400_000).toISOString(), ...extra },
  } as never)) as { dispatchId: string; version: number; status: string };
}

async function auditCount() {
  const { count } = await owner.from("audit_events").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId);
  return count ?? 0;
}

beforeAll(async () => {
  const [o, e, v, x] = await Promise.all([createTestUser("ops-owner"), createTestUser("ops-editor"), createTestUser("ops-viewer"), createTestUser("ops-outsider")]);
  const ws = await createWorkspace("Operations");
  const other = await createWorkspace("Operations outsider");
  workspaceId = ws.id;
  await grant(ws.id, o, "owner", "Owner (test)");
  await grant(ws.id, e, "editor", "Editor (test)");
  await grant(ws.id, v, "viewer", "Viewer (test)");
  await grant(other.id, x, "owner", "Outsider (test)");
  [owner, editor, viewer, outsider] = await Promise.all([signIn(o), signIn(e), signIn(v), signIn(x)]);
  const p = await owner.rpc("create_property", {
    p_workspace_id: ws.id, p_label: `Ops house ${runId} (fictional)`, p_jurisdiction_code: "AU-NSW", p_timezone: "Australia/Sydney", p_currency: "AUD",
  });
  if (p.error) throw new Error(p.error.message);
  propertyId = p.data.id;
  const saved = await new SupabaseMaintenanceContacts(admin() as never).save(workspaceId, {
    name: `Fictional Plumbing ${runId}`, propertyIds: [propertyId],
    methods: [{ method: "sms", address: "+15555550142", availability: "any_time" }],
    services: [{ category: "plumbing", urgencies: ["routine", "urgent", "emergency"] }],
  });
  contactId = saved.contactId;
});

describe("contractor dispatch cannot be sent without a recorded owner approval", () => {
  let requestId: string;
  let dispatch: { dispatchId: string; version: number; status: string };
  let action: { id: string; payload_sha256: string; version: number };

  it("an attempt can no longer start as sent, nor move to sent on the agent's say-so", async () => {
    requestId = await logRequest("Kitchen tap dripping");
    await expect(openDispatch(requestId, { status: "sent" })).rejects.toThrow();
    dispatch = await openDispatch(requestId);
    expect(dispatch.status).toBe("awaiting_owner");
    await expect(call(db(), "agent_update_dispatch", { p_dispatch_id: dispatch.dispatchId, p_expected_version: dispatch.version, p_status: "sent", p_event: "sent" } as never))
      .rejects.toThrow(/owner_approval_required/);
    await expect(call(db(), "agent_update_dispatch", { p_dispatch_id: dispatch.dispatchId, p_expected_version: dispatch.version, p_status: "owner_declined", p_event: "owner_declined" } as never))
      .rejects.toThrow(/owner_decision_required/);
  });

  it("the agent proposes the exact message; members cannot call agent commands", async () => {
    const approvals = new SupabaseOutboundApprovals(admin() as never, propertyId);
    const proposed = await approvals.propose({ kind: "contractor_dispatch", subjectKind: "maintenance_dispatch", subjectId: dispatch.dispatchId,
      payload: { dispatchId: dispatch.dispatchId, requestId, method: "sms", to: "+15555550101", text: "Repair job: kitchen tap." }, summary: "Send the job" });
    expect(proposed.status).toBe("awaiting_approval");
    const { data } = await owner.from("outbound_actions").select("id, payload_sha256, version").eq("id", proposed.id).single();
    action = data!;
    expect((await owner.rpc("agent_begin_outbound_action" as never, { p_action_id: action.id, p_payload_sha256: action.payload_sha256, p_provider: "x" } as never)).error).toBeTruthy();
    await expect(approvals.begin(proposed, "fake")).rejects.toThrow(/action_not_approved/);
  });

  it("only an owner or admin approves, and only exactly what was shown", async () => {
    const before = await auditCount();
    expect((await editor.rpc("decide_outbound_action", { p_action_id: action.id, p_expected_version: action.version, p_decision: "approve", p_payload_sha256: action.payload_sha256 })).error).toBeTruthy();
    expect((await viewer.rpc("decide_outbound_action", { p_action_id: action.id, p_expected_version: action.version, p_decision: "approve", p_payload_sha256: action.payload_sha256 })).error).toBeTruthy();
    expect((await outsider.rpc("decide_outbound_action", { p_action_id: action.id, p_expected_version: action.version, p_decision: "approve", p_payload_sha256: action.payload_sha256 })).error?.message).toBe("not_found");
    expect((await owner.rpc("decide_outbound_action", { p_action_id: action.id, p_expected_version: action.version, p_decision: "approve", p_payload_sha256: "0".repeat(64) })).error?.message).toBe("payload_changed");
    expect(await auditCount()).toBe(before);
    const ok = await owner.rpc("decide_outbound_action", { p_action_id: action.id, p_expected_version: action.version, p_decision: "approve", p_payload_sha256: action.payload_sha256 });
    expect(ok.error).toBeNull();
    expect(ok.data).toMatchObject({ status: "approved" });
  });

  it("the executor begins once, with the approved hash; then the dispatch may be sent", async () => {
    const approvals = new SupabaseOutboundApprovals(admin() as never, propertyId);
    const [approved] = (await approvals.approved()).filter((a) => a.id === action.id);
    await expect(approvals.begin({ ...approved!, payload_sha256: "1".repeat(64) }, "fake")).rejects.toThrow(/payload_changed/);
    const executing = await approvals.begin(approved!, "fake");
    expect(executing.status).toBe("executing");
    await expect(approvals.begin(approved!, "fake")).rejects.toThrow(/action_not_approved/);
    const sent = (await call(db(), "agent_update_dispatch", { p_dispatch_id: dispatch.dispatchId, p_expected_version: dispatch.version, p_status: "sent", p_event: "sent" } as never)) as { status: string };
    expect(sent.status).toBe("sent");
    const done = await approvals.finish(executing, "confirmed", { providerRef: "fake:1", evidence: { channel: "sms" } });
    expect(done.status).toBe("confirmed");
    expect((await owner.from("outbound_actions").update({ status: "approved" }).eq("id", action.id).select()).data ?? []).toEqual([]);
  });

  it("a rejection declines the dispatch; an expired approval cannot be used", async () => {
    const r2 = await logRequest("Bathroom fan noisy");
    const d2 = await openDispatch(r2);
    const approvals = new SupabaseOutboundApprovals(admin() as never, propertyId);
    const a2 = await approvals.propose({ kind: "contractor_dispatch", subjectKind: "maintenance_dispatch", subjectId: d2.dispatchId,
      payload: { dispatchId: d2.dispatchId, text: "x" }, summary: "Send" });
    const rej = await owner.rpc("decide_outbound_action", { p_action_id: a2.id, p_expected_version: 1, p_decision: "reject", p_note: "I'll call someone myself" });
    expect(rej.error).toBeNull();
    const { data: d } = await owner.from("maintenance_dispatches").select("status").eq("id", d2.dispatchId).single();
    expect(d?.status).toBe("owner_declined");

    const r3 = await logRequest("Gate latch loose");
    const d3 = await openDispatch(r3);
    const a3 = await approvals.propose({ kind: "contractor_dispatch", subjectKind: "maintenance_dispatch", subjectId: d3.dispatchId,
      payload: { dispatchId: d3.dispatchId, text: "y" }, summary: "Send", expiresAt: new Date(Date.now() + 1500).toISOString() });
    await new Promise((r) => setTimeout(r, 2000));
    const late = await owner.rpc("decide_outbound_action", { p_action_id: a3.id, p_expected_version: 1, p_decision: "approve", p_payload_sha256: a3.payload_sha256 });
    // The expiry is recorded (not rolled back), and the attempt is cancelled so the request can move on.
    expect(late.error).toBeNull();
    expect(late.data).toMatchObject({ status: "expired" });
    const { data: persisted } = await owner.from("outbound_actions").select("status").eq("id", a3.id).single();
    expect(persisted?.status).toBe("expired");
    const { data: d3row } = await owner.from("maintenance_dispatches").select("status").eq("id", d3.dispatchId).single();
    expect(d3row?.status).toBe("cancelled");
  });

  it("a lost provider answer is recorded as unknown and never sent again", async () => {
    const r4 = await logRequest("Hot water slow");
    const d4 = await openDispatch(r4);
    const approvals = new SupabaseOutboundApprovals(admin() as never, propertyId);
    const a4 = await approvals.propose({ kind: "contractor_dispatch", subjectKind: "maintenance_dispatch", subjectId: d4.dispatchId,
      payload: { dispatchId: d4.dispatchId, text: "z" }, summary: "Send" });
    await owner.rpc("decide_outbound_action", { p_action_id: a4.id, p_expected_version: 1, p_decision: "approve", p_payload_sha256: a4.payload_sha256 });
    const ex = await approvals.begin(a4, "fake");
    const unknown = await approvals.finish(ex, "unknown", { failureCode: "provider_no_answer" });
    expect(unknown.status).toBe("unknown");
    expect((await approvals.approved()).map((a) => a.id)).not.toContain(a4.id);
    // The owner settles it: confirmed sent moves the attempt to sent in the same transaction.
    const { data: row } = await owner.from("outbound_actions").select("version").eq("id", a4.id).single();
    expect((await editor.rpc("decide_outbound_action", { p_action_id: a4.id, p_expected_version: row!.version, p_decision: "confirm_sent" })).error).toBeTruthy();
    const settled = await owner.rpc("decide_outbound_action", { p_action_id: a4.id, p_expected_version: row!.version, p_decision: "confirm_sent", p_note: "The plumber confirmed by phone" });
    expect(settled.data).toMatchObject({ status: "confirmed" });
    const { data: d4row } = await owner.from("maintenance_dispatches").select("status").eq("id", d4.dispatchId).single();
    expect(d4row?.status).toBe("sent");
  });

  it("an approved action whose attempt closes before execution is never sent", async () => {
    const r5 = await logRequest("Light switch sparking");
    const d5 = await openDispatch(r5);
    const approvals = new SupabaseOutboundApprovals(admin() as never, propertyId);
    const a5 = await approvals.propose({ kind: "contractor_dispatch", subjectKind: "maintenance_dispatch", subjectId: d5.dispatchId,
      payload: { dispatchId: d5.dispatchId, text: "w" }, summary: "Send" });
    await owner.rpc("decide_outbound_action", { p_action_id: a5.id, p_expected_version: 1, p_decision: "approve", p_payload_sha256: a5.payload_sha256 });
    await call(db(), "agent_update_dispatch", { p_dispatch_id: d5.dispatchId, p_expected_version: d5.version, p_status: "cancelled", p_event: "cancelled" } as never);
    const { data } = await owner.from("outbound_actions").select("status").eq("id", a5.id).single();
    expect(data?.status).toBe("revoked");
    await expect(approvals.begin(a5, "fake")).rejects.toThrow(/action_not_approved/);
  });
});

describe("maintenance cases", () => {
  let caseId: string;
  let requestId: string;

  it("a case opens from a logged request; the same request again returns the same case", async () => {
    requestId = await logRequest("Dishwasher leaking onto the kitchen floor");
    expect((await viewer.rpc("open_maintenance_case", { p_property_id: propertyId, p_maintenance_request_id: requestId })).error).toBeTruthy();
    const first = await editor.rpc("open_maintenance_case", { p_property_id: propertyId, p_maintenance_request_id: requestId });
    expect(first.error).toBeNull();
    const c = (first.data as { case: { id: string; repair_status: string; responsibility_status: string; category: string } }).case;
    caseId = c.id;
    expect(c).toMatchObject({ repair_status: "reported", responsibility_status: "not_assessed", category: "plumbing" });
    const again = await owner.rpc("open_maintenance_case", { p_property_id: propertyId, p_maintenance_request_id: requestId });
    expect(again.data).toMatchObject({ already_recorded: true, case: { id: caseId } });
    expect((await outsider.rpc("open_maintenance_case", { p_property_id: propertyId, p_maintenance_request_id: requestId })).error?.message).toBe("not_found");
  });

  it("contacting a contractor is a proposal until approved, then the shared executor sends it once", async () => {
    const p = await editor.rpc("propose_contractor_contact", { p_case_id: caseId, p_contact_id: contactId, p_method: "sms", p_message: "Can you look at a leaking dishwasher this week?" });
    expect(p.error).toBeNull();
    expect(p.data).toMatchObject({ status: "awaiting_approval", kind: "contractor_message" });
    const approvals = new SupabaseOutboundApprovals(admin() as never, propertyId);
    const sink = fakeSender();
    expect((await executeApprovedActions({ approvals, send: sink, provider: "fake" })).confirmed).toEqual([]);
    expect(sink.sink).toEqual([]);
    const ok = await owner.rpc("decide_outbound_action", { p_action_id: p.data!.id, p_expected_version: p.data!.version, p_decision: "approve", p_payload_sha256: p.data!.payload_sha256 });
    expect(ok.error).toBeNull();
    const report = await executeApprovedActions({ approvals, send: sink, provider: "fake" });
    expect(report.confirmed).toEqual([p.data!.id]);
    expect(sink.sink).toMatchObject([{ channel: "sms", to: "+15555550142", text: "Can you look at a leaking dishwasher this week?" }]);
    expect((await executeApprovedActions({ approvals, send: sink, provider: "fake" })).confirmed).toEqual([]);
    expect(sink.sink).toHaveLength(1);
  });

  it("repair status, cost and responsibility move independently; spending needs an owner's approval", async () => {
    const { data: c } = await owner.from("maintenance_cases").select("version").eq("id", caseId).single();
    const tri = await editor.rpc("update_maintenance_case", { p_case_id: caseId, p_expected_version: c!.version, p_repair_status: "triaged" });
    expect(tri.error).toBeNull();
    const bad = await editor.rpc("update_maintenance_case", { p_case_id: caseId, p_expected_version: tri.data!.version, p_repair_status: "closed" });
    expect(bad.error?.message).toBe("invalid_transition");
    const { data: party } = await owner.from("maintenance_contacts").select("party_id").eq("id", contactId).single();
    const q = await editor.rpc("record_case_quote", { p_case_id: caseId, p_contractor_party_id: party!.party_id, p_amount_minor: 18000, p_scope: "Replace inlet hose", p_received_on: "2026-12-03" });
    expect(q.error).toBeNull();
    const before = await auditCount();
    expect((await editor.rpc("decide_case_quote", { p_quote_id: q.data!.id, p_expected_version: q.data!.version, p_decision: "approve" })).error).toBeTruthy();
    expect(await auditCount()).toBe(before);
    const ok = await owner.rpc("decide_case_quote", { p_quote_id: q.data!.id, p_expected_version: q.data!.version, p_decision: "approve" });
    expect(ok.error).toBeNull();
    const out = ok.data as { case: { repair_status: string }; expense: { status: string; amount_minor: number; source_kind: string } };
    expect(out.case.repair_status).toBe("approved");
    expect(out.expense).toMatchObject({ status: "estimated", amount_minor: 18000, source_kind: "maintenance_case" });
    const { data: c2 } = await owner.from("maintenance_cases").select("version, responsibility_status").eq("id", caseId).single();
    expect(c2?.responsibility_status).toBe("not_assessed");
    const resp = await editor.rpc("set_case_responsibility", { p_case_id: caseId, p_expected_version: c2!.version, p_status: "disputed", p_party: "tenant", p_note: "Tenant says it was already leaking" });
    expect(resp.error).toBeNull();
    const done = await editor.rpc("update_maintenance_case", { p_case_id: caseId, p_expected_version: resp.data!.version, p_repair_status: "completed", p_completed_on: "2026-12-04" });
    expect(done.data).toMatchObject({ repair_status: "completed", responsibility_status: "disputed" });
  });
});

describe("review fixes: contractors must cover the property", () => {
  it("a quote from a party that is not a contractor for this property is refused", async () => {
    const r = await logRequest("Window stuck");
    const opened = await owner.rpc("open_maintenance_case", { p_property_id: propertyId, p_maintenance_request_id: r });
    const caseId = (opened.data as { case: { id: string } }).case.id;
    const stranger = await owner.rpc("create_party", { p_workspace_id: workspaceId, p_kind: "organization", p_display_name: `Not a contractor ${runId}` });
    const q = await owner.rpc("record_case_quote", { p_case_id: caseId, p_contractor_party_id: stranger.data!.id, p_amount_minor: 100, p_scope: "x", p_received_on: "2026-12-03" });
    expect(q.error?.message).toBe("invalid_reference");
  });
});

describe("owner reads", () => {
  it("the inbox, cases, requests and actions load for a member and are empty for an outsider", async () => {
    const { listInbox, listCases, listLoggedRequests, listActions, ownerOverview } = await import("../../src/modules/cases");
    for (const client of [owner, viewer]) {
      expect(Array.isArray(await listInbox(client, workspaceId))).toBe(true);
      expect((await listCases(client, workspaceId)).length).toBeGreaterThan(0);
      expect((await listLoggedRequests(client, workspaceId)).length).toBeGreaterThan(0);
      expect((await listActions(client, workspaceId)).length).toBeGreaterThan(0);
    }
    expect(await listCases(outsider, workspaceId)).toEqual([]);
    expect(await listInbox(outsider, workspaceId)).toEqual([]);
    const o = await ownerOverview(owner, workspaceId);
    expect(o.openCases).toBeGreaterThan(0);
  });
});
