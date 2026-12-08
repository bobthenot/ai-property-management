import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { fromDatabaseError } from "@/modules/governance";

/**
 * The owner's side of what tenants text in (plans 10-12): complaints,
 * move-outs and renewal requests. Members read the records; every change is
 * a command that checks the member's role in the database.
 */

type Client = SupabaseClient<Database>;
type Meta = { correlationId: string };

function fail(error: unknown): never {
  throw fromDatabaseError(error as { code?: string; message?: string; details?: string });
}

export interface ComplaintRow {
  id: string;
  tenancyId: string | null;
  contactAddress: string;
  category: string;
  happeningNow: boolean;
  location: string | null;
  summary: string;
  status: string;
  reportCount: number;
  protectedUntil: string;
  openedAt: string;
  lastReportedAt: string;
  resolutionNote: string | null;
}

export interface MoveOutRow {
  id: string;
  tenancyId: string | null;
  contactAddress: string;
  requestedDate: string | null;
  earliestValidDate: string | null;
  early: boolean;
  status: string;
  createdAt: string;
}

export interface RenewalRow {
  id: string;
  tenancyId: string | null;
  contactAddress: string;
  termWanted: string | null;
  tenantQuestions: string | null;
  leaseEndsOn: string | null;
  status: string;
  createdAt: string;
}

export interface TenancyOption {
  id: string;
  label: string;
}

export interface TenantRequests {
  complaints: ComplaintRow[];
  moveOuts: MoveOutRow[];
  renewals: RenewalRow[];
  tenancies: TenancyOption[];
}

export async function listTenantRequests(client: Client, propertyId: string): Promise<TenantRequests> {
  const [c, m, r, t] = await Promise.all([
    client.from("tenant_complaints").select("*").eq("property_id", propertyId).order("last_reported_at", { ascending: false }).limit(200),
    client.from("move_outs").select("*").eq("property_id", propertyId).order("created_at", { ascending: false }).limit(100),
    client.from("renewal_requests").select("*").eq("property_id", propertyId).order("created_at", { ascending: false }).limit(100),
    client.from("tenancies").select("id, label").eq("property_id", propertyId).eq("status", "active").order("label"),
  ]);
  for (const x of [c, m, r, t]) if (x.error) fail(x.error);
  return {
    complaints: (c.data ?? []).map((x) => ({
      id: x.id, tenancyId: x.tenancy_id, contactAddress: x.contact_address, category: x.category, happeningNow: x.happening_now,
      location: x.location, summary: x.summary, status: x.status, reportCount: x.report_count, protectedUntil: x.protected_until,
      openedAt: x.opened_at, lastReportedAt: x.last_reported_at, resolutionNote: x.resolution_note,
    })),
    moveOuts: (m.data ?? []).map((x) => ({
      id: x.id, tenancyId: x.tenancy_id, contactAddress: x.contact_address, requestedDate: x.requested_date,
      earliestValidDate: x.earliest_valid_date, early: x.early, status: x.status, createdAt: x.created_at,
    })),
    renewals: (r.data ?? []).map((x) => ({
      id: x.id, tenancyId: x.tenancy_id, contactAddress: x.contact_address, termWanted: x.term_wanted,
      tenantQuestions: x.tenant_questions, leaseEndsOn: x.lease_ends_on, status: x.status, createdAt: x.created_at,
    })),
    tenancies: (t.data ?? []).map((x) => ({ id: x.id, label: x.label })),
  };
}

/**
 * Complaints still inside their protected window for this tenant (by tenancy
 * or number). Shown as a warning before a landlord notice, renewal refusal
 * or rent change: never a block.
 */
export function protectedComplaints(all: ComplaintRow[], tenancyId: string | null, contactAddress: string | null, today: string): ComplaintRow[] {
  return all.filter((c) => c.protectedUntil >= today && ((tenancyId && c.tenancyId === tenancyId) || (contactAddress && c.contactAddress === contactAddress)));
}

export async function updateComplaint(client: Client, id: string, status: "acknowledged" | "resolved" | "no_action", note: string | null, meta: Meta) {
  const r = await client.rpc("update_complaint", { p_complaint_id: id, p_status: status, ...(note ? { p_note: note } : {}), p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
}

export async function confirmMoveOutNotice(client: Client, id: string, input: { tenancyId: string; givenOn: string; endsOn: string }, meta: Meta) {
  const r = await client.rpc("confirm_move_out_notice", {
    p_move_out_id: id, p_tenancy_id: input.tenancyId, p_given_on: input.givenOn, p_ends_on: input.endsOn, p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
}

export async function closeMoveOut(client: Client, id: string, status: "completed" | "cancelled", note: string | null, meta: Meta) {
  const r = await client.rpc("close_move_out", { p_move_out_id: id, p_status: status, ...(note ? { p_note: note } : {}), p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
}

export async function answerRenewal(client: Client, id: string, status: "offered" | "not_renewing" | "withdrawn", note: string | null, meta: Meta) {
  const r = await client.rpc("answer_renewal_request", { p_request_id: id, p_status: status, ...(note ? { p_note: note } : {}), p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
}
