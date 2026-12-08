
import { beforeAll, describe, expect, it } from "vitest";

import { AgentDbError, call, createAgentClient, isVersionConflict, type AgentClient } from "../../src/integrations/supabase/agent-db";
import { SmsAdapter } from "../../src/integrations/sms/adapter";
import { FakeSmsProvider } from "../../src/integrations/sms/fake-provider";
import { SupabaseSmsStore } from "../../src/integrations/sms/supabase-store";
import { InMemoryLegalCaseStore, type LegalCaseEvent } from "../../src/intelligence/legal/case-store";
import { SupabaseLegalCaseStore } from "../../src/intelligence/legal/supabase-case-store";
import { createHash } from "node:crypto";

import { LEASE_BUCKET, currentLeaseVersion, loadLeaseFromStorage, saveLeaseRules } from "../../src/intelligence/lease-storage";
import { SupabaseMaintenanceContacts } from "../../src/intelligence/maintenance/contacts";
import type { LlmClient } from "../../src/intelligence/llm";
import { newIntake } from "../../src/intelligence/maintenance/intake";
import { RecordingAlertSink, SafetyDesk } from "../../src/intelligence/safety/desk";
import { SupabaseSafetyIncidentStore } from "../../src/intelligence/safety/supabase-incident-store";
import {
  SupabaseConversationStore,
  SupabaseMaintenanceRecords,
  loadAgentProperty,
  loadLeaseRulesFromDb,
  urgentSafetyTradie,
} from "../../src/intelligence/supabase-stores";
import { TestLineResponder } from "../../src/intelligence/test-line-responder";
import { listInbox, resolveReviewFlag } from "../../src/modules/cases";
import { admin, anonClient, createTestUser, createWorkspace, grant, runId, signIn, stack, type UserClient } from "../support/local";
import { activate, enterTerms } from "../support/tenancy";

/**
 * The agent records and agent commands (migrations 20261203220000 and
 * 20261203220100) through the real Data API: only the secret key can call
 * the commands, members can only read their own workspace's rows, and every
 * Supabase-backed agent store round-trips what the agents write.
 * Synthetic data only.
 */

const LINE = `+1555${runId.replace(/\D/g, "").padEnd(7, "0").slice(0, 7)}`;
const TENANT = "+15550000001";
const OWNER = "+15550000002";

let db: AgentClient;
let workspaceId: string;
let propertyId: string;
let endpointId: string;
let member: UserClient;
let editor: UserClient;
let outsider: UserClient;

beforeAll(async () => {
  db = createAgentClient({ url: stack().apiUrl, secretKey: stack().secretKey });
  const ws = await createWorkspace("Agent records");
  workspaceId = ws.id;
  const p = await admin().rpc("admin_create_property", {
    p_workspace_id: workspaceId,
    p_label: "Agent test home",
    p_jurisdiction_code: "US-CA",
    p_timezone: "America/Los_Angeles",
    p_currency: "USD",
  });
  if (p.error || !p.data) throw new Error(p.error?.message);
  propertyId = p.data.id;
  const ep = (await call(db, "agent_register_endpoint", {
    p_property_id: propertyId,
    p_provider: "telnyx",
    p_channel: "sms",
    p_address: LINE,
  })) as { id: string };
  endpointId = ep.id;
  await call(db, "agent_set_contact", { p_property_id: propertyId, p_channel: "sms", p_address: OWNER, p_role: "owner" });

  const [m, o, e] = await Promise.all([createTestUser("agent-member"), createTestUser("agent-outsider"), createTestUser("agent-editor")]);
  await grant(workspaceId, m, "viewer", "Member (test)");
  // Admin: Phase 2 activation is an owner or admin decision (the same member uploads, reviews and activates here).
  await grant(workspaceId, e, "admin", "Editor (test)");
  editor = await signIn(e);
  const other = await createWorkspace("Agent other");
  await grant(other.id, o, "owner", "Outsider (test)");
  [member, outsider] = await Promise.all([signIn(m), signIn(o)]);
});

