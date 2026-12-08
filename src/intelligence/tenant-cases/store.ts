import { call, type AgentClient } from "../../integrations/supabase/agent-db.js";

/**
 * Tenant case records (plans 10, 11, 12): complaints, move-outs, renewal
 * requests. The runtime saves them through agent commands in Supabase
 * (migrations 20261211030000-050000); the in-memory store is for unit tests.
 */

export const COMPLAINT_CATEGORIES = ["noise", "smoke_smell", "neighbour_behaviour", "shared_space", "parking", "pets", "rubbish", "other"] as const;
export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];

export interface ComplaintInput {
  contactAddress: string;
  category: ComplaintCategory;
  summary: string;
  happeningNow: boolean;
  location?: string;
  conversationId?: string;
}

export interface ComplaintRecord {
  id: string;
  category: ComplaintCategory;
  status: "open" | "acknowledged" | "resolved" | "no_action";
  reportCount: number;
  tenancyId?: string | null;
}

export interface MoveOutInput {
  contactAddress: string;
  requestedDate?: string;
  earliestValidDate?: string;
  early?: boolean;
  conversationId?: string;
}

export interface MoveOutRecord {
  id: string;
  status: "intent" | "notice_confirmed" | "completed" | "cancelled";
  requestedDate: string | null;
  tenancyId?: string | null;
}

export interface RenewalInput {
  contactAddress: string;
  termWanted?: string;
  question?: string;
  conversationId?: string;
}

export interface RenewalRecord {
  id: string;
  status: "requested" | "offered" | "accepted" | "declined" | "not_renewing" | "withdrawn";
  termWanted: string | null;
  leaseEndsOn: string | null;
  tenancyId?: string | null;
}

export interface TenantCaseStore {
  openComplaint(input: ComplaintInput): Promise<{ created: boolean; complaint: ComplaintRecord; otherReporters: number }>;
  complaintStatus(id: string, contact: string): Promise<ComplaintRecord>;
  openMoveOut(input: MoveOutInput): Promise<{ created: boolean; moveOut: MoveOutRecord }>;
  cancelMoveOut(id: string, contact: string): Promise<MoveOutRecord>;
  moveOutStatus(id: string, contact: string): Promise<MoveOutRecord>;
  openRenewal(input: RenewalInput): Promise<{ created: boolean; request: RenewalRecord }>;
  renewalStatus(id: string, contact: string): Promise<RenewalRecord>;
  /** The notice the owner texted this number in the last 72 hours (plan 9), if any. */
  recentNotice?(contact: string): Promise<RecentNotice | null>;
}

export interface RecentNotice {
  broadcastId: string;
  kind: string;
  text: string;
  sentAt: string;
}

export class SupabaseTenantCaseStore implements TenantCaseStore {
  constructor(
    private readonly db: AgentClient,
    private readonly propertyId: string,
  ) {}

  async openComplaint(input: ComplaintInput) {
    const r = (await call(this.db, "agent_open_complaint", { p_property_id: this.propertyId, p_complaint: clean(input) })) as unknown as {
      created: boolean;
      complaint: ComplaintRecord;
      otherReporters: number;
    };
    return r;
  }

  async complaintStatus(id: string, contact: string) {
    return (await call(this.db, "agent_complaint_status", { p_property_id: this.propertyId, p_complaint_id: id, p_contact: contact })) as unknown as ComplaintRecord;
  }

  async openMoveOut(input: MoveOutInput) {
    return (await call(this.db, "agent_open_move_out", { p_property_id: this.propertyId, p_move: clean(input) })) as unknown as {
      created: boolean;
      moveOut: MoveOutRecord;
    };
  }

  async cancelMoveOut(id: string, contact: string) {
    return (await call(this.db, "agent_cancel_move_out", { p_property_id: this.propertyId, p_move_out_id: id, p_contact: contact })) as unknown as MoveOutRecord;
  }

  async moveOutStatus(id: string, contact: string) {
    return (await call(this.db, "agent_move_out_status", { p_property_id: this.propertyId, p_move_out_id: id, p_contact: contact })) as unknown as MoveOutRecord;
  }

  async openRenewal(input: RenewalInput) {
    return (await call(this.db, "agent_open_renewal_request", { p_property_id: this.propertyId, p_request: clean(input) })) as unknown as {
      created: boolean;
      request: RenewalRecord;
    };
  }

  async recentNotice(contact: string): Promise<RecentNotice | null> {
    return ((await call(this.db, "agent_recent_notice", { p_property_id: this.propertyId, p_contact: contact })) as unknown as RecentNotice | null) ?? null;
  }

  async renewalStatus(id: string, contact: string) {
    return (await call(this.db, "agent_renewal_status", { p_property_id: this.propertyId, p_request_id: id, p_contact: contact })) as unknown as RenewalRecord;
  }
}

