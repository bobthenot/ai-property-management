import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { DomainError, fromDatabaseError } from "@/modules/governance";

import { REQUEST_LABEL, STARTER_TEMPLATES, type ConsentFormView, type FormQuestion, type RequestType } from "./templates";

/**
 * Tenant paperwork, owner side (plan 7). Reads through RLS; writes through
 * the database commands publish_form_template and decide_consent_request.
 * The form link itself is an outbound action the owner approves in the inbox.
 */

type Client = SupabaseClient<Database>;
interface Meta {
  correlationId: string;
}

function fail(error: unknown): never {
  throw fromDatabaseError(error as { code?: string; message?: string; details?: string });
}

export interface ConsentRequestItem {
  id: string;
  propertyId: string;
  propertyLabel: string;
  requestType: RequestType;
  tenantContact: string;
  language: "en" | "es";
  summary: string;
  status: "requested" | "form_sent" | "signed" | "approved" | "declined";
  createdAt: string;
  signedAt: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  version: number;
  formTitle: string | null;
  questions: FormQuestion[];
  tenantSignature: { name: string; signedAt: string; answers: Record<string, string> } | null;
}

const REQUEST_SELECT =
  "id, property_id, request_type, tenant_contact, language, summary, status, created_at, signed_at, decided_at, decision_note, version, properties(label), consent_form_templates(title, questions), consent_signatures(signer_kind, signer_name, signed_at, answers)";

type RequestDb = {
  id: string;
  property_id: string;
  request_type: string;
  tenant_contact: string;
  language: string;
  summary: string;
  status: string;
  created_at: string;
  signed_at: string | null;
  decided_at: string | null;
  decision_note: string | null;
  version: number;
  properties: { label: string } | null;
  consent_form_templates: { title: string; questions: unknown } | null;
  consent_signatures: { signer_kind: string; signer_name: string; signed_at: string; answers: unknown }[];
};

function toItem(r: RequestDb): ConsentRequestItem {
  const tenant = r.consent_signatures.find((s) => s.signer_kind === "tenant");
  return {
    id: r.id,
    propertyId: r.property_id,
    propertyLabel: r.properties?.label ?? "",
    requestType: r.request_type as RequestType,
    tenantContact: r.tenant_contact,
    language: r.language as "en" | "es",
    summary: r.summary,
    status: r.status as ConsentRequestItem["status"],
    createdAt: r.created_at,
    signedAt: r.signed_at,
    decidedAt: r.decided_at,
    decisionNote: r.decision_note,
    version: r.version,
    formTitle: r.consent_form_templates?.title ?? null,
    questions: (r.consent_form_templates?.questions as FormQuestion[] | undefined) ?? [],
    tenantSignature: tenant ? { name: tenant.signer_name, signedAt: tenant.signed_at, answers: tenant.answers as Record<string, string> } : null,
  };
}

/** Open requests first, then those decided in the last 30 days. */
export async function listConsentRequests(client: Client, workspaceId: string, opts: { propertyId?: string } = {}): Promise<ConsentRequestItem[]> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  let q = client
    .from("consent_requests")
    .select(REQUEST_SELECT)
    .eq("workspace_id", workspaceId)
    .or(`status.in.(requested,form_sent,signed),decided_at.gte.${since}`)
    .order("created_at", { ascending: false })
    .limit(100);
  if (opts.propertyId) q = q.eq("property_id", opts.propertyId);
  const { data, error } = await q;
  if (error) fail(error);
  const items = ((data ?? []) as unknown as RequestDb[]).map(toItem);
  const open = (s: string) => (["requested", "form_sent", "signed"].includes(s) ? 0 : 1);
  return items.sort((a, b) => open(a.status) - open(b.status));
}

/** The text the tenant gets with the owner's decision; shown to the owner before they click. */
export function decisionMessage(item: Pick<ConsentRequestItem, "requestType" | "language" | "status">, decision: "approve" | "decline"): string {
  const label = REQUEST_LABEL[item.requestType][item.language];
  const signed = item.status === "signed";
  if (item.language === "es") {
    if (decision === "decline") return `Lo siento, esta vez el propietario no puede aprobar tu solicitud de ${label}.`;
    return signed
      ? `Buenas noticias, el propietario ha aprobado tu solicitud de ${label}. Tienes tu copia firmada en el mismo enlace que te mandé.`
      : `Buenas noticias, el propietario ha dicho que sí a tu solicitud de ${label}.`;
  }
  if (decision === "decline") return `Sorry, the landlord can't approve your ${label} request this time.`;
  return signed
    ? `Good news, the landlord approved your ${label} request. Your signed copy is at the same link I sent you before.`
    : `Good news, the landlord said yes to your ${label} request.`;
}

