import { createHash, randomUUID } from "node:crypto";

import { z } from "zod";

import { AgentDbError, call, type AgentClient } from "../integrations/supabase/agent-db.js";

/**
 * The agent runtime's side of the ONE outbound-action lifecycle
 * (outbound_actions, migration 20261205020000):
 *
 *   propose -> (owner approves in the app) -> begin -> send -> finish
 *
 * One exception, granted by the owner: a standing dispatch mandate
 * (dispatch_mandates, migration 20261208010000) lets the runtime approve
 * urgent or emergency repair jobs itself. The database checks the mandate
 * and the request's stored urgency, and records the owner who granted it.
 *
 * The database refuses to begin anything that is not approved, unexpired and
 * byte-identical to what was approved (payload SHA-256), and an action begins
 * at most once. If the provider's answer is lost, the action is finished as
 * "unknown" and is never re-sent automatically.
 */

export const OUTBOUND_KINDS = ["contractor_dispatch", "contractor_message", "tenant_message", "tenant_form", "tenant_notice"] as const;
export type OutboundKind = (typeof OUTBOUND_KINDS)[number];

export const outboundActionV1 = z.object({
  id: z.uuid(),
  property_id: z.uuid(),
  kind: z.enum(OUTBOUND_KINDS),
  subject_kind: z.enum(["maintenance_dispatch", "maintenance_case", "conversation", "consent_request", "notice_recipient"]),
  subject_id: z.uuid(),
  payload: z.record(z.string(), z.unknown()),
  payload_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  summary: z.string(),
  status: z.enum(["proposed", "awaiting_approval", "approved", "rejected", "revoked", "expired", "executing", "confirmed", "failed", "unknown"]),
  execution_key: z.uuid(),
  expires_at: z.string(),
});
export type OutboundActionV1 = z.infer<typeof outboundActionV1>;

export interface ProposeInput {
  kind: OutboundKind;
  subjectKind: OutboundActionV1["subject_kind"];
  subjectId: string;
  payload: Record<string, unknown>;
  summary: string;
  expiresAt?: string;
}

export interface OutboundApprovals {
  propose(input: ProposeInput): Promise<OutboundActionV1>;
  /** Approved and unexpired actions for this property, oldest decision first. */
  approved(): Promise<OutboundActionV1[]>;
  begin(action: OutboundActionV1, provider: string): Promise<OutboundActionV1>;
  finish(action: OutboundActionV1, outcome: "confirmed" | "failed" | "unknown", detail?: { providerRef?: string; evidence?: Record<string, unknown>; failureCode?: string }): Promise<OutboundActionV1>;
  /** Records expiry of open actions past their expiry and cancels their attempts. */
  expire(): Promise<number>;
  /**
   * Approves a contractor dispatch under the owner's standing mandate, or
   * returns null when no active mandate covers it. `urgency` is a hint for
   * in-memory stores only: the database uses the request's stored urgency.
   */
  mandateApprove(action: OutboundActionV1, urgency: string): Promise<OutboundActionV1 | null>;
}

export class SupabaseOutboundApprovals implements OutboundApprovals {
  constructor(
    private readonly db: AgentClient,
    private readonly propertyId: string,
  ) {}

  async propose(input: ProposeInput): Promise<OutboundActionV1> {
    return outboundActionV1.parse(
      await call(this.db, "agent_propose_outbound_action", {
        p_property_id: this.propertyId,
        p_kind: input.kind,
        p_subject_kind: input.subjectKind,
        p_subject_id: input.subjectId,
        p_payload: JSON.parse(JSON.stringify(input.payload)),
        p_summary: input.summary.slice(0, 300),
        ...(input.expiresAt ? { p_expires_at: input.expiresAt } : {}),
      }),
    );
  }

  async approved(): Promise<OutboundActionV1[]> {
    return z.array(outboundActionV1).parse(await call(this.db, "agent_approved_outbound_actions", { p_property_id: this.propertyId }));
  }

  async expire(): Promise<number> {
    return Number(await call(this.db, "agent_expire_outbound_actions", { p_property_id: this.propertyId }));
  }

  async begin(action: OutboundActionV1, provider: string): Promise<OutboundActionV1> {
    return outboundActionV1.parse(await call(this.db, "agent_begin_outbound_action", { p_action_id: action.id, p_payload_sha256: action.payload_sha256, p_provider: provider }));
  }

