import { createHash, randomUUID } from "node:crypto";

import { z } from "zod";

import { AgentDbError, call, type AgentClient } from "../../integrations/supabase/agent-db.js";
import { outboundActionV1, type OutboundActionV1 } from "../outbound-approvals.js";
import { QUESTION_KINDS, REQUEST_TYPES, type ConsentFormView, type FormQuestion, type RequestType } from "./types.js";

/**
 * The agent runtime's side of tenant paperwork (migration 20261209200000).
 * The database decides everything that matters: one open request per tenant
 * and type, a form link only from a published template and only through an
 * owner-approved action, a signature only for the exact words shown.
 */

const requestRow = z.object({
  id: z.uuid(),
  request_type: z.enum(REQUEST_TYPES),
  tenant_contact: z.string(),
  language: z.enum(["en", "es"]),
  summary: z.string(),
  status: z.enum(["requested", "form_sent", "signed", "approved", "declined"]),
});
export type ConsentRequestRow = z.infer<typeof requestRow>;

const templateRef = z.object({ id: z.uuid(), title: z.string(), templateVersion: z.number().int() });
export type TemplateRef = z.infer<typeof templateRef>;

const question = z.object({
  key: z.string(),
  label: z.string(),
  kind: z.enum(QUESTION_KINDS),
  required: z.boolean().optional(),
});

export const consentFormView = z.object({
  requestId: z.uuid(),
  requestType: z.enum(REQUEST_TYPES),
  status: z.enum(["form_sent", "signed", "approved", "declined"]),
  expired: z.boolean(),
  language: z.enum(["en", "es"]),
  propertyLabel: z.string(),
  title: z.string(),
  templateVersion: z.number().int(),
  questions: z.array(question),
  agreement: z.string(),
  agreementSha256: z.string().regex(/^[0-9a-f]{64}$/),
  formSentAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  signatures: z.array(
    z.object({
      signerKind: z.enum(["tenant", "owner"]),
      signerName: z.string(),
      answers: z.record(z.string(), z.string()),
      signedAt: z.string(),
      agreementSha256: z.string(),
    }),
  ),
});
export type { ConsentFormView } from "./types.js";
// The schema and the shared view type must agree.
const _viewMatches: z.infer<typeof consentFormView> extends ConsentFormView ? true : never = true;
void _viewMatches;

export interface RequestInput {
  contact: string;
  requestType: RequestType;
  summary: string;
  language: "en" | "es";
  conversationId?: string;
}

export interface SignInput {
  name: string;
  answers: Record<string, string>;
  agreementSha256: string;
  ip?: string;
  userAgent?: string;
}

/** Why a signature was refused, in words the page can show. */
export type SignRefusal = "not_found" | "already_signed" | "expired" | "agreement_changed" | "invalid";

export interface PaperworkStore {
  request(input: RequestInput): Promise<{ request: ConsentRequestRow; existing: boolean; template: TemplateRef | null }>;
  needingForm(): Promise<{ request: ConsentRequestRow; template: TemplateRef }[]>;
  proposeForm(requestId: string, tokenHash: string, payload: Record<string, unknown>, summary: string): Promise<OutboundActionV1>;
  form(tokenHash: string): Promise<ConsentFormView | null>;
  /** null when signed; otherwise why not. */
  sign(tokenHash: string, input: SignInput): Promise<SignRefusal | null>;
}

export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export class SupabasePaperworkStore implements PaperworkStore {
  constructor(
    private readonly db: AgentClient,
    private readonly propertyId: string,
  ) {}

  async request(input: RequestInput) {
    const r = z
      .object({ request: requestRow, existing: z.boolean(), template: templateRef.nullable() })
      .parse(
        await call(this.db, "agent_request_consent", {
          p_property_id: this.propertyId,
          p_contact: input.contact,
          p_request_type: input.requestType,
          p_summary: input.summary.slice(0, 300),
          p_language: input.language,
          ...(input.conversationId ? { p_conversation_id: input.conversationId } : {}),
        }),
      );
    return r;
  }

  async needingForm() {
    return z
      .array(z.object({ request: requestRow, template: templateRef }))
      .parse(await call(this.db, "agent_consent_requests_needing_form", { p_property_id: this.propertyId }));
  }

  async proposeForm(requestId: string, hash: string, payload: Record<string, unknown>, summary: string) {
    return outboundActionV1.parse(
      await call(this.db, "agent_propose_consent_form", {
        p_request_id: requestId,
        p_token_hash: hash,
        p_payload: JSON.parse(JSON.stringify(payload)),
        p_summary: summary.slice(0, 300),
      }),
    );
  }

  async form(hash: string) {
    const v = await call(this.db, "agent_consent_form", { p_property_id: this.propertyId, p_token_hash: hash });
    return v ? consentFormView.parse(v) : null;
  }

  async sign(hash: string, input: SignInput): Promise<SignRefusal | null> {
    try {
      await call(this.db, "agent_sign_consent_form", {
        p_property_id: this.propertyId,
        p_token_hash: hash,
        p_signer_name: input.name,
        p_answers: input.answers,
        p_agreement_sha256: input.agreementSha256,
        ...(input.ip ? { p_ip: input.ip } : {}),
        ...(input.userAgent ? { p_user_agent: input.userAgent } : {}),
      });
      return null;
    } catch (err) {
      if (!(err instanceof AgentDbError)) throw err;
      return REFUSALS[err.code] ?? "invalid";
    }
  }
}