describe("access", () => {
  it("refuses agent commands to anon and to signed-in members", async () => {
    for (const client of [anonClient(), member]) {
      const { error } = await client.rpc("agent_property_context", { p_property_id: propertyId });
      expect(error).not.toBeNull();
    }
  });

  it("lets members read their workspace's agent records and nobody else's", async () => {
    const store = new SupabaseSmsStore(db, endpointId);
    await store.saveInbound(
      { channel: "sms", providerMessageId: `in-${runId}-rls`, from: TENANT, to: LINE, body: "hello", media: [], receivedAt: new Date(), redacted: [] },
      { raw: true },
    );
    const mine = await member.from("messages").select("id, body").eq("property_id", propertyId);
    expect(mine.data?.some((r) => r.body === "hello")).toBe(true);
    const theirs = await outsider.from("messages").select("id").eq("property_id", propertyId);
    expect(theirs.data).toEqual([]);
  });

  it("does not let members write agent tables directly", async () => {
    const { error } = await member.from("review_flags").insert({
      workspace_id: workspaceId,
      property_id: propertyId,
      endpoint_id: endpointId,
      contact_address: TENANT,
      reason: "x",
    });
    expect(error).not.toBeNull();
  });
});

describe("SMS store", () => {
  it("detects webhook retries, keeps consent history and delivery status", async () => {
    const store = new SupabaseSmsStore(db, endpointId);
    const id = `in-${runId}-1`;
    expect(await store.markInboundSeen(id)).toBe(true);
    expect(await store.markInboundSeen(id)).toBe(false);

    const at = new Date("2026-12-03T10:00:00Z");
    await store.appendConsent({ phone: TENANT, status: "opted_in", method: "first_reply", sourceMessageId: id, at });
    await store.appendConsent({ phone: TENANT, status: "opted_out", method: "keyword", at: new Date(at.getTime() + 1000) });
    const history = await store.consentHistory(TENANT);
    expect(history.map((h) => h.status)).toEqual(["opted_in", "opted_out"]);

    await store.saveOutbound(
      { channel: "sms", id: `out-${runId}-1`, to: OWNER, from: LINE, body: "hi owner", purpose: "landlord" },
      [{ text: "hi owner", providerMessageId: `prov-${runId}-1` }],
    );
    await store.saveDelivery({ providerMessageId: `prov-${runId}-1`, status: "delivered", at: new Date() });
    const parts = await member.from("message_parts").select("delivery_status").eq("provider_message_id", `prov-${runId}-1`);
    expect(parts.data?.[0]?.delivery_status).toBe("delivered");
    await store.flagForReview(TENANT, "possible opt-out in free text", id);
  });

  it("runs the real adapter end to end", async () => {
    const store = new SupabaseSmsStore(db, endpointId);
    const adapter = new SmsAdapter(new FakeSmsProvider(), store, {
      senderName: "Test landlord",
      helpContact: "reply here",
      liveSendsEnabled: false,
      allowedRecipients: [],
    });
    const out = await adapter.handleEvent({
      type: "inbound",
      message: { channel: "sms", providerMessageId: `in-${runId}-2`, from: "+15550000009", to: LINE, body: "the sink leaks", media: [], receivedAt: new Date(), redacted: [] },
      raw: {},
    } as never);
    expect(out?.action).toBe("pipeline");
    const again = await adapter.handleEvent({
      type: "inbound",
      message: { channel: "sms", providerMessageId: `in-${runId}-2`, from: "+15550000009", to: LINE, body: "the sink leaks", media: [], receivedAt: new Date(), redacted: [] },
      raw: {},
    } as never);
    expect(again?.action).toBe("duplicate");
  });
});

describe("conversation state", () => {
  it("round-trips the session and refuses a stale save", async () => {
    const store = new SupabaseConversationStore(db, endpointId);
    const a = await store.load(TENANT);
    a.session.turns.push({ role: "user", content: "hi" });
    a.session.lastResponder = "general";
    const ref = await store.save(TENANT, a.session, a.ref);
    expect(ref.version).toBe((a.ref.version ?? 0) + 1);
    const b = await store.load(TENANT);
    expect(b.session.turns).toEqual([{ role: "user", content: "hi" }]);
    await expect(store.save(TENANT, b.session, a.ref)).rejects.toSatisfy(isVersionConflict);
  });
});