  async mandateApprove(action: OutboundActionV1): Promise<OutboundActionV1 | null> {
    try {
      return outboundActionV1.parse(await call(this.db, "agent_mandate_approve_outbound_action", { p_action_id: action.id }));
    } catch (err) {
      if (err instanceof AgentDbError && err.code === "no_dispatch_mandate") return null;
      throw err;
    }
  }

  async finish(action: OutboundActionV1, outcome: "confirmed" | "failed" | "unknown", detail: { providerRef?: string; evidence?: Record<string, unknown>; failureCode?: string } = {}): Promise<OutboundActionV1> {
    return outboundActionV1.parse(
      await call(this.db, "agent_finish_outbound_action", {
        p_action_id: action.id,
        p_outcome: outcome,
        ...(detail.providerRef ? { p_provider_ref: detail.providerRef } : {}),
        ...(detail.evidence ? { p_evidence: JSON.parse(JSON.stringify(detail.evidence)) } : {}),
        ...(detail.failureCode ? { p_failure_code: detail.failureCode } : {}),
      }),
    );
  }
}

/** Same hash as the database's private.payload_sha256 for simple JSON (for the in-memory store only). */
const sha = (payload: Record<string, unknown>) => createHash("sha256").update(JSON.stringify(payload)).digest("hex");

/**
 * For unit tests: mirrors the database's rules. approve() stands in for the
 * owner's decision in the app; nothing here approves on its own.
 */
export class InMemoryOutboundApprovals implements OutboundApprovals {
  readonly actions: OutboundActionV1[] = [];
  /** The owner's standing dispatch mandate: urgencies sent without approval (urgent, emergency). */
  mandate: string[] = [];
  constructor(private readonly propertyId: string) {}

  async mandateApprove(action: OutboundActionV1, urgency: string): Promise<OutboundActionV1 | null> {
    const a = this.actions.find((x) => x.id === action.id);
    if (!a || a.kind !== "contractor_dispatch" || a.status !== "awaiting_approval") return null;
    if (urgency === "routine" || !this.mandate.includes(urgency)) return null;
    a.status = "approved";
    return a;
  }

  async propose(input: ProposeInput): Promise<OutboundActionV1> {
    const open = this.actions.find((a) => a.subject_id === input.subjectId && a.kind === input.kind && ["awaiting_approval", "approved", "executing", "unknown"].includes(a.status));
    if (open) return open;
    const a: OutboundActionV1 = {
      id: randomUUID(),
      property_id: this.propertyId,
      kind: input.kind,
      subject_kind: input.subjectKind,
      subject_id: input.subjectId,
      payload: input.payload,
      payload_sha256: sha(input.payload),
      summary: input.summary,
      status: "awaiting_approval",
      execution_key: randomUUID(),
      expires_at: input.expiresAt ?? new Date(Date.now() + 48 * 3600_000).toISOString(),
    };
    this.actions.push(a);
    return a;
  }

  /** The owner's decision (test stand-in for decide_outbound_action). */
  approve(id: string, decision: "approve" | "reject" = "approve"): void {
    const a = this.actions.find((x) => x.id === id);
    if (!a || a.status !== "awaiting_approval") throw new Error("action_not_awaiting_approval");
    a.status = decision === "approve" ? "approved" : "rejected";
  }

  approveAll(): void {
    for (const a of this.actions) if (a.status === "awaiting_approval") a.status = "approved";
  }

  async approved(): Promise<OutboundActionV1[]> {
    return this.actions.filter((a) => a.status === "approved");
  }

  async expire(): Promise<number> {
    let n = 0;
    for (const a of this.actions) {
      if (["awaiting_approval", "approved"].includes(a.status) && Date.parse(a.expires_at) <= Date.now()) {
        a.status = "expired";
        n += 1;
      }
    }
    return n;
  }

  async begin(action: OutboundActionV1, _provider: string): Promise<OutboundActionV1> {
    const a = this.actions.find((x) => x.id === action.id);
    if (!a || a.status !== "approved") throw new Error("action_not_approved");
    if (a.payload_sha256 !== action.payload_sha256) throw new Error("payload_changed");
    a.status = "executing";
    return a;
  }

  async finish(action: OutboundActionV1, outcome: "confirmed" | "failed" | "unknown"): Promise<OutboundActionV1> {
    const a = this.actions.find((x) => x.id === action.id);
    if (!a || (a.status !== "executing" && a.status !== "unknown")) throw new Error("action_not_executing");
    a.status = outcome;
    return a;
  }
}
