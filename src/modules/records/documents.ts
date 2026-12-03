import type { SupabaseClient } from "@supabase/supabase-js";

import { LEASE_TERM_KEYS, LEASE_TERMS, normaliseTermValue, type LeaseTermKey } from "@/integrations/contracts/lease-terms";
import type { Database, Json } from "@/lib/supabase/database.types";
import { DomainError, fromDatabaseError } from "@/modules/governance";

/**
 * Documents, evidence and facts (M3), first used for leases: upload a lease,
 * see what was extracted with its source, and review each value. Every call
 * uses the member's own client: reads through RLS, writes through commands,
 * file bytes through the storage policies bound to the reserved document.
 */

type Client = SupabaseClient<Database>;

export const DOCUMENT_BUCKET = "property-documents";
/** infrastructure-contract.md §3: initial maximum for synthetic staging. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_MEDIA_TYPES = ["application/pdf", "text/plain", "text/markdown"] as const;

function fail(error: unknown): never {
  throw fromDatabaseError(error as { code?: string; message?: string; details?: string });
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function mediaTypeOf(file: File): string | null {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".txt")) return "text/plain";
  if (name.endsWith(".md")) return "text/markdown";
  return null;
}

/** Reserve, upload to the reserved key, finalise. The worker then verifies and extracts. */
export async function uploadLease(
  client: Client,
  propertyId: string,
  input: { file: File; tenancyLabel: string; title?: string },
  meta: { correlationId: string },
): Promise<{ documentId: string; duplicate: boolean }> {
  const { file } = input;
  const mediaType = mediaTypeOf(file);
  if (!mediaType) throw new DomainError(415, "unsupported_media_type");
  if (file.size < 1) throw new DomainError(422, "validation_failed", { fields: { file: "The file is empty." } });
  if (file.size > MAX_DOCUMENT_BYTES) throw new DomainError(413, "payload_too_large");
  const bytes = await file.arrayBuffer();
  if (mediaType === "application/pdf" && new TextDecoder("latin1").decode(bytes.slice(0, 5)) !== "%PDF-") {
    throw new DomainError(415, "unsupported_media_type");
  }
  const sha256 = await sha256Hex(bytes);
  const name = file.name.replace(/[\u0000-\u001f\u007f]/g, "").slice(-255) || "lease";

  const reserved = await client.rpc("reserve_lease_document", {
    p_property_id: propertyId,
    p_original_name: name,
    p_media_type: mediaType,
    p_byte_size: file.size,
    p_sha256: sha256,
    p_tenancy_label: input.tenancyLabel,
    p_correlation_id: meta.correlationId,
  });
  if (reserved.error) fail(reserved.error);
  const { document, duplicate } = reserved.data as unknown as { document: { id: string; object_key: string }; duplicate: boolean };
  if (duplicate) return { documentId: document.id, duplicate: true };

  const put = await client.storage.from(DOCUMENT_BUCKET).upload(document.object_key, bytes, { contentType: mediaType, upsert: false });
  if (put.error) throw new DomainError(409, "upload_failed");
  const fin = await client.rpc("finalize_lease_document", {
    p_document_id: document.id,
    p_tenancy_label: input.tenancyLabel,
    p_title: input.title ?? null,
    p_correlation_id: meta.correlationId,
  } as never);
  if (fin.error) fail(fin.error);
  return { documentId: document.id, duplicate: false };
}

export async function requestLeaseExtraction(client: Client, documentId: string, meta: { correlationId: string }) {
  const { error } = await client.rpc("request_lease_extraction", { p_document_id: documentId, p_correlation_id: meta.correlationId });
  if (error) fail(error);
}

/** A short-lived link to a ready document's original, for members only. */
export async function documentUrl(client: Client, workspaceId: string, propertyId: string, documentId: string): Promise<string> {
  const { data, error } = await client
    .from("documents")
    .select("object_key, ingestion_state")
    .eq("workspace_id", workspaceId)
    .eq("property_id", propertyId)
    .eq("id", documentId)
    .maybeSingle();
  if (error) fail(error);
  if (!data) throw new DomainError(404, "not_found");
  if (data.ingestion_state !== "ready") throw new DomainError(409, "document_not_ready");
  const signed = await client.storage.from(DOCUMENT_BUCKET).createSignedUrl(data.object_key, 120);
  if (signed.error || !signed.data) throw new DomainError(404, "not_found");
  return signed.data.signedUrl;
}

export interface DocumentSummary {
  id: string;
  originalName: string;
  mediaType: string;
  byteSize: number;
  documentKind: string;
  ingestionState: string;
  rejectionCode: string | null;
  scanStatus: string;
  createdAt: string;
  run: { status: string; errorCode: string | null; warnings: string[]; finishedAt: string | null } | null;
}

