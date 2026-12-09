import { z } from "zod";

import { call, type AgentClient } from "../../integrations/supabase/agent-db.js";

/**
 * Owner texting records (supabase/migrations/20261210010000_owner_texting.sql).
 * Every read and write is an agent command: the runtime never touches the
 * tables, and every decision runs in the database as the member who texted.
 */

export const OWNER_ITEM_KINDS = [
  "general",
  "lease_question",
  "notice_reply",
  "complaint",
  "move_out_notice",
  "renewal_request",
  "notice_approval",
  "screening_decision",
  "consent_request",
  "approval",
  "tenant_reply",
] as const;
export type OwnerItemKind = (typeof OWNER_ITEM_KINDS)[number];
export type OwnerUrgency = "routine" | "today" | "emergency";

/** Items the owner answers YES or NO to. The rest are answered with REPLY or DONE. */
export const YES_NO_KINDS: readonly OwnerItemKind[] = ["approval", "renewal_request", "notice_approval", "screening_decision", "consent_request"];

const nullableString = z.string().nullable().optional().transform((v) => v ?? null);

export const ownerItem = z.object({
  id: z.string(),
  kind: z.enum(OWNER_ITEM_KINDS),
  summary: z.string(),
  urgency: z.enum(["routine", "today", "emergency"]),
  status: z.enum(["open", "notified", "answered", "closed", "withdrawn"]),
  conversationId: nullableString,
  contactAddress: nullableString,
  subjectKind: nullableString,
  subjectId: nullableString,
  tenantPromise: nullableString,
  ownerAlertedAt: nullableString,
  firstAlertedAt: nullableString,
  backupAlertedAt: nullableString,
  alertCount: z.number().int().default(0),
  createdAt: z.string(),
  answer: z.unknown().optional(),
  actionKind: nullableString,
  actionText: nullableString,
  actionTo: nullableString,
  /** A reply the agent drafted from the owner's instruction is waiting for their YES. */
  draftPending: z.boolean().optional(),
});
export type OwnerItem = z.infer<typeof ownerItem>;

export interface OwnerSender {
  ownerPhoneId: string;
  userId: string;
  role: "owner" | "admin" | "editor" | "viewer";
  status: "active" | "paused";
  name: string | null;
  locked: boolean;
}

export interface Approver {
  ownerPhoneId: string;
  phone: string;
  role: string;
  /** Paused phones get emergencies only. */
  status: "active" | "paused";
}

/** What a tenant-facing agent hands to the owner (plan 08). */
export interface HandoffInput {
  kind: OwnerItemKind;
  /** One or two sentences, ready to text the owner. */
  summary: string;
  urgency?: OwnerUrgency;
  /** What the tenant was told, e.g. "I'll check with the owner and get back to you." */
  tenantPromise?: string;
  conversationId?: string;
  contactAddress?: string;
  subjectKind?: string;
  subjectId?: string;
  tenancyId?: string;
  dueAt?: string;
  createdBy?: string;
}

export type DecideStatus =
  | { status: "ok"; decision: string; item: OwnerItem; actionId?: string | null; actionStatus?: string | null }
  | { status: "bad_code"; attemptsLeft: number }
  | { status: "locked"; until: string }
  | { status: "already_closed"; item: OwnerItem }
  | { status: "needs_reply"; item: OwnerItem }
  | { status: "no_tenant"; item: OwnerItem }
  | { status: "forbidden"; requiredRole: string }
  | { status: "not_enrolled" }
  | { status: "not_member" };

export type CodeItemStatus =
  | { status: "ok"; item: OwnerItem; role: string | null }
  | { status: "bad_code"; attemptsLeft: number }
  | { status: "locked"; until: string }
  | { status: "already_closed"; item: OwnerItem }
  | { status: "not_enrolled" };

export interface DigestRecipient {
  ownerPhoneId: string;
  phone: string;
  lastDigestAt: string | null;
  verifiedAt: string | null;
}

/** What happened at the property since a time (agent_owner_digest). */
export interface DigestCounts {
  since: string;
  until: string;
  currency: string;
  timezone: string;
  repairsLogged: number;
  visitsBooked: number;
  visitsComingUp: { contact: string; start: string; end: string; summary: string }[];
  handedToOwner: number;
  answeredByOwner: number;
  waitingOnOwner: number;
  paymentsIn: number;
  paymentsTotal: number;
  expensesTotal: number;
  complaintsNew: number;
  moveOutsNew: number;
  renewalsNew: number;
  safetyIncidents: number;
  leasesEndingSoon: { tenancy: string; endOn: string }[];
}

export interface OwnerStore {
  sender(phone: string): Promise<OwnerSender | null>;
  confirmPhone(phone: string, code: string): Promise<{ status: "active" | "bad_code" | "no_enrolment" | "not_member"; attemptsLeft?: number }>;
  setPhoneStatus(ownerPhoneId: string, status: "active" | "paused"): Promise<void>;
  approvers(): Promise<Approver[]>;
  open(input: HandoffInput): Promise<{ created: boolean; item: OwnerItem }>;
  /** Opens items for outbound actions waiting for approval; closes ones decided elsewhere. */
  syncApprovals(): Promise<number>;
  openItems(): Promise<OwnerItem[]>;
  issueCode(itemId: string, ownerPhoneId: string): Promise<{ code: string; expiresAt: string }>;
  recordAlert(itemId: string, recipient: "owner" | "backup", sent: boolean, error?: string): Promise<void>;
  decide(ownerPhoneId: string, code: string, decision: "approve" | "reject" | "reply" | "done", text?: string): Promise<DecideStatus>;
  item(itemId: string): Promise<OwnerItem>;
  close(itemId: string, status: "closed" | "withdrawn"): Promise<void>;
  /** The item a code belongs to; a wrong code counts as a failure. */
  codeItem(ownerPhoneId: string, code: string): Promise<CodeItemStatus>;
  /** Closes hand-offs whose drafted reply the owner approved. */
  closeDrafted(): Promise<number>;
  /** The property's facts, read-only, for answering the owner's questions. */
  snapshot(): Promise<Record<string, unknown>>;
  digest(since: Date): Promise<DigestCounts>;
  digestRecipients(): Promise<DigestRecipient[]>;
  markDigest(ownerPhoneId: string): Promise<void>;
}

