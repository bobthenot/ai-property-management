import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { DomainError, fromDatabaseError } from "@/modules/governance";

import type { AgreementVersion, BondRecord, LifecycleEvent, TenancyRecord } from "./tenancy/lifecycle";
import type { Money, Provenance, RentTerms, TenancyTerms } from "./tenancy/terms";

/**
 * Persistent tenancies (Phase 2). Reads go through RLS with the member's own
 * client; every write is a database command (migration 20261205000000 and
 * 20261205010000). The confirmed_terms snapshot written at activation is the
 * only source of an agreement's terms here: draft tenancies and proposed
 * versions are listed for review but never treated as operative.
 */

type Client = SupabaseClient<Database>;

function fail(error: unknown): never {
  throw fromDatabaseError(error as { code?: string; message?: string; details?: string });
}

// ---------------------------------------------------------------- snapshot -> domain

export interface ConfirmedTermsSnapshot {
  schemaVersion: 1;
  currency: string;
  terms: Record<string, { value: unknown; factId: string; source: "document" | "owner_entered" }>;
}

/** The database's confirmed_terms -> the domain's TenancyTerms (with provenance). */
export function termsFromSnapshot(snapshot: ConfirmedTermsSnapshot, confirmedAt: string): TenancyTerms {
  const t = snapshot.terms;
  const prov = (key: string): Provenance => ({
    source: t[key]?.source === "owner_entered" ? "owner_entered" : "extracted_confirmed",
    evidence: [],
    confirmedAt,
    editReason: null,
  });
  const val = <T>(key: string): T | undefined => t[key]?.value as T | undefined;
  const money = (key: string): Money | null => {
    const m = val<{ amount_minor: number; currency: string }>(key);
    return m ? { amountMinor: m.amount_minor, currency: m.currency } : null;
  };
  const term = <T>(key: string, value: T | undefined | null) => (value === undefined || value === null ? null : { value, provenance: prov(key) });
  const dueRaw = String(val<string | number>("rent_due_day") ?? "");
  const frequency = val<RentTerms["frequency"]>("rent_frequency")!;
  const rent: RentTerms = {
    amount: money("rent_amount")!,
    frequency,
    dueDay: /^\d+$/.test(dueRaw) ? Number(dueRaw) : (dueRaw as RentTerms["dueDay"]),
  };
  const termType = val<"fixed" | "periodic">("term_type")!;
  const bond = money("security_deposit");
  return {
    termType: { value: termType, provenance: prov("term_type") },
    startOn: { value: val<string>("lease_start")!, provenance: prov("lease_start") },
    endOn: termType === "fixed" ? term("lease_end", val<string>("lease_end")) : null,
    rent: { value: rent, provenance: prov("rent_amount") },
    bond: bond ? { value: bond, provenance: prov("security_deposit") } : null,
    tenantNames: { value: val<string[]>("tenant_names") ?? [], provenance: prov("tenant_names") },
    landlordNames: term("landlord_names", val<string[]>("landlord_names")),
    managingAgent: term("managing_agent", val<string>("managing_agent")),
    premisesAddress: { value: val<string>("premises_address") ?? "", provenance: prov("premises_address") },
    paymentMethods: term("payment_methods", val<string>("payment_methods")),
    gracePeriodDays: term("grace_period_days", val<number>("grace_period_days")),
    lateFee: term("late_fee", val<string>("late_fee")),
  };
}

// ---------------------------------------------------------------- reads

export interface TenancyRow {
  id: string;
  workspaceId: string;
  propertyId: string;
  propertyLabel: string;
  label: string;
  status: "draft" | "active" | "ended" | "discarded";
  scope: "whole_property" | "part";
  startOn: string | null;
  endOn: string | null;
  endedOn: string | null;
  version: number;
}

export interface TenancyDetail {
  row: TenancyRow;
  jurisdictionCode: string;
  currency: string;
  timezone: string;
  /** The domain record built from activated versions only (null for a draft). */
  record: TenancyRecord | null;
  versions: { id: string; versionNo: number; status: string; title: string; effectiveFrom: string | null; effectiveTo: string | null; sourceDocumentId: string | null; activatedAt: string | null }[];
  participants: { id: string; partyId: string; name: string; role: string; status: string; effectiveFrom: string; effectiveTo: string | null }[];
  bond: { id: string; amountMinor: number; currency: string; status: string; reference: string | null; lodgedOn: string | null; version: number } | null;
  notices: { id: string; givenBy: string; givenOn: string; endsOn: string; status: string; reason: string | null; version: number }[];
  pendingVersion: { id: string; versionNo: number } | null;
}

