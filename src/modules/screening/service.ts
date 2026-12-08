import "server-only";

import { createHash, randomBytes } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { DomainError, fromDatabaseError } from "@/modules/governance";

import { validateCriteria, type CriteriaSet, type Condition } from "./criteria";
import { checkDecision, type DecisionInput } from "./decision";
import { evaluate, type CriterionResult, type Evaluation, type Facts, type FactValue } from "./engine";
import { noticeBody, summarize, type Lang } from "./notices";

type Client = SupabaseClient<Database>;
type Meta = { correlationId: string };

function fail(error: unknown): never {
  throw fromDatabaseError(error as { code?: string; message?: string; details?: string });
}

/** A random link token (43 characters); only its SHA-256 is stored. */
export function newLinkToken(): string {
  return randomBytes(32).toString("base64url");
}

export function tokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

// ---------------------------------------------------------------- criteria

export interface CriteriaVersion {
  id: string;
  versionNo: number;
  status: "draft" | "published" | "retired";
  criteria: CriteriaSet;
  publishedAt: string | null;
}

const toVersion = (r: { id: string; version_no: number; status: string; criteria: unknown; published_at: string | null }): CriteriaVersion => ({
  id: r.id,
  versionNo: r.version_no,
  status: r.status as CriteriaVersion["status"],
  criteria: r.criteria as CriteriaSet,
  publishedAt: r.published_at,
});

export async function getCriteria(client: Client, propertyId: string): Promise<{ draft: CriteriaVersion | null; published: CriteriaVersion | null }> {
  const r = await client.from("screening_criteria_sets").select("id, version_no, status, criteria, published_at")
    .eq("property_id", propertyId).in("status", ["draft", "published"]);
  if (r.error) fail(r.error);
  const rows = (r.data ?? []).map(toVersion);
  return { draft: rows.find((x) => x.status === "draft") ?? null, published: rows.find((x) => x.status === "published") ?? null };
}