describe("legal cases", () => {
  it("answers the same as the in-memory store", async () => {
    const caseId = crypto.randomUUID();
    const t = (s: number) => new Date(Date.UTC(2026, 11, 3, 10, 0, s)).toISOString();
    const events: LegalCaseEvent[] = [
      { type: "opened", at: t(0), caseId, propertyId, tenantContact: TENANT, categories: ["lawyer_court_agency"], sensitive: false },
      { type: "tenant_message", at: t(1), caseId, text: "they want me out", categories: ["lawyer_court_agency", "accommodation"] },
      { type: "owner_alert", at: t(2), caseId, kind: "legal_new", recipient: "owner", sent: true },
      { type: "owner_acknowledged", at: t(3), caseId, by: "owner" },
    ];
    const sb = new SupabaseLegalCaseStore(db, propertyId);
    const mem = new InMemoryLegalCaseStore();
    for (const e of events) {
      await sb.append(e);
      await mem.append(e);
    }
    expect(await sb.get(caseId)).toEqual(await mem.get(caseId));
    expect((await sb.listOpen()).map((c) => c.id)).toContain(caseId);
    expect((await sb.forTenant(TENANT)).map((c) => c.id)).toContain(caseId);
    const row = await member.from("legal_cases").select("status, sensitive, protected_activity").eq("id", caseId).single();
    expect(row.data).toEqual({ status: "acknowledged", sensitive: true, protected_activity: true });
    await expect(member.from("legal_case_events").delete().eq("case_id", caseId)).resolves.toMatchObject({ data: null });
    expect((await sb.get(caseId))?.events).toHaveLength(4);
  });
});

describe("safety incidents", () => {
  it("persists incidents, texts and alert attempts across desk instances", async () => {
    let now = new Date("2026-12-03T10:00:00Z");
    const desk = () =>
      new SafetyDesk({
        numbers: { emergency: "911", crisis: "988" },
        propertyLabel: "Agent test home",
        contacts: { owner: OWNER },
        sink: new RecordingAlertSink(),
        store: new SupabaseSafetyIncidentStore(db, propertyId),
        now: () => now,
      });
    const tenant = "+15550000003";
    const first = await desk().handle(tenant, "I smell gas in the kitchen", ["gas"]);
    now = new Date(now.getTime() + 60_000);
    expect((await desk().openIncident(tenant))?.id).toBe(first.incident.id);
    await desk().handle(tenant, "still smells", []);
    now = new Date(now.getTime() + 15 * 60_000);
    await desk().tick();
    const inc = await new SupabaseSafetyIncidentStore(db, propertyId).get(first.incident.id);
    expect(inc?.texts).toEqual(["I smell gas in the kitchen", "still smells"]);
    expect(inc?.ownerRealerted).toBe(true);
    expect(inc?.log.length).toBeGreaterThanOrEqual(3);
    expect(await desk().acknowledge(first.incident.id)).toBe(true);
    expect((await new SupabaseSafetyIncidentStore(db, propertyId).get(first.incident.id))?.status).toBe("acknowledged");
  });
});

describe("maintenance requests", () => {
  it("records the request and each proposal version once", async () => {
    const records = new SupabaseMaintenanceRecords(db, propertyId);
    const intake = { ...newIntake(), summary: "Kitchen sink leaks", category: "plumbing" as const };
    await records.save(TENANT, intake);
    await records.save(TENANT, { ...intake, status: "logged", version: 1, loggedAt: new Date().toISOString() });
    await records.recordProposal({ ...intake, version: 1 }, { any: "proposal" } as never);
    await records.recordProposal({ ...intake, version: 1 }, { any: "proposal" } as never);
    const row = await member.from("maintenance_requests").select("status, category, proposal_version").eq("id", intake.requestId).single();
    expect(row.data).toEqual({ status: "logged", category: "plumbing", proposal_version: 1 });
    const proposals = await member.from("maintenance_proposals").select("id").eq("request_id", intake.requestId);
    expect(proposals.data).toHaveLength(1);
  });
});