type TenancyDbRow = Database["public"]["Tables"]["tenancies"]["Row"];

function toRow(r: TenancyDbRow, propertyLabel: string): TenancyRow {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    propertyId: r.property_id,
    propertyLabel,
    label: r.label,
    status: r.status as TenancyRow["status"],
    scope: r.scope as TenancyRow["scope"],
    startOn: r.start_on,
    endOn: r.end_on,
    endedOn: r.ended_on,
    version: r.version,
  };
}

export async function listTenancies(client: Client, workspaceId: string, opts: { propertyId?: string; includeDrafts?: boolean } = {}): Promise<TenancyRow[]> {
  let q = client.from("tenancies").select("*, properties(label)").eq("workspace_id", workspaceId).order("start_on", { ascending: false, nullsFirst: false });
  if (opts.propertyId) q = q.eq("property_id", opts.propertyId);
  q = opts.includeDrafts ? q.in("status", ["draft", "active", "ended"]) : q.in("status", ["active", "ended"]);
  const { data, error } = await q;
  if (error) fail(error);
  return (data ?? []).map((r) => toRow(r as TenancyDbRow, (r as unknown as { properties: { label: string } | null }).properties?.label ?? ""));
}

export async function getTenancy(client: Client, workspaceId: string, tenancyId: string): Promise<TenancyDetail> {
  const { data: t, error } = await client.from("tenancies").select("*, properties(label, jurisdiction_code, currency, timezone)")
    .eq("workspace_id", workspaceId).eq("id", tenancyId).maybeSingle();
  if (error) fail(error);
  if (!t || t.status === "discarded") throw new DomainError(404, "not_found");
  const property = (t as unknown as { properties: { label: string; jurisdiction_code: string; currency: string; timezone: string } }).properties;
  const [versions, participants, bond, notices] = await Promise.all([
    client.from("lease_versions").select("id, version_no, status, title, effective_from, effective_to, source_document_id, activated_at, confirmed_terms")
      .eq("tenancy_id", tenancyId).order("version_no"),
    client.from("tenancy_participants").select("id, party_id, role, status, effective_from, effective_to, parties(display_name)")
      .eq("tenancy_id", tenancyId).order("effective_from"),
    client.from("tenancy_bonds").select("*").eq("tenancy_id", tenancyId).maybeSingle(),
    client.from("tenancy_notices").select("*").eq("tenancy_id", tenancyId).order("given_on"),
  ]);
  for (const r of [versions, participants, bond, notices]) if (r.error) fail(r.error);
  const row = toRow(t as TenancyDbRow, property.label);

  const activated = (versions.data ?? []).filter((v) => (v.status === "verified" || v.status === "superseded") && v.confirmed_terms && v.activated_at);
  const agreementVersions: AgreementVersion[] = activated.map((v) => ({
    id: v.id,
    versionNo: v.version_no,
    status: v.status as AgreementVersion["status"],
    effectiveFrom: v.effective_from!,
    terms: termsFromSnapshot(v.confirmed_terms as unknown as ConfirmedTermsSnapshot, v.activated_at!),
    sourceDocumentId: v.source_document_id,
  }));
  const events: LifecycleEvent[] = [];
  if (activated[0]) events.push({ kind: "established", on: activated[0].activated_at!.slice(0, 10), by: "owner" });
  for (const v of activated.slice(1)) events.push({ kind: "renewed", on: v.effective_from!, versionId: v.id });
  for (const n of notices.data ?? []) {
    events.push({ kind: "termination_notice", on: n.given_on, givenBy: n.given_by as "landlord" | "tenant", endsOn: n.ends_on, evidence: [], active: n.status === "active" });
    if (n.status === "withdrawn" && n.withdrawn_on) events.push({ kind: "notice_withdrawn", on: n.withdrawn_on });
  }
  if (t.status === "ended" && t.ended_on) events.push({ kind: "ended", on: t.ended_on, reason: (t.end_reason ?? "other") as "vacated" | "agreement" | "tribunal_order" | "other" });
  events.sort((a, b) => a.on.localeCompare(b.on));

  const b = bond.data;
  const bondRecord: BondRecord = {
    amount: b ? { amountMinor: Number(b.amount_minor), currency: b.currency } : null,
    status: !b || b.status === "held_not_lodged" ? "not_recorded" : (b.status as BondRecord["status"]),
    reference: b?.reference ?? null,
    lodgedOn: b?.lodged_on ?? null,
    evidence: [],
  };
  const parts = (participants.data ?? []).map((p) => ({
    id: p.id,
    partyId: p.party_id,
    name: (p.parties as unknown as { display_name: string } | null)?.display_name ?? "",
    role: p.role,
    status: p.status,
    effectiveFrom: p.effective_from,
    effectiveTo: p.effective_to,
  }));

  const record: TenancyRecord | null = agreementVersions.length
    ? {
        id: t.id,
        propertyId: t.property_id,
        jurisdictionCode: property.jurisdiction_code,
        label: t.label,
        participants: parts.filter((p) => p.status === "active").map((p) => ({ partyId: p.partyId, name: p.name, role: p.role as TenancyRecord["participants"][number]["role"] })),
        versions: agreementVersions,
        events,
        bond: bondRecord,
        obligations: [],
        history: [],
      }
    : null;
  const pending = (versions.data ?? []).find((v) => v.status === "proposed");
  return {
    row,
    jurisdictionCode: property.jurisdiction_code,
    currency: property.currency,
    timezone: property.timezone,
    record,
    versions: (versions.data ?? []).map((v) => ({
      id: v.id, versionNo: v.version_no, status: v.status, title: v.title, effectiveFrom: v.effective_from, effectiveTo: v.effective_to,
      sourceDocumentId: v.source_document_id, activatedAt: v.activated_at,
    })),
    participants: parts,
    bond: b ? { id: b.id, amountMinor: Number(b.amount_minor), currency: b.currency, status: b.status, reference: b.reference, lodgedOn: b.lodged_on, version: b.version } : null,
    notices: (notices.data ?? []).map((n) => ({ id: n.id, givenBy: n.given_by, givenOn: n.given_on, endsOn: n.ends_on, status: n.status, reason: n.reason, version: n.version })),
    pendingVersion: pending ? { id: pending.id, versionNo: pending.version_no } : null,
  };
}