export async function saveCriteria(client: Client, propertyId: string, set: CriteriaSet, meta: Meta): Promise<CriteriaVersion> {
  const problems = validateCriteria(set);
  if (problems.length) throw new DomainError(422, "invalid_criteria", { problems });
  const r = await client.rpc("save_screening_criteria", { p_property_id: propertyId, p_criteria: set as never, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  return toVersion(r.data as never);
}

export async function publishCriteria(client: Client, setId: string, meta: Meta): Promise<CriteriaVersion> {
  const r = await client.rpc("publish_screening_criteria", { p_set_id: setId, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
  return toVersion(r.data as never);
}

// ---------------------------------------------------------------- vacancies

export interface Vacancy {
  id: string;
  propertyId: string;
  label: string;
  monthlyRentMinor: number;
  availableFrom: string;
  status: "open" | "closed" | "filled";
  criteriaSetId: string;
  createdAt: string;
  applications: { started: number; submitted: number; decided: number };
}

export async function listVacancies(client: Client, propertyId: string): Promise<Vacancy[]> {
  const r = await client.from("vacancies")
    .select("id, property_id, label, monthly_rent_minor, available_from, status, criteria_set_id, created_at, applications(status)")
    .eq("property_id", propertyId).order("created_at", { ascending: false });
  if (r.error) fail(r.error);
  return (r.data ?? []).map((v) => {
    const apps = (v.applications ?? []) as { status: string }[];
    return {
      id: v.id,
      propertyId: v.property_id,
      label: v.label,
      monthlyRentMinor: Number(v.monthly_rent_minor),
      availableFrom: v.available_from,
      status: v.status as Vacancy["status"],
      criteriaSetId: v.criteria_set_id,
      createdAt: v.created_at,
      applications: {
        started: apps.filter((a) => a.status === "started").length,
        submitted: apps.filter((a) => a.status === "submitted").length,
        decided: apps.filter((a) => a.status === "decided").length,
      },
    };
  });
}

/** Opens a vacancy. The application link token is returned once and never stored. */
export async function openVacancy(
  client: Client,
  input: { propertyId: string; spaceId: string | null; label: string; monthlyRentMinor: number; availableFrom: string },
  meta: Meta,
): Promise<{ vacancyId: string; token: string }> {
  const token = newLinkToken();
  const r = await client.rpc("open_vacancy", {
    p_property_id: input.propertyId,
    p_space_id: input.spaceId as string,
    p_label: input.label,
    p_monthly_rent_minor: input.monthlyRentMinor,
    p_available_from: input.availableFrom,
    p_token_hash: tokenHash(token),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return { vacancyId: (r.data as { id: string }).id, token };
}

export async function closeVacancy(client: Client, vacancyId: string, status: "closed" | "filled", meta: Meta): Promise<void> {
  const r = await client.rpc("close_vacancy", { p_vacancy_id: vacancyId, p_status: status, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
}

// ---------------------------------------------------------------- applications

export interface ApplicationSummary {
  id: string;
  vacancyId: string;
  status: string;
  primaryName: string;
  submittedAt: string | null;
  accommodationOpen: boolean;
  recommendation: string | null;
}

/** Submitted applications first, in the order they were completed (first complete, first reviewed). */
export async function listApplications(client: Client, propertyId: string): Promise<ApplicationSummary[]> {
  const r = await client.from("applications")
    .select("id, vacancy_id, status, submitted_at, started_at, accommodation_requested_at, accommodation_resolved_at, applicants(role, full_name), screening_evaluations(recommendation, created_at)")
    .eq("property_id", propertyId).order("submitted_at", { ascending: true, nullsFirst: false }).order("started_at", { ascending: true }).limit(500);
  if (r.error) fail(r.error);
  return (r.data ?? []).map((a) => {
    const evals = ((a.screening_evaluations ?? []) as { recommendation: string; created_at: string }[]).sort((x, y) => y.created_at.localeCompare(x.created_at));
    return {
      id: a.id,
      vacancyId: a.vacancy_id,
      status: a.status,
      primaryName: ((a.applicants ?? []) as { role: string; full_name: string }[]).find((p) => p.role === "primary")?.full_name ?? "Applicant",
      submittedAt: a.submitted_at,
      accommodationOpen: Boolean(a.accommodation_requested_at && !a.accommodation_resolved_at),
      recommendation: evals[0]?.recommendation ?? null,
    };
  });
}

export interface ApplicationDetail {
  id: string;
  propertyId: string;
  status: string;
  language: Lang;
  contactPhone: string | null;
  contactEmail: string | null;
  submittedAt: string | null;
  accommodationNote: string | null;
  accommodationOpen: boolean;
  vacancy: { id: string; label: string; monthlyRentMinor: number; availableFrom: string; criteria: CriteriaSet; currency: string };
  people: { id: string; role: string; fullName: string }[];
  facts: { name: string; value: FactValue; status: "draft" | "confirmed"; source: string; note: string | null }[];
  documents: { id: string; docType: string; fileName: string; objectKey: string; state: string }[];
  evaluation: { id: string; asOf: string; results: CriterionResult[]; recommendation: Evaluation["recommendation"]; summary: string; createdAt: string; stale: boolean } | null;
  decision: { outcome: string; reasonKeys: string[]; conditions: string[]; departure: boolean; departureReason: string | null; decidedAt: string } | null;
  notices: { kind: string; body: string; createdAt: string }[];
}

export async function getApplication(client: Client, applicationId: string): Promise<ApplicationDetail> {
  const r = await client.from("applications")
    .select(`id, property_id, status, language, contact_phone, contact_email, submitted_at, accommodation_note, accommodation_requested_at, accommodation_resolved_at,
      vacancies(id, label, monthly_rent_minor, available_from, screening_criteria_sets(criteria), properties(currency)),
      applicants(id, role, full_name, created_at),
      application_facts(name, value, status, source, note, updated_at),
      application_documents(id, doc_type, file_name, object_key, state, created_at),
      screening_evaluations(id, as_of, results, recommendation, summary, created_at),
      screening_decisions(outcome, reason_keys, conditions, departure, departure_reason, decided_at),
      applicant_notices(kind, body, created_at)`)
    .eq("id", applicationId).maybeSingle();
  if (r.error) fail(r.error);
  if (!r.data) throw new DomainError(404, "not_found", { entity: "application" });
  const a = r.data as never as {
    id: string; property_id: string; status: string; language: Lang; contact_phone: string | null; contact_email: string | null; submitted_at: string | null;
    accommodation_note: string | null; accommodation_requested_at: string | null; accommodation_resolved_at: string | null;
    vacancies: { id: string; label: string; monthly_rent_minor: number; available_from: string; screening_criteria_sets: { criteria: CriteriaSet }; properties: { currency: string } };
    applicants: { id: string; role: string; full_name: string; created_at: string }[];
    application_facts: { name: string; value: FactValue; status: "draft" | "confirmed"; source: string; note: string | null; updated_at: string }[];
    application_documents: { id: string; doc_type: string; file_name: string; object_key: string; state: string; created_at: string }[];
    screening_evaluations: { id: string; as_of: string; results: CriterionResult[]; recommendation: Evaluation["recommendation"]; summary: string; created_at: string }[];
    screening_decisions: { outcome: string; reason_keys: string[]; conditions: string[]; departure: boolean; departure_reason: string | null; decided_at: string }[] | { outcome: string; reason_keys: string[]; conditions: string[]; departure: boolean; departure_reason: string | null; decided_at: string } | null;
    applicant_notices: { kind: string; body: string; created_at: string }[];
  };
  const evals = [...a.screening_evaluations].sort((x, y) => y.created_at.localeCompare(x.created_at));
  const latest = evals[0];
  const lastFactChange = a.application_facts.reduce((m, f) => (f.updated_at > m ? f.updated_at : m), "");
  const decision = Array.isArray(a.screening_decisions) ? a.screening_decisions[0] : a.screening_decisions;
  return {
    id: a.id,
    propertyId: a.property_id,
    status: a.status,
    language: a.language,
    contactPhone: a.contact_phone,
    contactEmail: a.contact_email,
    submittedAt: a.submitted_at,
    accommodationNote: a.accommodation_note,
    accommodationOpen: Boolean(a.accommodation_requested_at && !a.accommodation_resolved_at),
    vacancy: {
      id: a.vacancies.id,
      label: a.vacancies.label,
      monthlyRentMinor: Number(a.vacancies.monthly_rent_minor),
      availableFrom: a.vacancies.available_from,
      criteria: a.vacancies.screening_criteria_sets.criteria,
      currency: a.vacancies.properties.currency,
    },
    people: [...a.applicants].sort((x, y) => x.created_at.localeCompare(y.created_at)).map((p) => ({ id: p.id, role: p.role, fullName: p.full_name })),
    facts: a.application_facts.map((f) => ({ name: f.name, value: f.value, status: f.status, source: f.source, note: f.note })).sort((x, y) => x.name.localeCompare(y.name)),
    documents: a.application_documents.map((d) => ({ id: d.id, docType: d.doc_type, fileName: d.file_name, objectKey: d.object_key, state: d.state })),
    evaluation: latest
      ? { id: latest.id, asOf: latest.as_of, results: latest.results, recommendation: latest.recommendation, summary: latest.summary, createdAt: latest.created_at, stale: lastFactChange > latest.created_at }
      : null,
    decision: decision
      ? { outcome: decision.outcome, reasonKeys: decision.reason_keys, conditions: decision.conditions, departure: decision.departure, departureReason: decision.departure_reason, decidedAt: decision.decided_at }
      : null,
    notices: [...a.applicant_notices].sort((x, y) => x.created_at.localeCompare(y.created_at)).map((n) => ({ kind: n.kind, body: n.body, createdAt: n.created_at })),
  };
}

/** Short-lived link for the owner to open an applicant's document. */
export async function documentUrl(client: Client, objectKey: string): Promise<string | null> {
  const r = await client.storage.from("application-documents").createSignedUrl(objectKey, 300);
  return r.error ? null : r.data.signedUrl;
}

export async function setFact(
  client: Client,
  applicationId: string,
  input: { name: string; value: FactValue; confirm: boolean; note?: string },
  meta: Meta,
): Promise<void> {
  const r = await client.rpc("set_application_fact", {
    p_application_id: applicationId, p_name: input.name, p_value: input.value as never, p_confirm: input.confirm,
    p_note: input.note ?? "", p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
}

/** The facts the engine sees: confirmed facts, plus the rent from the vacancy (a fact the owner set). */
export function engineFacts(app: ApplicationDetail): Facts {
  const facts: Facts = {};
  for (const f of app.facts) facts[f.name] = { value: f.value, status: f.status };
  facts.monthly_rent = { value: app.vacancy.monthlyRentMinor, status: "confirmed" };
  return facts;
}

/** Runs the rules engine on the confirmed facts and stores the result. */
export async function evaluateApplication(client: Client, applicationId: string, asOf: string, meta: Meta): Promise<void> {
  const app = await getApplication(client, applicationId);
  const e = evaluate(app.vacancy.criteria, engineFacts(app), asOf);
  const r = await client.rpc("record_screening_evaluation", {
    p_application_id: applicationId, p_as_of: asOf, p_results: e.results as never, p_recommendation: e.recommendation,
    p_summary: summarize(e, app.vacancy.currency), p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
}

export async function resolveAccommodation(client: Client, applicationId: string, meta: Meta): Promise<void> {
  const r = await client.rpc("resolve_accommodation", { p_application_id: applicationId, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
}

/** The owner's decision: checked here for a clear message, and again in the database. */
export async function decideApplication(client: Client, applicationId: string, input: DecisionInput, meta: Meta): Promise<void> {
  const app = await getApplication(client, applicationId);
  if (!app.evaluation) throw new DomainError(409, "not_evaluated", {});
  if (app.evaluation.stale) throw new DomainError(409, "evaluation_out_of_date", {});
  const offered = app.vacancy.criteria.conditions.map((c) => c.kind);
  const check = checkDecision({ results: app.evaluation.results, recommendation: app.evaluation.recommendation }, input, {
    offeredConditions: offered,
    accommodationOpen: app.accommodationOpen,
  });
  if (!check.ok) throw new DomainError(422, check.error, {});
  const kind = input.outcome === "approve" ? "approved" : input.outcome === "approve_with_conditions" ? "approved_with_conditions" : "declined";
  const chosen: Condition[] = app.vacancy.criteria.conditions.filter((c) => (input.conditions ?? []).includes(c.kind));
  const reasons = app.evaluation.results.filter((r) => input.reasonKeys.includes(r.key)).map((r) => r.label);
  const body = noticeBody(kind, app.language, { homeLabel: app.vacancy.label, conditions: chosen, reasons, nonScreening: Boolean(input.nonScreeningReason) });
  const r = await client.rpc("decide_application", {
    p_application_id: applicationId,
    p_evaluation_id: app.evaluation.id,
    p_outcome: input.outcome,
    p_reason_keys: input.reasonKeys,
    p_non_screening_reason: (input.nonScreeningReason ?? null) as string,
    p_conditions: input.conditions ?? [],
    p_departure_reason: (input.departureReason ?? null) as string,
    p_notice_body: body,
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
}