describe("leases", () => {
  it("reads the lease only from its verified M3 document and keeps reviewed rules", async () => {
    // One lease path (consolidation): a member uploads the document, the
    // worker verifies it, and the agent reads only those verified bytes.
    const bytes = Buffer.from(`Synthetic lease ${runId}. Clause 7: no pets without written consent.`);
    const reserved = await editor.rpc("reserve_lease_document", {
      p_property_id: propertyId, p_original_name: "synthetic-lease.txt", p_media_type: "text/plain",
      p_byte_size: bytes.length, p_sha256: createHash("sha256").update(bytes).digest("hex"), p_tenancy_label: "Synthetic tenancy",
    });
    expect(reserved.error).toBeNull();
    const doc = (reserved.data as { document: { id: string; object_key: string } }).document;
    expect((await editor.storage.from(LEASE_BUCKET).upload(doc.object_key, bytes, { contentType: "text/plain" })).error).toBeNull();
    expect((await editor.rpc("finalize_lease_document", { p_document_id: doc.id, p_tenancy_label: "Synthetic tenancy" })).error).toBeNull();
    // A draft (unverified, not activated) lease is invisible to agents.
    expect(await currentLeaseVersion(db, propertyId)).toBeUndefined();
    await call(db, "agent_verify_document", { p_document_id: doc.id, p_ok: true });
    // Phase 2: an uploaded lease is a draft with no operational effect until an owner activates it.
    expect(await currentLeaseVersion(db, propertyId)).toBeUndefined();
    const { data: proposed } = await editor.from("lease_versions").select("id").eq("source_document_id", doc.id).single();
    await enterTerms(editor, proposed!.id, {
      tenantNames: ["Agent Test Tenant"], premises: "1 Synthetic Way", termType: "periodic", start: "2026-01-01",
      rentMinor: 100000, currency: "USD", frequency: "monthly", dueDay: "1",
    });
    expect((await activate(editor, proposed!.id)).error).toBeNull();
    const lease = (await currentLeaseVersion(db, propertyId))!;
    expect(lease.source_document_id).toBe(doc.id);
    expect((await loadLeaseFromStorage(db, lease)).data).toContain("Clause 7");
    // Another workspace's member cannot read it.
    const denied = await outsider.storage.from(LEASE_BUCKET).download(doc.object_key);
    expect(denied.data).toBeNull();
    // The removed CLI path (own bucket, own object key) is gone.
    const removed = await db.rpc("agent_record_lease_version" as never, { p_property_id: propertyId } as never);
    expect(removed.error).not.toBeNull();
    expect((await admin().storage.getBucket("lease-documents")).data).toBeNull();

    const setId = await saveLeaseRules(db, lease.id, {
      schemaVersion: 1,
      propertyId,
      leaseVersion: { id: lease.id, title: lease.title, sourceSha256: lease.source_sha256, verificationStatus: "proposed" },
      extractedBy: { agentId: "lease-rules-extractor", agentVersion: "0.2", model: "test" },
      extractedAt: new Date().toISOString(),
      rules: [
        { id: "R1", topic: "pets", clause: "Clause 7", effect: "needs_consent", statement: "Pets need written consent.", evidence: [{ locator: "chars 0-60", excerpt: "no pets without written consent" }], verificationStatus: "proposed" },
        { id: "R2", topic: "other", clause: null, effect: "info", statement: "It is synthetic.", evidence: [{ locator: "chars 0-20", excerpt: "Synthetic lease" }], verificationStatus: "proposed" },
      ],
    });
    await call(db, "agent_review_lease_rules", { p_rule_set_id: setId, p_rule_keys: ["R2"], p_status: "rejected", p_reviewer_label: "test" });
    await expect(
      call(db, "agent_review_lease_rules", { p_rule_set_id: setId, p_rule_keys: ["R1", "R9"], p_status: "verified", p_reviewer_label: "test" }),
    ).rejects.toBeInstanceOf(AgentDbError);
    const rules = await loadLeaseRulesFromDb(db, propertyId);
    expect(rules?.rules.map((r) => [r.id, r.verificationStatus])).toEqual([
      ["R1", "proposed"],
      ["R2", "rejected"],
    ]);
  });
});

