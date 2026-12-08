import "server-only";

import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { DomainError, fromDatabaseError } from "@/modules/governance";

import type { CriteriaSet } from "./criteria";
import { consentText, type Lang } from "./notices";
import { newLinkToken } from "./service";

/**
 * The applicant's side (not signed in). Every call goes through the
 * database's applicant functions with the applicant's link token.
 */

type Client = SupabaseClient<Database>;

function fail(error: unknown): never {
  throw fromDatabaseError(error as { code?: string; message?: string; details?: string });
}

export interface PublicVacancy {
  label: string;
  status: string;
  monthlyRentMinor: number;
  availableFrom: string;
  property: { label: string; currency: string; locality: string | null };
  criteria: CriteriaSet;
}

export async function publicVacancy(client: Client, token: string): Promise<PublicVacancy | null> {
  const r = await client.rpc("applicant_vacancy", { p_vacancy_token: token });
  if (r.error) fail(r.error);
  return (r.data as unknown as PublicVacancy | null) ?? null;
}

export async function startApplication(
  client: Client,
  vacancyToken: string,
  input: { fullName: string; phone: string; email: string; language: Lang },
): Promise<string> {
  const token = newLinkToken();
  const r = await client.rpc("applicant_start", {
    p_vacancy_token: vacancyToken, p_application_token: token, p_full_name: input.fullName,
    p_phone: input.phone, p_email: input.email, p_language: input.language,
  });
  if (r.error) fail(r.error);
  return token;
}

export interface ApplicantView {
  id: string;
  status: "started" | "submitted" | "decided" | "incomplete_closed" | "withdrawn";
  language: Lang;
  submittedAt: string | null;
  accommodationRequested: boolean;
  vacancy: { label: string; monthlyRentMinor: number; availableFrom: string; criteria: CriteriaSet; currency: string; propertyLabel: string };
  applicants: { id: string; role: string; fullName: string }[];
  answers: Record<string, number | boolean | string[]>;
  documents: { id: string; docType: string; fileName: string }[];
  consented: boolean;
  notices: { kind: string; body: string; at: string }[];
}

export async function viewApplication(client: Client, token: string): Promise<ApplicantView | null> {
  const r = await client.rpc("applicant_view", { p_token: token });
  if (r.error) {
    if (r.error.message?.includes("not_found") || r.error.code === "PT404") return null;
    fail(r.error);
  }
  return r.data as unknown as ApplicantView;
}

export async function saveAnswers(client: Client, token: string, answers: Record<string, number | boolean | string[]>): Promise<void> {
  const r = await client.rpc("applicant_save_answers", { p_token: token, p_answers: answers as never });
  if (r.error) fail(r.error);
}

export async function addPerson(client: Client, token: string, role: "co_applicant" | "guarantor", fullName: string): Promise<void> {
  const r = await client.rpc("applicant_add_person", { p_token: token, p_role: role, p_full_name: fullName });
  if (r.error) fail(r.error);
}

export const DOC_MEDIA_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic", "image/webp"] as const;
export const DOC_MAX_BYTES = 10 * 1024 * 1024;

export async function uploadDocument(client: Client, token: string, docType: string, file: File): Promise<void> {
  if (!DOC_MEDIA_TYPES.includes(file.type as (typeof DOC_MEDIA_TYPES)[number])) throw new DomainError(422, "unsupported_file_type", {});
  if (file.size < 1 || file.size > DOC_MAX_BYTES) throw new DomainError(422, "file_too_large", {});
  const bytes = Buffer.from(await file.arrayBuffer());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const name = (file.name || "document").replace(/[^\p{L}\p{N} ._()-]/gu, "_").slice(0, 200) || "document";
  const reserved = await client.rpc("applicant_reserve_document", {
    p_token: token, p_doc_type: docType, p_file_name: name, p_media_type: file.type, p_byte_size: bytes.length, p_sha256: sha256,
  });
  if (reserved.error) fail(reserved.error);
  const { id, objectKey } = reserved.data as { id: string; objectKey: string };
  const put = await client.storage.from("application-documents").upload(objectKey, bytes, { contentType: file.type, upsert: false });
  if (put.error) throw new DomainError(503, "upload_failed", {});
  const fin = await client.rpc("applicant_finalize_document", { p_token: token, p_document_id: id });
  if (fin.error) fail(fin.error);
}

export async function consent(client: Client, token: string, view: ApplicantView, typedName: string): Promise<void> {
  const text = consentText(view.language, view.vacancy.label);
  const r = await client.rpc("applicant_consent", {
    p_token: token, p_typed_name: typedName, p_consent_text_sha256: createHash("sha256").update(text, "utf8").digest("hex"),
  });
  if (r.error) fail(r.error);
}

export async function submit(client: Client, token: string): Promise<void> {
  const r = await client.rpc("applicant_submit", { p_token: token });
  if (r.error) fail(r.error);
}

export async function withdraw(client: Client, token: string): Promise<void> {
  const r = await client.rpc("applicant_withdraw", { p_token: token });
  if (r.error) fail(r.error);
}

export async function requestAccommodation(client: Client, token: string, note: string): Promise<void> {
  const r = await client.rpc("applicant_request_accommodation", { p_token: token, p_note: note });
  if (r.error) fail(r.error);
}