export class SupabaseOwnerStore implements OwnerStore {
  constructor(
    private readonly db: AgentClient,
    private readonly propertyId: string,
  ) {}

  async sender(phone: string): Promise<OwnerSender | null> {
    return ((await call(this.db, "agent_owner_sender", { p_property_id: this.propertyId, p_phone: phone })) as unknown as OwnerSender | null) ?? null;
  }

  async confirmPhone(phone: string, code: string) {
    return (await call(this.db, "agent_confirm_owner_phone", { p_property_id: this.propertyId, p_phone: phone, p_code: code })) as unknown as {
      status: "active" | "bad_code" | "no_enrolment" | "not_member";
      attemptsLeft?: number;
    };
  }

  async setPhoneStatus(ownerPhoneId: string, status: "active" | "paused"): Promise<void> {
    await call(this.db, "agent_set_owner_phone_status", { p_property_id: this.propertyId, p_owner_phone_id: ownerPhoneId, p_status: status });
  }

  async approvers(): Promise<Approver[]> {
    return (await call(this.db, "agent_owner_approvers", { p_property_id: this.propertyId })) as unknown as Approver[];
  }

  async open(input: HandoffInput): Promise<{ created: boolean; item: OwnerItem }> {
    const r = (await call(this.db, "agent_open_owner_item", { p_property_id: this.propertyId, p_item: JSON.parse(JSON.stringify(input)) })) as unknown as {
      created: boolean;
      item: unknown;
    };
    return { created: r.created, item: ownerItem.parse(r.item) };
  }

  async syncApprovals(): Promise<number> {
    return Number(await call(this.db, "agent_sync_owner_approvals", { p_property_id: this.propertyId }));
  }

  async openItems(): Promise<OwnerItem[]> {
    return z.array(ownerItem).parse(await call(this.db, "agent_owner_open_items", { p_property_id: this.propertyId }));
  }

  async issueCode(itemId: string, ownerPhoneId: string) {
    return (await call(this.db, "agent_issue_owner_code", { p_property_id: this.propertyId, p_item_id: itemId, p_owner_phone_id: ownerPhoneId })) as unknown as {
      code: string;
      expiresAt: string;
    };
  }

  async recordAlert(itemId: string, recipient: "owner" | "backup", sent: boolean, error?: string): Promise<void> {
    await call(this.db, "agent_record_owner_alert", {
      p_property_id: this.propertyId,
      p_item_id: itemId,
      p_recipient: recipient,
      p_sent: sent,
      ...(error ? { p_error: error.slice(0, 200) } : {}),
    });
  }

  async decide(ownerPhoneId: string, code: string, decision: "approve" | "reject" | "reply" | "done", text?: string): Promise<DecideStatus> {
    const r = (await call(this.db, "agent_owner_decide", {
      p_property_id: this.propertyId,
      p_owner_phone_id: ownerPhoneId,
      p_code: code,
      p_decision: decision,
      ...(text !== undefined ? { p_text: text } : {}),
    })) as unknown as Record<string, unknown>;
    if (r.item) r.item = ownerItem.parse(r.item);
    return r as unknown as DecideStatus;
  }

  async item(itemId: string): Promise<OwnerItem> {
    return ownerItem.parse(await call(this.db, "agent_owner_item_answer", { p_property_id: this.propertyId, p_item_id: itemId }));
  }

  async close(itemId: string, status: "closed" | "withdrawn"): Promise<void> {
    await call(this.db, "agent_close_owner_item", { p_property_id: this.propertyId, p_item_id: itemId, p_status: status });
  }

  async codeItem(ownerPhoneId: string, code: string): Promise<CodeItemStatus> {
    const r = (await call(this.db, "agent_owner_code_item", { p_property_id: this.propertyId, p_owner_phone_id: ownerPhoneId, p_code: code })) as unknown as Record<string, unknown>;
    if (r.item) r.item = ownerItem.parse(r.item);
    return r as unknown as CodeItemStatus;
  }

  async closeDrafted(): Promise<number> {
    return Number(await call(this.db, "agent_owner_close_drafted", { p_property_id: this.propertyId }));
  }

  async snapshot(): Promise<Record<string, unknown>> {
    return (await call(this.db, "agent_owner_snapshot", { p_property_id: this.propertyId })) as unknown as Record<string, unknown>;
  }

  async digest(since: Date): Promise<DigestCounts> {
    return (await call(this.db, "agent_owner_digest", { p_property_id: this.propertyId, p_since: since.toISOString() })) as unknown as DigestCounts;
  }

  async digestRecipients(): Promise<DigestRecipient[]> {
    return (await call(this.db, "agent_owner_digest_recipients", { p_property_id: this.propertyId })) as unknown as DigestRecipient[];
  }

  async markDigest(ownerPhoneId: string): Promise<void> {
    await call(this.db, "agent_mark_owner_digest", { p_property_id: this.propertyId, p_owner_phone_id: ownerPhoneId });
  }
}