describe("test line responder on Supabase", () => {
  it("keeps the conversation and safety incident in Supabase across restarts", async () => {
    const setup = await loadAgentProperty(db, propertyId);
    expect(setup.safetyContacts.owner).toBe(OWNER);
    const llm: LlmClient = { complete: async () => { throw new Error("no model in this test"); } } as never;
    const make = () =>
      new TestLineResponder({
        model: "m",
        directorModel: "m",
        property: setup.context,
        llm,
        safety: { contacts: setup.safetyContacts, store: new SupabaseSafetyIncidentStore(db, propertyId) },
        legalCases: new SupabaseLegalCaseStore(db, propertyId),
        conversations: new SupabaseConversationStore(db, endpointId),
        maintenanceRecords: new SupabaseMaintenanceRecords(db, propertyId),
      });
    const tenant = "+15550000004";
    const r1 = await make().respond(tenant, "there is smoke coming from the outlet");
    expect(r1.responder).toBe("safety");
    // A new process: the open incident still holds follow-ups, with no model call.
    const r2 = await make().respond(tenant, "it's getting worse");
    expect(r2.responder).toBe("safety");
    expect(r2.incident?.id).toBe(r1.incident?.id);
    const conv = await new SupabaseConversationStore(db, endpointId).load(tenant);
    expect(conv.session.turns).toHaveLength(4);
  });
});

describe("landlord follow-ups (audit H3)", () => {
  it("saves the hand-off for the owner's Inbox, and only members who can edit mark it done", async () => {
    const setup = await loadAgentProperty(db, propertyId);
    const store = new SupabaseSmsStore(db, endpointId);
    const down: LlmClient = { complete: async () => { throw new Error("model_timeout"); } } as never;
    const responder = new TestLineResponder({
      model: "m",
      directorModel: "m",
      property: setup.context,
      llm: down,
      conversations: new SupabaseConversationStore(db, endpointId),
      followUps: { record: (contact, reason) => store.flagForReview(contact, reason) },
    });
    const r = await responder.respond("+15550000005", "when do the bins go out?");
    expect(r.handOff).toMatchObject({ saved: true, notified: false });
    expect(r.text).toMatch(/landlord will follow up/);

    const inbox = await listInbox(editor, workspaceId);
    const item = inbox.find((e) => e.kind === "review_flag" && e.title === "A tenant is waiting for your reply");
    expect(item?.detail).toContain('They wrote: "when do the bins go out?"');
    expect(item?.version).toBe(1);

    const meta = { correlationId: crypto.randomUUID() };
    // A viewer can read it but not close it; another workspace's owner cannot even see it.
    await expect(resolveReviewFlag(member, item!.id, 1, meta)).rejects.toMatchObject({ status: 403 });
    await expect(resolveReviewFlag(outsider, item!.id, 1, meta)).rejects.toMatchObject({ status: 404 });
    await expect(resolveReviewFlag(editor, item!.id, 2, meta)).rejects.toMatchObject({ status: 409 });
    const done = await resolveReviewFlag(editor, item!.id, 1, meta);
    expect(done.status).toBe("resolved");
    expect((await listInbox(editor, workspaceId)).some((e) => e.id === item!.id)).toBe(false);
    const audit = await editor.from("audit_events").select("event_type").eq("entity_id", item!.id);
    expect(audit.data?.map((a) => a.event_type).sort()).toEqual(["review.flagged", "review.resolved"]);
  });
});

describe("one contractor directory (consolidation)", () => {
  it("refuses the withdrawn urgent_tradie channel contact and finds the safety tradie in maintenance contacts", async () => {
    await expect(call(db, "agent_set_contact", { p_property_id: propertyId, p_channel: "sms", p_address: "+15555550199", p_role: "urgent_tradie" })).rejects.toThrow();
    expect(await urgentSafetyTradie(db, propertyId)).toBeUndefined();
    await new SupabaseMaintenanceContacts(db).save(workspaceId, {
      name: `Fictional Gas Safety ${runId}`,
      propertyIds: [propertyId],
      methods: [{ method: "sms", address: "+15555550142", availability: "any_time" }],
      services: [{ category: "safety", urgencies: ["emergency"] }],
    });
    expect(await urgentSafetyTradie(db, propertyId)).toBe("+15555550142");
    const contacts = (await loadAgentProperty(db, propertyId)).safetyContacts;
    expect(await contacts.resolveUrgentTradie?.()).toBe("+15555550142");
  });
});

describe("raw payload retention (consolidation)", () => {
  it("only the agent runtime may purge, within a 30-day bound", async () => {
    expect((await member.rpc("agent_purge_raw_payloads" as never, { p_older_than_days: 30 } as never)).error).not.toBeNull();
    expect(await call(db, "agent_purge_raw_payloads", { p_older_than_days: 30 })).toBeGreaterThanOrEqual(0);
    await expect(call(db, "agent_purge_raw_payloads", { p_older_than_days: 365 })).rejects.toThrow();
  });
});