export async function decideConsentRequest(
  client: Client,
  requestId: string,
  input: { expectedVersion: number; decision: "approve" | "decline"; note?: string | null },
  meta: Meta,
): Promise<ConsentRequestItem> {
  const { data, error } = await client.from("consent_requests").select(REQUEST_SELECT).eq("id", requestId).maybeSingle();
  if (error) fail(error);
  if (!data) throw new DomainError(404, "not_found");
  const item = toItem(data as unknown as RequestDb);
  const r = await client.rpc("decide_consent_request", {
    p_request_id: requestId,
    p_expected_version: input.expectedVersion,
    p_decision: input.decision,
    ...(input.note ? { p_note: input.note } : {}),
    p_message: decisionMessage(item, input.decision),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  const row = r.data as { status: string; version: number; decided_at: string };
  return { ...item, status: row.status as ConsentRequestItem["status"], version: row.version, decidedAt: row.decided_at };
}

// ---------------------------------------------------------------- forms

export interface FormTemplate {
  id: string;
  requestType: RequestType;
  templateVersion: number;
  language: "en" | "es";
  title: string;
  questions: FormQuestion[];
  agreement: string;
  agreementSha256: string;
  publishedAt: string;
}

export async function listFormTemplates(client: Client, workspaceId: string, propertyId: string): Promise<FormTemplate[]> {
  const { data, error } = await client
    .from("consent_form_templates")
    .select("id, request_type, template_version, language, title, questions, agreement, agreement_sha256, published_at")
    .eq("workspace_id", workspaceId)
    .eq("property_id", propertyId)
    .eq("status", "published");
  if (error) fail(error);
  return (data ?? []).map((t) => ({
    id: t.id,
    requestType: t.request_type as RequestType,
    templateVersion: t.template_version,
    language: t.language as "en" | "es",
    title: t.title,
    questions: t.questions as unknown as FormQuestion[],
    agreement: t.agreement,
    agreementSha256: t.agreement_sha256,
    publishedAt: t.published_at,
  }));
}

/** Publishes a form; questions default to the starter form's. Editors and above. */
export async function publishFormTemplate(
  client: Client,
  propertyId: string,
  input: { requestType: RequestType; language: "en" | "es"; title?: string; agreement?: string; questions?: FormQuestion[] },
  meta: Meta,
): Promise<FormTemplate> {
  const starter = STARTER_TEMPLATES[input.requestType][input.language];
  const r = await client.rpc("publish_form_template", {
    p_property_id: propertyId,
    p_request_type: input.requestType,
    p_language: input.language,
    p_title: input.title?.trim() || starter.title,
    p_questions: JSON.parse(JSON.stringify(input.questions ?? starter.questions)),
    p_agreement: input.agreement?.trim() || starter.agreement,
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  const t = r.data as unknown as { id: string; request_type: string; template_version: number; language: string; title: string; questions: FormQuestion[]; agreement: string; agreement_sha256: string; published_at: string };
  return {
    id: t.id,
    requestType: t.request_type as RequestType,
    templateVersion: t.template_version,
    language: t.language as "en" | "es",
    title: t.title,
    questions: t.questions,
    agreement: t.agreement,
    agreementSha256: t.agreement_sha256,
    publishedAt: t.published_at,
  };
}

/** The signed record, for the owner's copy of the PDF. */
export async function getConsentView(client: Client, workspaceId: string, requestId: string): Promise<ConsentFormView | null> {
  const { data, error } = await client
    .from("consent_requests")
    .select(
      "id, request_type, status, language, decided_at, form_sent_at, token_expires_at, properties(label), consent_form_templates(title, template_version, language, questions, agreement, agreement_sha256), consent_signatures(signer_kind, signer_name, signed_at, answers, agreement_sha256)",
    )
    .eq("workspace_id", workspaceId)
    .eq("id", requestId)
    .maybeSingle();
  if (error) fail(error);
  const r = data as unknown as {
    id: string;
    request_type: string;
    status: string;
    decided_at: string | null;
    form_sent_at: string | null;
    token_expires_at: string | null;
    properties: { label: string } | null;
    consent_form_templates: { title: string; template_version: number; language: string; questions: FormQuestion[]; agreement: string; agreement_sha256: string } | null;
    consent_signatures: { signer_kind: "tenant" | "owner"; signer_name: string; signed_at: string; answers: Record<string, string>; agreement_sha256: string }[];
  } | null;
  if (!r?.consent_form_templates || r.status === "requested") return null;
  const t = r.consent_form_templates;
  return {
    requestId: r.id,
    requestType: r.request_type as RequestType,
    status: r.status as ConsentFormView["status"],
    expired: r.status === "form_sent" && !!r.token_expires_at && Date.parse(r.token_expires_at) <= Date.now(),
    language: t.language as "en" | "es",
    propertyLabel: r.properties?.label ?? "",
    title: t.title,
    templateVersion: t.template_version,
    questions: t.questions,
    agreement: t.agreement,
    agreementSha256: t.agreement_sha256,
    formSentAt: r.form_sent_at,
    decidedAt: r.decided_at,
    signatures: [...r.consent_signatures]
      .sort((a, b) => a.signed_at.localeCompare(b.signed_at))
      .map((s) => ({ signerKind: s.signer_kind, signerName: s.signer_name, answers: s.answers ?? {}, signedAt: s.signed_at, agreementSha256: s.agreement_sha256 })),
  };
}
