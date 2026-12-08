import "server-only";

import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { DomainError, fromDatabaseError } from "@/modules/governance";

import { fillTemplate, hasBlanks, holdUntil, templateFor, type NoticeLang } from "@/modules/notice-templates";

type Client = SupabaseClient<Database>;
type Meta = { correlationId: string };

function fail(error: unknown): never {
  throw fromDatabaseError(error as { code?: string; message?: string; details?: string });
}

export interface Audience {
  scope: "property" | "spaces" | "tenancies";
  ids?: string[];
}

export interface BroadcastRecipient {
  id: string;
  tenancyId: string | null;
  contactAddress: string;
  language: NoticeLang;
  outcome: string;
  sentAt: string | null;
}

export interface Broadcast {
  id: string;
  kind: string;
  audience: Audience;
  texts: Partial<Record<NoticeLang, string>>;
  urgent: boolean;
  sendAfter: string;
  status: string;
  createdAt: string;
  approvedAt: string | null;
  recipients: BroadcastRecipient[];
}

export function textSha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export async function listBroadcasts(client: Client, propertyId: string): Promise<Broadcast[]> {
  const [b, r] = await Promise.all([
    client.from("notice_broadcasts").select("*").eq("property_id", propertyId).order("created_at", { ascending: false }).limit(50),
    client.from("notice_recipients").select("*").eq("property_id", propertyId).order("contact_address").limit(2000),
  ]);
  if (b.error) fail(b.error);
  if (r.error) fail(r.error);
  return (b.data ?? []).map((x) => ({
    id: x.id,
    kind: x.kind,
    audience: x.audience as unknown as Audience,
    texts: x.texts as Partial<Record<NoticeLang, string>>,
    urgent: x.urgent,
    sendAfter: x.send_after,
    status: x.status,
    createdAt: x.created_at,
    approvedAt: x.approved_at,
    recipients: (r.data ?? []).filter((y) => y.broadcast_id === x.id).map((y) => ({
      id: y.id, tenancyId: y.tenancy_id, contactAddress: y.contact_address, language: y.language as NoticeLang, outcome: y.outcome, sentAt: y.sent_at,
    })),
  }));
}

/** Drafts a notice from a template. Code fills the text; the owner approves it next. */
export async function draftBroadcast(
  client: Client,
  input: { propertyId: string; timezone: string; template: string; values: Record<string, string>; languages: NoticeLang[]; audience: Audience; urgent: boolean; now?: Date },
  meta: Meta,
): Promise<{ id: string }> {
  const t = templateFor(input.template);
  if (!t) throw new DomainError(422, "unknown_template");
  if (!input.languages.length) throw new DomainError(422, "no_language");
  const texts: Partial<Record<NoticeLang, string>> = {};
  for (const lang of input.languages) {
    const text = fillTemplate(t, lang, input.values);
    if (hasBlanks(text)) throw new DomainError(422, "template_blanks");
    if (text.length > 640) throw new DomainError(422, "text_too_long");
    texts[lang] = text;
  }
  if (input.audience.scope !== "property" && !input.audience.ids?.length) throw new DomainError(422, "empty_audience");
  const r = await client.rpc("create_notice_broadcast", {
    p_property_id: input.propertyId,
    p_kind: t.key,
    p_audience: input.audience as never,
    p_texts: texts as never,
    p_urgent: input.urgent,
    p_send_after: holdUntil(input.now ?? new Date(), input.timezone, input.urgent).toISOString(),
    p_correlation_id: meta.correlationId,
  });
  if (r.error) fail(r.error);
  return { id: (r.data as unknown as { id: string }).id };
}

/** Approves the texts the owner saw (their hashes come back from the page). */
export async function approveBroadcast(client: Client, broadcastId: string, textSha256s: Partial<Record<NoticeLang, string>>, meta: Meta): Promise<void> {
  const r = await client.rpc("approve_notice_broadcast", { p_broadcast_id: broadcastId, p_text_sha256: textSha256s as never, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
}

export async function cancelBroadcast(client: Client, broadcastId: string, meta: Meta): Promise<void> {
  const r = await client.rpc("cancel_notice_broadcast", { p_broadcast_id: broadcastId, p_correlation_id: meta.correlationId });
  if (r.error) fail(r.error);
}