const REFUSALS: Record<string, SignRefusal> = {
  not_found: "not_found",
  form_already_signed: "already_signed",
  form_expired: "expired",
  agreement_changed: "agreement_changed",
  invalid_field: "invalid",
};

/** For unit tests: mirrors the database's rules closely enough to test the agent side. */
export class InMemoryPaperworkStore implements PaperworkStore {
  readonly requests: (ConsentRequestRow & { tokenHash?: string; templateId?: string; expiresAt?: number })[] = [];
  readonly templates = new Map<RequestType, TemplateRef & { questions: FormQuestion[]; agreement: string }>();
  readonly proposals: { requestId: string; payload: Record<string, unknown>; summary: string }[] = [];
  readonly signatures: { requestId: string; name: string; answers: Record<string, string> }[] = [];

  publish(type: RequestType, t: { title: string; questions: FormQuestion[]; agreement: string }) {
    this.templates.set(type, { id: randomUUID(), templateVersion: (this.templates.get(type)?.templateVersion ?? 0) + 1, ...t });
  }

  /** Stands in for the owner approving the form text and the send being confirmed. */
  markSent(requestId: string) {
    const r = this.requests.find((x) => x.id === requestId);
    if (r?.status === "requested" && r.tokenHash) {
      r.status = "form_sent";
      r.expiresAt = Date.now() + 14 * 86_400_000;
    }
  }

  private ref(type: RequestType): TemplateRef | null {
    const t = this.templates.get(type);
    return t ? { id: t.id, title: t.title, templateVersion: t.templateVersion } : null;
  }

  async request(input: RequestInput) {
    const open = this.requests.find(
      (r) => r.tenant_contact === input.contact && r.request_type === input.requestType && ["requested", "form_sent", "signed"].includes(r.status),
    );
    if (open) return { request: open, existing: true, template: this.ref(input.requestType) };
    const row = { id: randomUUID(), request_type: input.requestType, tenant_contact: input.contact, language: input.language, summary: input.summary.slice(0, 300), status: "requested" as const };
    this.requests.push(row);
    return { request: row, existing: false, template: this.ref(input.requestType) };
  }

  async needingForm() {
    return this.requests
      .filter((r) => r.status === "requested" && this.templates.has(r.request_type) && !this.proposals.some((p) => p.requestId === r.id))
      .map((r) => ({ request: r, template: this.ref(r.request_type)! }));
  }

  async proposeForm(requestId: string, hash: string, payload: Record<string, unknown>, summary: string): Promise<OutboundActionV1> {
    const r = this.requests.find((x) => x.id === requestId);
    if (!r || r.status !== "requested") throw new AgentDbError("agent_propose_consent_form", "request_not_waiting", 409, null);
    if (this.proposals.some((p) => p.requestId === requestId)) throw new AgentDbError("agent_propose_consent_form", "action_open", 409, null);
    const t = this.templates.get(r.request_type);
    if (!t) throw new AgentDbError("agent_propose_consent_form", "no_published_form", 409, null);
    if (payload.to !== r.tenant_contact) throw new AgentDbError("agent_propose_consent_form", "invalid_field", 422, null);
    r.tokenHash = hash;
    r.templateId = t.id;
    this.proposals.push({ requestId, payload, summary });
    return outboundActionV1.parse({
      id: randomUUID(),
      property_id: randomUUID(),
      kind: "tenant_form",
      subject_kind: "consent_request",
      subject_id: requestId,
      payload,
      payload_sha256: "0".repeat(64),
      summary,
      status: "awaiting_approval",
      execution_key: randomUUID(),
      expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    });
  }

  async form(hash: string): Promise<ConsentFormView | null> {
    const r = this.requests.find((x) => x.tokenHash === hash);
    if (!r || r.status === "requested") return null;
    const t = [...this.templates.values()].find((x) => x.id === r.templateId)!;
    return {
      requestId: r.id,
      requestType: r.request_type,
      status: r.status,
      expired: r.status === "form_sent" && (r.expiresAt ?? 0) <= Date.now(),
      language: r.language,
      propertyLabel: "Fixture home",
      title: t.title,
      templateVersion: t.templateVersion,
      questions: t.questions,
      agreement: t.agreement,
      agreementSha256: createHash("sha256").update(t.agreement).digest("hex"),
      formSentAt: new Date().toISOString(),
      decidedAt: null,
      signatures: this.signatures
        .filter((s) => s.requestId === r.id)
        .map((s) => ({ signerKind: "tenant" as const, signerName: s.name, answers: s.answers, signedAt: new Date().toISOString(), agreementSha256: "0".repeat(64) })),
    };
  }

  async sign(hash: string, input: SignInput): Promise<SignRefusal | null> {
    const v = await this.form(hash);
    if (!v) return "not_found";
    if (v.status !== "form_sent") return "already_signed";
    if (v.expired) return "expired";
    if (input.agreementSha256 !== v.agreementSha256) return "agreement_changed";
    if (input.name.trim().length < 2) return "invalid";
    for (const q of v.questions) if (q.required && !input.answers[q.key]?.trim()) return "invalid";
    const r = this.requests.find((x) => x.id === v.requestId)!;
    r.status = "signed";
    const answers = Object.fromEntries(v.questions.filter((q) => input.answers[q.key]?.trim()).map((q) => [q.key, input.answers[q.key]!.trim()]));
    this.signatures.push({ requestId: r.id, name: input.name.trim(), answers });
    return null;
  }
}