// ---------------------------------------------------------------- intakes and activation

export interface IntakeRow {
  id: string;
  propertyId: string;
  propertyLabel: string;
  createsProperty: boolean;
  status: string;
  documentId: string | null;
  tenancyId: string | null;
  leaseVersionId: string | null;
  amendsTenancyId: string | null;
  createdAt: string;
  version: number;
  documentState: string | null;
  documentName: string | null;
}

export async function listOpenIntakes(client: Client, workspaceId: string): Promise<IntakeRow[]> {
  const { data, error } = await client.from("lease_intakes")
    .select("*, properties(label), documents(ingestion_state, original_name)")
    .eq("workspace_id", workspaceId).in("status", ["awaiting_upload", "awaiting_review"]).order("created_at", { ascending: false });
  if (error) fail(error);
  return (data ?? []).map((r) => {
    const rel = r as unknown as { properties: { label: string } | null; documents: { ingestion_state: string; original_name: string } | null };
    return {
      id: r.id, propertyId: r.property_id, propertyLabel: rel.properties?.label ?? "", createsProperty: r.creates_property, status: r.status,
      documentId: r.document_id, tenancyId: r.tenancy_id, leaseVersionId: r.lease_version_id, amendsTenancyId: r.amends_tenancy_id,
      createdAt: r.created_at, version: r.version, documentState: rel.documents?.ingestion_state ?? null, documentName: rel.documents?.original_name ?? null,
    };
  });
}

