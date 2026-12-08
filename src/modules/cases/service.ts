import type { SupabaseClient } from "@supabase/supabase-js";

import { LANDLORD_FOLLOW_UP_PREFIX } from "@/integrations/contracts/landlord-follow-up";
import type { Database } from "@/lib/supabase/database.types";
import { DomainError, fromDatabaseError } from "@/modules/governance";

import { deriveImpact } from "./impact";
import type { AffectedTenancy, PropertyCaseContext } from "./types";

/**
 * Persistent maintenance cases, approvals and the owner inbox (Phase 2).
 * Reads through RLS; writes through database commands. Liam's requests,
 * conversations, safety incidents and legal cases are read, never copied.
 */

type Client = SupabaseClient<Database>;

function fail(error: unknown): never {
  throw fromDatabaseError(error as { code?: string; message?: string; details?: string });
}

// ---------------------------------------------------------------- cases

export interface CaseRow {
  id: string;
  propertyId: string;
  propertyLabel: string;
  title: string;
  category: string;
  urgency: string;
  spaceIds: string[];
  locationCertainty: string;
  repairStatus: string;
  completedOn: string | null;
  responsibilityStatus: string;
  responsibilityParty: string | null;
  responsibilityNote: string | null;
  createdAt: string;
  version: number;
}

type CaseDb = Database["public"]["Tables"]["maintenance_cases"]["Row"];
const toCase = (c: CaseDb, propertyLabel = ""): CaseRow => ({
  id: c.id, propertyId: c.property_id, propertyLabel, title: c.title, category: c.category, urgency: c.urgency, spaceIds: c.space_ids,
  locationCertainty: c.location_certainty, repairStatus: c.repair_status, completedOn: c.completed_on,
  responsibilityStatus: c.responsibility_status, responsibilityParty: c.responsibility_party, responsibilityNote: c.responsibility_note,
  createdAt: c.created_at, version: c.version,
});

export const OPEN_REPAIR_STATUSES = ["reported", "triaged", "awaiting_quote", "awaiting_approval", "approved", "scheduled"];

export async function listCases(client: Client, workspaceId: string, opts: { propertyId?: string; openOnly?: boolean } = {}): Promise<CaseRow[]> {
  let q = client.from("maintenance_cases").select("*, properties(label)").eq("workspace_id", workspaceId).order("created_at", { ascending: false });
  if (opts.propertyId) q = q.eq("property_id", opts.propertyId);
  if (opts.openOnly) q = q.in("repair_status", OPEN_REPAIR_STATUSES);
  const { data, error } = await q;
  if (error) fail(error);
  return (data ?? []).map((c) => toCase(c as CaseDb, (c as unknown as { properties: { label: string } | null }).properties?.label ?? ""));
}

export interface RequestRow {
  id: string;
  propertyId: string;
  propertyLabel: string;
  summary: string;
  category: string;
  urgency: string;
  /** rule: code backs the urgency; model: only the assistant's reading; owner: a member set it. */
  urgencySource: string;
  loggedAt: string | null;
  caseId: string | null;
}

/** Logged maintenance requests (from the channels), with the case they are on, if any. */
export async function listLoggedRequests(client: Client, workspaceId: string): Promise<RequestRow[]> {
  const [reqs, reports] = await Promise.all([
    client.from("maintenance_requests").select("id, property_id, summary, category, urgency, urgency_source, logged_at, properties(label)")
      .eq("workspace_id", workspaceId).eq("status", "logged").order("logged_at", { ascending: false }).limit(200),
    client.from("case_reports").select("maintenance_request_id, case_id").eq("workspace_id", workspaceId).not("maintenance_request_id", "is", null),
  ]);
  if (reqs.error) fail(reqs.error);
  if (reports.error) fail(reports.error);
  const onCase = new Map((reports.data ?? []).map((r) => [r.maintenance_request_id!, r.case_id]));
  return (reqs.data ?? []).map((r) => ({
    id: r.id, propertyId: r.property_id, propertyLabel: (r as unknown as { properties: { label: string } | null }).properties?.label ?? "",
    summary: r.summary, category: r.category, urgency: r.urgency, urgencySource: r.urgency_source, loggedAt: r.logged_at, caseId: onCase.get(r.id) ?? null,
  }));
}