export async function listDocuments(client: Client, workspaceId: string, propertyId: string): Promise<DocumentSummary[]> {
  const { data, error } = await client
    .from("documents")
    .select("id, original_name, media_type, byte_size, document_kind, ingestion_state, rejection_code, scan_status, created_at, extraction_runs(status, error_code, warnings, finished_at, requested_at)")
    .eq("workspace_id", workspaceId)
    .eq("property_id", propertyId)
    .order("created_at", { ascending: false });
  if (error) fail(error);
  return (data ?? []).map((d) => {
    const runs = [...(d.extraction_runs ?? [])].sort((a, b) => b.requested_at.localeCompare(a.requested_at));
    const run = runs[0];
    return {
      id: d.id,
      originalName: d.original_name,
      mediaType: d.media_type,
      byteSize: d.byte_size,
      documentKind: d.document_kind,
      ingestionState: d.ingestion_state,
      rejectionCode: d.rejection_code,
      scanStatus: d.scan_status,
      createdAt: d.created_at,
      run: run ? { status: run.status, errorCode: run.error_code, warnings: (run.warnings as string[]) ?? [], finishedAt: run.finished_at } : null,
    };
  });
}

export interface EvidenceView {
  locator: string;
  page: number | null;
  excerpt: string;
}

export interface TermReview {
  key: LeaseTermKey;
  label: string;
  /** The current verified fact, if any. */
  fact: { id: string; value: Json; verifiedAt: string } | null;
  /** The newest proposal still waiting for a decision, if any. */
  proposal: {
    id: string;
    version: number;
    value: Json | null;
    extractionStatus: string;
    status: string;
    note: string | null;
    conflictsWithFact: boolean;
    evidence: EvidenceView[];
  } | null;
  /** The owner's last decision when nothing is waiting (rejected or confirmed absent). */
  decided: string | null;
}

export interface LeaseReview {
  leaseVersion: { id: string; title: string; versionNo: number; tenancyLabel: string; documentId: string | null } | null;
  run: { status: string; errorCode: string | null; warnings: string[] } | null;
  currency: string;
  terms: TermReview[];
  rules: {
    ruleSetId: string;
    items: { key: string; topic: string; clause: string | null; effect: string; statement: string; status: string; evidence: EvidenceView[] }[];
  } | null;
  sections: number;
}

function toEvidence(e: { locator_kind: string; page_number: number | null; page_end: number | null; text_start: number | null; text_end: number | null; excerpt: string }): EvidenceView {
  const locator =
    e.locator_kind === "page"
      ? e.page_end && e.page_end !== e.page_number
        ? `pp. ${e.page_number}-${e.page_end}`
        : `p. ${e.page_number}`
      : `characters ${e.text_start}-${e.text_end}`;
  return { locator, page: e.page_number, excerpt: e.excerpt };
}

function pageOf(locator: string): number | null {
  const m = /^pp?\. (\d+)/.exec(locator);
  return m ? Number(m[1]) : null;
}