export async function getIntake(client: Client, workspaceId: string, intakeId: string): Promise<IntakeRow> {
  const rows = await client.from("lease_intakes").select("*, properties(label), documents(ingestion_state, original_name)")
    .eq("workspace_id", workspaceId).eq("id", intakeId).maybeSingle();
  if (rows.error) fail(rows.error);
  if (!rows.data) throw new DomainError(404, "not_found");
  const r = rows.data;
  const rel = r as unknown as { properties: { label: string } | null; documents: { ingestion_state: string; original_name: string } | null };
  return {
    id: r.id, propertyId: r.property_id, propertyLabel: rel.properties?.label ?? "", createsProperty: r.creates_property, status: r.status,
    documentId: r.document_id, tenancyId: r.tenancy_id, leaseVersionId: r.lease_version_id, amendsTenancyId: r.amends_tenancy_id,
    createdAt: r.created_at, version: r.version, documentState: rel.documents?.ingestion_state ?? null, documentName: rel.documents?.original_name ?? null,
  };
}

export async function startLeaseIntake(
  client: Client,
  workspaceId: string,
  input: { propertyId: string | null; label?: string | null; jurisdictionCode?: string; timezone?: string; currency?: string; amendsTenancyId?: string | null },
  meta: { correlationId: string; idempotencyKey?: string | null },
) {
  const r = await client.rpc("start_lease_intake", {
    p_workspace_id: workspaceId,
    ...(input.propertyId ? { p_property_id: input.propertyId } : {}),
    ...(input.label ? { p_label: input.label } : {}),
    ...(input.jurisdictionCode ? { p_jurisdiction_code: input.jurisdictionCode } : {}),
    ...(input.timezone ? { p_timezone: input.timezone } : {}),
    ...(input.currency ? { p_currency: input.currency } : {}),
    ...(input.amendsTenancyId ? { p_amends_tenancy_id: input.amendsTenancyId } : {}),
    ...(meta.idempotencyKey ? { p_idempotency_key: meta.idempotencyKey } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return { id: r.data.id, propertyId: r.data.property_id, status: r.data.status, createsProperty: r.data.creates_property };
}

export async function discardLeaseIntake(client: Client, intakeId: string, expectedVersion: number, meta: { correlationId: string }) {
  const r = await client.rpc("discard_lease_intake", { p_intake_id: intakeId, p_expected_version: expectedVersion, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  return { id: r.data.id, status: r.data.status };
}

export interface ActivationBlocker {
  code: string;
  field?: string;
  state?: string;
}

export async function leaseActivationCheck(client: Client, leaseVersionId: string): Promise<{ status: string; blockers: ActivationBlocker[] }> {
  const r = await client.rpc("lease_activation_check", { p_lease_version_id: leaseVersionId });
  if (r.error) fail(r.error);
  const d = r.data as unknown as { status: string; blockers: ActivationBlocker[] };
  return { status: d.status, blockers: d.blockers };
}

export async function enterLeaseTerm(client: Client, leaseVersionId: string, input: { fieldKey: string; value: unknown; reason: string }, meta: { correlationId: string }) {
  const r = await client.rpc("enter_lease_term", {
    p_lease_version_id: leaseVersionId,
    p_field_key: input.fieldKey,
    p_value: input.value as never,
    p_reason: input.reason,
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
}

export async function activateTenancy(
  client: Client,
  leaseVersionId: string,
  input: { expectedTenancyVersion: number; scope?: "whole_property" | "part" },
  meta: { correlationId: string },
): Promise<{ tenancyId: string; alreadyActive: boolean }> {
  const r = await client.rpc("activate_tenancy", {
    p_lease_version_id: leaseVersionId,
    p_expected_tenancy_version: input.expectedTenancyVersion,
    ...(input.scope ? { p_scope: input.scope } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  const d = r.data as unknown as { tenancy: { id: string }; already_active: boolean };
  return { tenancyId: d.tenancy.id, alreadyActive: d.already_active };
}

// ---------------------------------------------------------------- tenancy records

export async function recordBond(
  client: Client,
  tenancyId: string,
  input: { amountMinor: number; status: string; reference?: string | null; lodgedOn?: string | null; note?: string | null; expectedVersion?: number | null },
  meta: { correlationId: string },
) {
  const r = await client.rpc("record_bond", {
    p_tenancy_id: tenancyId,
    p_amount_minor: input.amountMinor,
    p_status: input.status,
    ...(input.expectedVersion ? { p_expected_version: input.expectedVersion } : {}),
    ...(input.reference ? { p_reference: input.reference } : {}),
    ...(input.lodgedOn ? { p_lodged_on: input.lodgedOn } : {}),
    ...(input.note ? { p_note: input.note } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return r.data;
}

export async function recordTenancyNotice(
  client: Client,
  tenancyId: string,
  input: { givenBy: "landlord" | "tenant"; givenOn: string; endsOn: string; reason?: string | null },
  meta: { correlationId: string },
) {
  const r = await client.rpc("record_tenancy_notice", {
    p_tenancy_id: tenancyId, p_given_by: input.givenBy, p_given_on: input.givenOn, p_ends_on: input.endsOn,
    ...(input.reason ? { p_reason: input.reason } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return r.data;
}

export async function withdrawTenancyNotice(client: Client, noticeId: string, expectedVersion: number, meta: { correlationId: string }) {
  const r = await client.rpc("withdraw_tenancy_notice", { p_notice_id: noticeId, p_expected_version: expectedVersion, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  return r.data;
}

export async function endTenancy(client: Client, tenancyId: string, input: { expectedVersion: number; endedOn: string; reason: string }, meta: { correlationId: string }) {
  const r = await client.rpc("end_tenancy", {
    p_tenancy_id: tenancyId, p_expected_version: input.expectedVersion, p_ended_on: input.endedOn, p_reason: input.reason, p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return r.data;
}

// ---------------------------------------------------------------- room-level rights (co-living)

export interface SpaceRight {
  id: string;
  version: number;
  spaceId: string;
  spaceLabel: string;
  kind: "exclusive" | "shared";
  effectiveFrom: string;
}

/** The rooms and shared spaces an agreement gives use of, and the property's spaces to choose from. */
export async function tenancySpaces(client: Client, workspaceId: string, tenancyId: string, propertyId: string): Promise<{ rights: SpaceRight[]; spaces: { id: string; label: string; kind: string }[] }> {
  const [rights, spaces] = await Promise.all([
    client.from("tenancy_space_rights").select("id, version, space_id, kind, effective_from").eq("workspace_id", workspaceId).eq("tenancy_id", tenancyId).eq("status", "active").order("created_at"),
    client.from("spaces").select("id, label, kind").eq("workspace_id", workspaceId).eq("property_id", propertyId).eq("status", "active").order("label"),
  ]);
  if (rights.error) fail(rights.error);
  if (spaces.error) fail(spaces.error);
  const label = new Map((spaces.data ?? []).map((s) => [s.id, s.label]));
  return {
    rights: (rights.data ?? []).map((r) => ({ id: r.id, version: r.version, spaceId: r.space_id, spaceLabel: label.get(r.space_id) ?? "", kind: r.kind as SpaceRight["kind"], effectiveFrom: r.effective_from })),
    spaces: spaces.data ?? [],
  };
}

export async function recordSpaceRight(client: Client, tenancyId: string, input: { spaceId: string; kind: "exclusive" | "shared"; effectiveFrom?: string | null }, meta: { correlationId: string }) {
  const r = await client.rpc("record_space_right", {
    p_tenancy_id: tenancyId, p_space_id: input.spaceId, p_kind: input.kind,
    ...(input.effectiveFrom ? { p_effective_from: input.effectiveFrom } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return r.data;
}

export async function endSpaceRight(client: Client, rightId: string, expectedVersion: number, meta: { correlationId: string }) {
  const r = await client.rpc("end_space_right", { p_right_id: rightId, p_expected_version: expectedVersion, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  return r.data;
}

// ---------------------------------------------------------------- URL scope

type ScopedTable = "tenancies" | "tenancy_space_rights" | "lease_versions" | "lease_intakes" | "tenancy_notices" | "payments_received" | "expenses" | "maintenance_cases" | "case_quotes" | "outbound_actions" | "review_flags" | "maintenance_requests" | "consent_requests";

/** 404 unless the row exists in this workspace (and property, when given). The database checks roles. */
export async function assertInWorkspace(client: Client, table: ScopedTable, id: string, workspaceId: string, propertyId?: string): Promise<{ propertyId: string }> {
  let q = client.from(table).select("id, property_id").eq("id", id).eq("workspace_id", workspaceId);
  if (propertyId) q = q.eq("property_id", propertyId);
  const { data, error } = await q.maybeSingle();
  if (error) fail(error);
  if (!data) throw new DomainError(404, "not_found");
  return { propertyId: (data as { property_id: string }).property_id };
}