/** Sets a request's urgency (up or down). Editors and above; the assistant never overrides it (audit H1). */
export async function setRequestUrgency(client: Client, requestId: string, urgency: "routine" | "urgent" | "emergency", meta: Meta): Promise<{ id: string; urgency: string; urgencySource: string }> {
  const r = await client.rpc("set_request_urgency", { p_request_id: requestId, p_urgency: urgency, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  const row = r.data as { id: string; urgency: string; urgencySource: string };
  return { id: row.id, urgency: row.urgency, urgencySource: row.urgencySource };
}

export interface CaseDetail {
  case: CaseRow;
  reports: { id: string; summary: string; receivedAt: string; requestId: string | null }[];
  quotes: { id: string; contractorPartyId: string; contractorName: string; amountMinor: number; currency: string; scope: string; receivedOn: string; validUntil: string | null; status: string; expenseId: string | null; version: number }[];
  actions: ActionRow[];
  expenses: { id: string; status: string; amountMinor: number; currency: string; payee: string; invoiceDocumentId: string | null; version: number }[];
  affected: (AffectedTenancy & { label: string })[];
  spaceLabels: Record<string, string>;
  currency: string;
}

/**
 * Which agreements a problem affects, derived from the property's active
 * tenancies when read (never stored, never used to assign liability): a
 * whole-property tenancy is affected as a whole; tenancies of part of the
 * property (co-living) are listed as "location to confirm" until room-level
 * rights are recorded.
 */
async function caseContext(client: Client, workspaceId: string, propertyId: string): Promise<{ ctx: PropertyCaseContext; labels: Record<string, string>; scopes: Record<string, string> }> {
  const [tenancies, spaces, rights] = await Promise.all([
    client.from("tenancies").select("id, label, scope").eq("workspace_id", workspaceId).eq("property_id", propertyId).eq("status", "active"),
    client.from("spaces").select("id, parent_space_id, label").eq("workspace_id", workspaceId).eq("property_id", propertyId),
    // Room-level rights an owner recorded (co-living); empty for ordinary tenancies.
    client.from("tenancy_space_rights").select("tenancy_id, space_id, kind").eq("workspace_id", workspaceId).eq("property_id", propertyId).eq("status", "active").lte("effective_from", new Date().toISOString().slice(0, 10)),
  ]);
  if (tenancies.error) fail(tenancies.error);
  if (spaces.error) fail(spaces.error);
  if (rights.error) fail(rights.error);
  const active = new Set((tenancies.data ?? []).map((t) => t.id));
  return {
    ctx: {
      propertyId,
      activeTenancyIds: [...active],
      spaceAccess: (rights.data ?? []).filter((r) => active.has(r.tenancy_id)).map((r) => ({ tenancyId: r.tenancy_id, spaceId: r.space_id, kind: r.kind as "exclusive" | "shared" })),
      spaceParents: Object.fromEntries((spaces.data ?? []).map((s) => [s.id, s.parent_space_id])),
      spaceLabels: Object.fromEntries((spaces.data ?? []).map((s) => [s.id, s.label])),
    },
    labels: Object.fromEntries((tenancies.data ?? []).map((t) => [t.id, t.label])),
    scopes: Object.fromEntries((tenancies.data ?? []).map((t) => [t.id, t.scope])),
  };
}

export async function getCase(client: Client, workspaceId: string, caseId: string): Promise<CaseDetail> {
  const { data: c, error } = await client.from("maintenance_cases").select("*, properties(label, currency)").eq("workspace_id", workspaceId).eq("id", caseId).maybeSingle();
  if (error) fail(error);
  if (!c) throw new DomainError(404, "not_found");
  const property = (c as unknown as { properties: { label: string; currency: string } }).properties;
  const [reports, quotes, actions, expenses, ctx] = await Promise.all([
    client.from("case_reports").select("id, summary, received_at, maintenance_request_id").eq("case_id", caseId).order("received_at"),
    client.from("case_quotes").select("*, parties(display_name)").eq("case_id", caseId).order("created_at"),
    listActions(client, workspaceId, { subjectId: caseId }),
    client.from("expenses").select("id, status, amount_minor, currency, payee, invoice_document_id, version").eq("workspace_id", workspaceId).eq("source_kind", "maintenance_case").eq("source_id", caseId),
    caseContext(client, workspaceId, c.property_id),
  ]);
  for (const r of [reports, quotes, expenses]) if (r.error) fail(r.error);
  // With rooms recorded, the domain derives impact from the location. With no
  // location (or no room-level rights), a whole-property agreement is affected
  // as a whole, and an agreement for a room is listed as "location to confirm".
  const derived = deriveImpact(ctx.ctx, c.space_ids, []);
  const byId = new Map(derived.map((a) => [a.tenancyId, a]));
  const withRights = new Set(ctx.ctx.spaceAccess.map((r) => r.tenancyId));
  for (const id of ctx.ctx.activeTenancyIds) {
    if (byId.has(id)) continue;
    // A whole-property agreement covers every space. A room agreement is
    // ruled out only by its own recorded rights at a known location;
    // otherwise the owner is told to confirm.
    if (ctx.scopes[id] !== "part") byId.set(id, { tenancyId: id, basis: "whole_premises" });
    else if (c.space_ids.length === 0 || !withRights.has(id)) byId.set(id, { tenancyId: id, basis: "location_unknown" });
  }
  const affected = [...byId.values()].map((a) => ({
    ...a,
    basis: ctx.scopes[a.tenancyId] === "part" && a.basis === "whole_premises" ? ("location_unknown" as const) : a.basis,
    label: ctx.labels[a.tenancyId] ?? "",
  }));
  return {
    case: toCase(c as CaseDb, property.label),
    reports: (reports.data ?? []).map((r) => ({ id: r.id, summary: r.summary, receivedAt: r.received_at, requestId: r.maintenance_request_id })),
    quotes: (quotes.data ?? []).map((q) => ({
      id: q.id, contractorPartyId: q.contractor_party_id, contractorName: (q as unknown as { parties: { display_name: string } | null }).parties?.display_name ?? "",
      amountMinor: Number(q.amount_minor), currency: q.currency, scope: q.scope, receivedOn: q.received_on, validUntil: q.valid_until, status: q.status,
      expenseId: q.expense_id, version: q.version,
    })),
    actions,
    expenses: (expenses.data ?? []).map((e) => ({ id: e.id, status: e.status, amountMinor: Number(e.amount_minor), currency: e.currency, payee: e.payee, invoiceDocumentId: e.invoice_document_id, version: e.version })),
    affected,
    spaceLabels: ctx.ctx.spaceLabels,
    currency: property.currency,
  };
}

export interface ContractorMatch {
  contactId: string;
  partyId: string;
  name: string;
  methods: { method: string; address: string; availability: string }[];
  priority: number;
  coversProperty: boolean;
}

/**
 * Contractors who can do this kind of work at this property, from the
 * maintenance contacts directory (read through RLS). Same rule as the agent
 * runtime's lookup: active contact, active service for the category that
 * includes the urgency, and covering all properties or linked to this one.
 */
export async function matchContractors(client: Client, workspaceId: string, propertyId: string, category: string, urgency: string): Promise<ContractorMatch[]> {
  const [contacts, links] = await Promise.all([
    client.from("maintenance_contacts")
      .select("id, party_id, all_properties, status, parties(display_name, status), maintenance_contact_methods(method, address, availability, status, rank), maintenance_contact_services(category, urgencies, priority, status)")
      .eq("workspace_id", workspaceId).eq("status", "active"),
    client.from("property_parties").select("party_id").eq("workspace_id", workspaceId).eq("property_id", propertyId).eq("role", "contractor").eq("status", "active"),
  ]);
  if (contacts.error) fail(contacts.error);
  if (links.error) fail(links.error);
  const linked = new Set((links.data ?? []).map((l) => l.party_id));
  type Row = { id: string; party_id: string; all_properties: boolean; parties: { display_name: string; status: string } | null;
    maintenance_contact_methods: { method: string; address: string; availability: string; status: string; rank: number }[];
    maintenance_contact_services: { category: string; urgencies: string[]; priority: number; status: string }[] };
  return ((contacts.data ?? []) as unknown as Row[])
    .flatMap((c) => {
      const service = c.maintenance_contact_services.find((s) => s.status === "active" && s.category === category && s.urgencies.includes(urgency));
      const covers = c.all_properties || linked.has(c.party_id);
      if (!service || !covers || c.parties?.status !== "active") return [];
      return [{
        contactId: c.id, partyId: c.party_id, name: c.parties.display_name, priority: service.priority, coversProperty: covers,
        methods: c.maintenance_contact_methods.filter((m) => m.status === "active").sort((a, b) => a.rank - b.rank).map((m) => ({ method: m.method, address: m.address, availability: m.availability })),
      }];
    })
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
}

type Meta = { correlationId: string };

export async function openCase(client: Client, propertyId: string, input: { requestId?: string | null; title?: string; category?: string; urgency?: string; summary?: string }, meta: Meta) {
  const r = await client.rpc("open_maintenance_case", {
    p_property_id: propertyId,
    ...(input.requestId ? { p_maintenance_request_id: input.requestId } : {}),
    ...(input.title ? { p_title: input.title } : {}),
    ...(input.category ? { p_category: input.category } : {}),
    ...(input.urgency ? { p_urgency: input.urgency } : {}),
    ...(input.summary ? { p_summary: input.summary } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  const d = r.data as unknown as { case: CaseDb; already_recorded: boolean };
  return { caseId: d.case.id, alreadyRecorded: d.already_recorded };
}

export async function updateCase(client: Client, caseId: string, input: { expectedVersion: number; title?: string; urgency?: string; spaceIds?: string[]; repairStatus?: string; completedOn?: string }, meta: Meta) {
  const r = await client.rpc("update_maintenance_case", {
    p_case_id: caseId, p_expected_version: input.expectedVersion,
    ...(input.title ? { p_title: input.title } : {}),
    ...(input.urgency ? { p_urgency: input.urgency } : {}),
    ...(input.spaceIds ? { p_space_ids: input.spaceIds } : {}),
    ...(input.repairStatus ? { p_repair_status: input.repairStatus } : {}),
    ...(input.completedOn ? { p_completed_on: input.completedOn } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return toCase(r.data as CaseDb);
}

export async function setCaseResponsibility(client: Client, caseId: string, input: { expectedVersion: number; status: string; party?: string | null; note?: string | null }, meta: Meta) {
  const r = await client.rpc("set_case_responsibility", {
    p_case_id: caseId, p_expected_version: input.expectedVersion, p_status: input.status,
    ...(input.party ? { p_party: input.party } : {}), ...(input.note ? { p_note: input.note } : {}), p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return toCase(r.data as CaseDb);
}

export async function recordCaseQuote(client: Client, caseId: string, input: { contractorPartyId: string; amountMinor: number; scope: string; receivedOn: string; validUntil?: string | null }, meta: Meta) {
  const r = await client.rpc("record_case_quote", {
    p_case_id: caseId, p_contractor_party_id: input.contractorPartyId, p_amount_minor: input.amountMinor, p_scope: input.scope,
    p_received_on: input.receivedOn, ...(input.validUntil ? { p_valid_until: input.validUntil } : {}), p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return { id: r.data.id };
}

export async function decideCaseQuote(client: Client, quoteId: string, input: { expectedVersion: number; decision: "approve" | "decline"; note?: string | null }, meta: Meta) {
  const r = await client.rpc("decide_case_quote", {
    p_quote_id: quoteId, p_expected_version: input.expectedVersion, p_decision: input.decision, ...(input.note ? { p_note: input.note } : {}), p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
}

export async function proposeContractorContact(client: Client, caseId: string, input: { contactId: string; method: "sms" | "email"; message: string }, meta: Meta) {
  const r = await client.rpc("propose_contractor_contact", { p_case_id: caseId, p_contact_id: input.contactId, p_method: input.method, p_message: input.message, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  return { actionId: r.data.id };
}

// ---------------------------------------------------------------- outbound actions

export interface ActionRow {
  id: string;
  propertyId: string;
  kind: string;
  subjectKind: string;
  subjectId: string;
  summary: string;
  status: string;
  payload: Record<string, unknown>;
  payloadSha256: string;
  proposedByKind: string;
  proposedAt: string;
  decidedAt: string | null;
  expiresAt: string;
  outcomeAt: string | null;
  provider: string | null;
  version: number;
}

type ActionDb = Database["public"]["Tables"]["outbound_actions"]["Row"];
const toAction = (a: ActionDb): ActionRow => ({
  id: a.id, propertyId: a.property_id, kind: a.kind, subjectKind: a.subject_kind, subjectId: a.subject_id, summary: a.summary, status: a.status,
  payload: a.payload as Record<string, unknown>, payloadSha256: a.payload_sha256, proposedByKind: a.proposed_by_kind, proposedAt: a.proposed_at,
  decidedAt: a.decided_at, expiresAt: a.expires_at, outcomeAt: a.outcome_at, provider: a.provider, version: a.version,
});

export async function listActions(client: Client, workspaceId: string, opts: { status?: string[]; subjectId?: string } = {}): Promise<ActionRow[]> {
  let q = client.from("outbound_actions").select("*").eq("workspace_id", workspaceId).order("proposed_at", { ascending: false }).limit(200);
  if (opts.status) q = q.in("status", opts.status);
  if (opts.subjectId) q = q.eq("subject_id", opts.subjectId);
  const { data, error } = await q;
  if (error) fail(error);
  return (data ?? []).map(toAction);
}

export async function decideAction(client: Client, actionId: string, input: { expectedVersion: number; decision: "approve" | "reject" | "revoke"; payloadSha256?: string; note?: string | null }, meta: Meta) {
  const r = await client.rpc("decide_outbound_action", {
    p_action_id: actionId, p_expected_version: input.expectedVersion, p_decision: input.decision,
    ...(input.payloadSha256 ? { p_payload_sha256: input.payloadSha256 } : {}), ...(input.note ? { p_note: input.note } : {}), p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return toAction(r.data as ActionDb);
}

// ---------------------------------------------------------------- standing dispatch rule

export type MandateUrgency = "urgent" | "emergency";
export interface DispatchMandate {
  urgencies: MandateUrgency[];
  grantedAt: string;
}

/**
 * The owner's standing rule for repair jobs at a property: which urgencies go
 * to the maintenance person without a per-job approval. Null: every job waits.
 */
export async function getDispatchMandate(client: Client, workspaceId: string, propertyId: string): Promise<DispatchMandate | null> {
  const { data, error } = await client
    .from("dispatch_mandates")
    .select("urgencies, granted_at")
    .eq("workspace_id", workspaceId)
    .eq("property_id", propertyId)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) fail(error);
  return data ? { urgencies: data.urgencies as MandateUrgency[], grantedAt: data.granted_at } : null;
}

/** Grants, changes or (with no urgencies) withdraws the rule. Editors and above. */
export async function setDispatchMandate(client: Client, propertyId: string, urgencies: MandateUrgency[], meta: Meta): Promise<DispatchMandate | null> {
  const r = await client.rpc("set_dispatch_mandate", { p_property_id: propertyId, p_urgencies: urgencies, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  const row = r.data as { urgencies: MandateUrgency[]; granted_at: string } | null;
  return row ? { urgencies: row.urgencies, grantedAt: row.granted_at } : null;
}

// ---------------------------------------------------------------- inbox

/** Marks a review flag (or a landlord follow-up) done. Editors and above. */
export async function resolveReviewFlag(client: Client, flagId: string, expectedVersion: number, meta: Meta): Promise<{ id: string; status: string; version: number }> {
  const r = await client.rpc("resolve_review_flag", { p_flag_id: flagId, p_expected_version: expectedVersion, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  const row = r.data as { id: string; status: string; version: number };
  return { id: row.id, status: row.status, version: row.version };
}

export interface InboxEntry {
  id: string;
  kind: "conversation" | "safety_incident" | "legal_case" | "review_flag";
  propertyId: string;
  propertyLabel: string;
  title: string;
  detail: string;
  at: string;
  status: string;
  attention: boolean;
  /** Review flags only: the version to send when marking it done. */
  version?: number;
}

/** What tenants and contacts sent, and what the channel agents flagged, newest first. Read-only. */
export async function listInbox(client: Client, workspaceId: string): Promise<InboxEntry[]> {
  const [convs, safety, legal, flags] = await Promise.all([
    client.from("conversations").select("id, property_id, contact_address, channel, status, updated_at, properties(label), messages(body, direction, occurred_at)")
      .eq("workspace_id", workspaceId).order("updated_at", { ascending: false }).limit(50),
    client.from("safety_incidents").select("id, property_id, kinds, status, opened_at, properties(label)").eq("workspace_id", workspaceId).neq("status", "closed"),
    client.from("legal_cases").select("id, property_id, categories, status, opened_at, properties(label)").eq("workspace_id", workspaceId).neq("status", "closed"),
    // review_flags has no foreign key to properties: labels are looked up below.
    client.from("review_flags").select("id, property_id, reason, status, created_at, version").eq("workspace_id", workspaceId).eq("status", "open"),
  ]);
  for (const r of [convs, safety, legal, flags]) if (r.error) fail(r.error);
  const { data: props, error: propsError } = await client.from("properties").select("id, label").eq("workspace_id", workspaceId);
  if (propsError) fail(propsError);
  const labels = new Map((props ?? []).map((p) => [p.id, p.label]));
  const label = (row: unknown) => labels.get((row as { property_id: string | null }).property_id ?? "") ?? "";
  const mask = (addr: string) => addr.replace(/.(?=.{4})/g, "•");
  const out: InboxEntry[] = [];
  for (const c of convs.data ?? []) {
    const msgs = ((c as unknown as { messages: { body: string; direction: string; occurred_at: string }[] }).messages ?? []).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    const last = msgs[0];
    out.push({ id: c.id, kind: "conversation", propertyId: c.property_id, propertyLabel: label(c), title: `${c.channel.toUpperCase()} conversation with ${mask(c.contact_address)}`,
      detail: last ? `${last.direction === "inbound" ? "They wrote" : "Replied"}: ${last.body.slice(0, 160)}` : "No messages", at: last?.occurred_at ?? c.updated_at,
      status: c.status, attention: last?.direction === "inbound" && c.status === "open" });
  }
  for (const s of safety.data ?? []) {
    out.push({ id: s.id, kind: "safety_incident", propertyId: s.property_id, propertyLabel: label(s), title: `Safety: ${s.kinds.join(", ").replaceAll("_", " ") || "reported danger"}`,
      detail: "A tenant reported a possible danger. Check that they are safe and that help is arranged.", at: s.opened_at, status: s.status, attention: s.status === "open" });
  }
  for (const l of legal.data ?? []) {
    out.push({ id: l.id, kind: "legal_case", propertyId: l.property_id, propertyLabel: label(l), title: `Legal question: ${l.categories.join(", ").replaceAll("_", " ")}`,
      detail: "A tenant raised a matter that may need advice. Nothing is decided automatically.", at: l.opened_at, status: l.status, attention: l.status === "open" });
  }
  for (const f of flags.data ?? []) {
    const followUp = f.reason.startsWith(LANDLORD_FOLLOW_UP_PREFIX);
    out.push({ id: f.id, kind: "review_flag", propertyId: f.property_id, propertyLabel: label(f),
      title: followUp ? "A tenant is waiting for your reply" : "Message flagged for review",
      detail: followUp ? f.reason.slice(LANDLORD_FOLLOW_UP_PREFIX.length) : f.reason.replaceAll("_", " "),
      at: f.created_at, status: f.status, attention: true, version: f.version });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