function clean<T extends object>(input: T) {
  return JSON.parse(JSON.stringify(input)) as Record<string, string | number | boolean>;
}

const REPEAT_MS = 14 * 24 * 3600 * 1000;

/** Unit tests only. Mirrors the database's repeat and one-open rules. */
export class InMemoryTenantCaseStore implements TenantCaseStore {
  readonly complaints: (ComplaintRecord & ComplaintInput & { lastAt: number })[] = [];
  readonly moveOuts: (MoveOutRecord & Omit<MoveOutInput, "requestedDate">)[] = [];
  readonly renewals: (RenewalRecord & Omit<RenewalInput, "termWanted"> & { questions: string[] })[] = [];
  readonly notices = new Map<string, RecentNotice>();
  private n = 0;
  constructor(private readonly now: () => number = Date.now) {}

  async recentNotice(contact: string) {
    const n = this.notices.get(contact);
    return n && this.now() - Date.parse(n.sentAt) < 72 * 3600 * 1000 ? n : null;
  }

  async openComplaint(input: ComplaintInput) {
    const open = this.complaints.find(
      (c) => c.contactAddress === input.contactAddress && c.category === input.category && (c.status === "open" || c.status === "acknowledged") && this.now() - c.lastAt < REPEAT_MS,
    );
    const otherReporters = new Set(
      this.complaints.filter((c) => c.category === input.category && c.contactAddress !== input.contactAddress && this.now() - c.lastAt < REPEAT_MS).map((c) => c.contactAddress),
    ).size;
    if (open) {
      open.reportCount += 1;
      open.lastAt = this.now();
      open.summary = input.summary;
      return { created: false, complaint: pick(open), otherReporters };
    }
    const c = { ...input, id: `complaint-${++this.n}`, status: "open" as const, reportCount: 1, lastAt: this.now(), tenancyId: null };
    this.complaints.push(c);
    return { created: true, complaint: pick(c), otherReporters };
  }

  async complaintStatus(id: string, contact: string) {
    const c = this.complaints.find((x) => x.id === id && x.contactAddress === contact);
    if (!c) throw new Error("not_found");
    return pick(c);
  }

  async openMoveOut(input: MoveOutInput) {
    const open = this.moveOuts.find((m) => m.contactAddress === input.contactAddress && m.status === "intent");
    if (open) {
      if (input.requestedDate) open.requestedDate = input.requestedDate;
      if (input.earliestValidDate) open.earliestValidDate = input.earliestValidDate;
      open.early = input.early ?? false;
      return { created: false, moveOut: { id: open.id, status: open.status, requestedDate: open.requestedDate, tenancyId: null } };
    }
    const m = { ...input, id: `move-out-${++this.n}`, status: "intent" as const, requestedDate: input.requestedDate ?? null, tenancyId: null };
    this.moveOuts.push(m);
    return { created: true, moveOut: { id: m.id, status: m.status, requestedDate: m.requestedDate, tenancyId: null } };
  }

  async cancelMoveOut(id: string, contact: string) {
    const m = this.moveOuts.find((x) => x.id === id && x.contactAddress === contact && x.status === "intent");
    if (!m) throw new Error("move_out_not_open");
    (m as MoveOutRecord).status = "cancelled";
    return { id: m.id, status: m.status, requestedDate: m.requestedDate };
  }

  async moveOutStatus(id: string, contact: string) {
    const m = this.moveOuts.find((x) => x.id === id && x.contactAddress === contact);
    if (!m) throw new Error("not_found");
    return { id: m.id, status: m.status, requestedDate: m.requestedDate };
  }

  async openRenewal(input: RenewalInput) {
    const open = this.renewals.find((r) => r.contactAddress === input.contactAddress && (r.status === "requested" || r.status === "offered"));
    if (open) {
      if (input.termWanted) open.termWanted = input.termWanted;
      if (input.question) open.questions.push(input.question);
      return { created: false, request: { id: open.id, status: open.status, termWanted: open.termWanted, leaseEndsOn: null } };
    }
    const r = { ...input, id: `renewal-${++this.n}`, status: "requested" as const, termWanted: input.termWanted ?? null, leaseEndsOn: null, questions: input.question ? [input.question] : [] };
    this.renewals.push(r);
    return { created: true, request: { id: r.id, status: r.status, termWanted: r.termWanted, leaseEndsOn: null } };
  }

  async renewalStatus(id: string, contact: string) {
    const r = this.renewals.find((x) => x.id === id && x.contactAddress === contact);
    if (!r) throw new Error("not_found");
    return { id: r.id, status: r.status, termWanted: r.termWanted, leaseEndsOn: r.leaseEndsOn };
  }
}

function pick(c: ComplaintRecord): ComplaintRecord {
  return { id: c.id, category: c.category, status: c.status, reportCount: c.reportCount };
}