/** The live lease of a property with what was extracted and what the owner decided. */
export async function getLeaseReview(client: Client, workspaceId: string, propertyId: string, currency: string): Promise<LeaseReview> {
  const empty: LeaseReview = { leaseVersion: null, run: null, currency, terms: [], rules: null, sections: 0 };
  const { data: lease, error } = await client
    .from("lease_versions")
    .select("id, title, version_no, source_document_id, tenancies(label)")
    .eq("workspace_id", workspaceId)
    .eq("property_id", propertyId)
    .neq("status", "superseded")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) fail(error);
  if (!lease) return empty;

  const [runs, proposals, facts, events, ruleSets] = await Promise.all([
    client.from("extraction_runs").select("id, status, error_code, warnings, rule_set_id, requested_at").eq("lease_version_id", lease.id).order("requested_at", { ascending: false }).limit(5),
    client
      .from("fact_proposals")
      .select("id, version, field_key, value_json, extraction_status, status, note, expected_current_fact_id, created_at, fact_proposal_evidence(evidence(locator_kind, page_number, page_end, text_start, text_end, excerpt))")
      .eq("lease_version_id", lease.id)
      .order("created_at", { ascending: false }),
    client.from("verified_facts").select("id, field_key, value_json, verified_at").eq("lease_version_id", lease.id).eq("status", "current"),
    client.from("fact_review_events").select("proposal_id, decision, occurred_at").eq("workspace_id", workspaceId).eq("property_id", propertyId).order("occurred_at", { ascending: false }),
    client.from("lease_rule_sets").select("id, extracted_at").eq("lease_version_id", lease.id).order("extracted_at", { ascending: false }).limit(1),
  ]);
  for (const r of [runs, proposals, facts, events, ruleSets]) if (r.error) fail(r.error);

  const latestRun = runs.data?.[0];
  const latestSucceeded = runs.data?.find((r) => r.status === "succeeded");
  const terms: TermReview[] = LEASE_TERM_KEYS.map((key) => {
    const fact = facts.data?.find((f) => f.field_key === key);
    const forKey = (proposals.data ?? []).filter((p) => p.field_key === key);
    const open = forKey.find((p) => p.status === "pending");
    const lastDecided = forKey.find((p) => ["rejected", "confirmed_absent"].includes(p.status));
    return {
      key,
      label: LEASE_TERMS[key].label,
      fact: fact ? { id: fact.id, value: fact.value_json, verifiedAt: fact.verified_at } : null,
      proposal: open
        ? {
            id: open.id,
            version: open.version,
            value: open.value_json,
            extractionStatus: open.extraction_status,
            status: open.status,
            note: open.note,
            conflictsWithFact: Boolean(open.expected_current_fact_id && fact),
            evidence: (open.fact_proposal_evidence ?? []).flatMap((pe) => (pe.evidence ? [toEvidence(pe.evidence)] : [])),
          }
        : null,
      decided: !open && !fact && lastDecided ? lastDecided.status : null,
    };
  });

  let rules: LeaseReview["rules"] = null;
  const ruleSet = ruleSets.data?.[0];
  if (ruleSet) {
    const { data, error: rulesError } = await client
      .from("lease_rules")
      .select("rule_key, topic, clause, effect, statement, verification_status, evidence")
      .eq("rule_set_id", ruleSet.id);
    if (rulesError) fail(rulesError);
    rules = {
      ruleSetId: ruleSet.id,
      items: (data ?? [])
        .map((r) => ({
          key: r.rule_key,
          topic: r.topic,
          clause: r.clause,
          effect: r.effect,
          statement: r.statement,
          status: r.verification_status,
          evidence: ((r.evidence as { locator: string; excerpt: string }[]) ?? []).map((e) => ({ locator: e.locator, page: pageOf(e.locator), excerpt: e.excerpt })),
        }))
        .sort((a, b) => Number(a.key.slice(1)) - Number(b.key.slice(1))),
    };
  }
  let sections = 0;
  if (latestSucceeded) {
    const { count } = await client.from("lease_sections").select("id", { count: "exact", head: true }).eq("extraction_run_id", latestSucceeded.id);
    sections = count ?? 0;
  }
  const tenancy = lease.tenancies as unknown as { label: string } | null;
  return {
    leaseVersion: { id: lease.id, title: lease.title, versionNo: lease.version_no, tenancyLabel: tenancy?.label ?? "", documentId: lease.source_document_id },
    run: latestRun ? { status: latestRun.status, errorCode: latestRun.error_code, warnings: (latestRun.warnings as string[]) ?? [] } : null,
    currency,
    terms,
    rules,
    sections,
  };
}

/** The owner's decision on one extracted value. Values are normalised with the same rules as extraction. */
export async function reviewFactProposal(
  client: Client,
  input: { proposalId: string; expectedVersion: number; decision: "verify" | "correct" | "reject" | "confirm_absent"; value?: unknown; reason?: string; currency: string },
  meta: { correlationId: string },
) {
  let value: Json | null = null;
  if (input.decision === "correct") {
    const { data: p, error } = await client.from("fact_proposals").select("field_key").eq("id", input.proposalId).maybeSingle();
    if (error) fail(error);
    if (!p || !(LEASE_TERM_KEYS as string[]).includes(p.field_key)) throw new DomainError(404, "not_found");
    const normalised = normaliseTermValue(p.field_key as LeaseTermKey, input.value, input.currency);
    if (!normalised.ok) throw new DomainError(422, "validation_failed", { fields: { value: normalised.reason } });
    value = normalised.value as Json;
  }
  const { data, error } = await client.rpc("review_fact_proposal", {
    p_proposal_id: input.proposalId,
    p_expected_version: input.expectedVersion,
    p_decision: input.decision,
    ...(value !== null ? { p_value: value } : {}),
    ...(input.reason ? { p_reason: input.reason } : {}),
    p_correlation_id: meta.correlationId,
  });
  if (error) fail(error);
  return data;
}

export async function reviewLeaseRules(
  client: Client,
  input: { ruleSetId: string; ruleKeys: string[]; status: "proposed" | "verified" | "rejected" },
  meta: { correlationId: string },
): Promise<number> {
  const { data, error } = await client.rpc("review_lease_rules", {
    p_rule_set_id: input.ruleSetId,
    p_rule_keys: input.ruleKeys,
    p_status: input.status,
    p_correlation_id: meta.correlationId,
  });
  if (error) fail(error);
  return data ?? 0;
}

/** A valid ID from another property or workspace is a 404 (route scope, contract §6). */
export async function assertInPropertyScope(
  client: Client,
  table: "documents" | "fact_proposals" | "lease_rule_sets",
  id: string,
  workspaceId: string,
  propertyId: string,
): Promise<void> {
  const { data, error } = await client.from(table).select("id").eq("id", id).eq("workspace_id", workspaceId).eq("property_id", propertyId).maybeSingle();
  if (error) fail(error);
  if (!data) throw new DomainError(404, "not_found");
}
