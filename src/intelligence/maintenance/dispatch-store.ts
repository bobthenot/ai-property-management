import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  maintenanceDispatchV1,
  type DispatchEvent,
  type DispatchStatus,
  type MaintenanceDispatchV1,
} from "../../integrations/contracts/maintenance-dispatch.js";
import { call, type AgentClient } from "../../integrations/supabase/agent-db.js";

/**
 * Where dispatch attempts live: maintenance_dispatches and
 * maintenance_dispatch_events in Supabase, through the agent_* commands.
 * The in-memory store is for unit tests only (Liam's rule: real data lives in
 * Supabase).
 */

export interface OpenDispatchInput {
  attemptNo: number;
  contactId: string | null;
  contactName: string;
  method: "sms" | "email";
  address: string;
  /** Phase 2: an attempt opens awaiting the owner; "sent" comes only from an approved action. */
  status: "awaiting_owner" | "failed";
  replyCode: string;
  tokenHash: string;
  deadlineAt: string | null;
  /** Never names or contact details: it goes on the event log. */
  detail?: Record<string, unknown>;
}

export interface DispatchChange {
  /** Leave out to record an event without moving the status. */
  status?: DispatchStatus;
  event: DispatchEvent;
  /** Never names, texts or contact details: it goes on the event log. */
  detail?: Record<string, unknown>;
  /** A new reply deadline. Left out keeps the current one where the status allows it. */
  deadlineAt?: string | null;
  visit?: { start: string; end: string; noticeHours: number };
}

export type DispatchLookup = { replyCode: string } | { tokenHash: string } | { address: string };

export interface DispatchStore {
  open(requestId: string, input: OpenDispatchInput): Promise<MaintenanceDispatchV1>;
  /** Throws on a version conflict (someone else moved it first). */
  update(d: MaintenanceDispatchV1, change: DispatchChange): Promise<MaintenanceDispatchV1>;
  find(lookup: DispatchLookup): Promise<MaintenanceDispatchV1 | null>;
  forRequest(requestId: string): Promise<MaintenanceDispatchV1[]>;
  /** Attempts waiting on an answer or a time: sent and accepted. */
  inPlay(): Promise<MaintenanceDispatchV1[]>;
  /**
   * The latest attempt for a request when the owner declined it or let the
   * approval expire, and nobody has followed up yet (never sent; the
   * follow-up records its time in deadlineAt).
   */
  lapsed(): Promise<MaintenanceDispatchV1[]>;
  /**
   * Audit H2: sends the runtime stopped in the middle of ("executing" too
   * long) become "unknown", and attempts left waiting with no approval
   * request are closed as failed. Returns both, once, so the owner is told.
   */
  sweepStuck(): Promise<StuckDispatches>;
}

export interface StuckDispatches {
  /** Actions now "unknown": the owner must say whether the contact got it. */
  unknownActions: { actionId: string; dispatch: MaintenanceDispatchV1 | null }[];
  /** Attempts closed as failed because no approval was ever requested. */
  orphaned: MaintenanceDispatchV1[];
}

const stuckDispatches = z.object({
  unknownActions: z.array(z.object({ actionId: z.string(), dispatch: maintenanceDispatchV1.nullable().optional() })),
  orphanedDispatches: z.array(maintenanceDispatchV1),
});

/** Shared filter for lapsed(): owner declined or approval expired, never sent, not yet followed up, latest attempt. */
export function lapsedAttempts(all: MaintenanceDispatchV1[]): MaintenanceDispatchV1[] {
  const latest = new Map<string, number>();
  for (const d of all) latest.set(d.requestId, Math.max(latest.get(d.requestId) ?? 0, d.attemptNo));
  return all.filter((d) => (d.status === "owner_declined" || d.status === "cancelled") && !d.sentAt && !d.deadlineAt && latest.get(d.requestId) === d.attemptNo);
}

export class SupabaseDispatchStore implements DispatchStore {
  constructor(
    private readonly db: AgentClient,
    private readonly propertyId: string,
  ) {}

  async open(requestId: string, input: OpenDispatchInput): Promise<MaintenanceDispatchV1> {
    const row = await call(this.db, "agent_open_dispatch", {
      p_property_id: this.propertyId,
      p_request_id: requestId,
      p_dispatch: JSON.parse(JSON.stringify(input)),
    });
    return maintenanceDispatchV1.parse(row);
  }

  async update(d: MaintenanceDispatchV1, change: DispatchChange): Promise<MaintenanceDispatchV1> {
    // The command clears the deadline on accepted and final statuses unless one
    // is passed, so an event-only update passes the current one to keep it.
    const deadline = change.deadlineAt === undefined ? d.deadlineAt : change.deadlineAt;
    const row = await call(this.db, "agent_update_dispatch", {
      p_dispatch_id: d.dispatchId,
      p_expected_version: d.version,
      p_status: change.status ?? d.status,
      p_event: change.event,
      p_detail: JSON.parse(JSON.stringify(change.detail ?? {})),
      ...(deadline ? { p_deadline_at: deadline } : {}),
      ...(change.visit ? { p_visit: change.visit } : {}),
    });
    return maintenanceDispatchV1.parse(row);
  }

  async find(lookup: DispatchLookup): Promise<MaintenanceDispatchV1 | null> {
    const row = await call(this.db, "agent_find_dispatch", { p_property_id: this.propertyId, p_lookup: lookup });
    return row ? maintenanceDispatchV1.parse(row) : null;
  }

  async forRequest(requestId: string): Promise<MaintenanceDispatchV1[]> {
    const rows = await call(this.db, "agent_maintenance_dispatches", { p_property_id: this.propertyId, p_request_id: requestId });
    return z.array(maintenanceDispatchV1).parse(rows);
  }

  async inPlay(): Promise<MaintenanceDispatchV1[]> {
    const rows = await call(this.db, "agent_maintenance_dispatches", { p_property_id: this.propertyId });
    return z.array(maintenanceDispatchV1).parse(rows).filter((d) => d.status === "sent" || d.status === "accepted");
  }

  async lapsed(): Promise<MaintenanceDispatchV1[]> {
    const rows = await call(this.db, "agent_maintenance_dispatches", { p_property_id: this.propertyId });
    return lapsedAttempts(z.array(maintenanceDispatchV1).parse(rows));
  }

  async sweepStuck(): Promise<StuckDispatches> {
    const r = stuckDispatches.parse(await call(this.db, "agent_sweep_stuck_dispatches", { p_property_id: this.propertyId }));
    return { unknownActions: r.unknownActions.map((u) => ({ actionId: u.actionId, dispatch: u.dispatch ?? null })), orphaned: r.orphanedDispatches };
  }
}

const MOVES: Record<string, DispatchStatus[]> = {
  awaiting_owner: ["sent", "owner_declined", "cancelled", "failed"],
  sent: ["accepted", "declined", "timed_out", "failed", "cancelled"],
  accepted: ["scheduled", "cancelled"],
  scheduled: ["cancelled"],
};
const CLEARS_DEADLINE: DispatchStatus[] = ["accepted", "scheduled", "declined", "timed_out", "cancelled", "owner_declined"];

/** For unit tests: mirrors the command's rules (transitions, versions, one open attempt). */
export class InMemoryDispatchStore implements DispatchStore {
  readonly rows: (MaintenanceDispatchV1 & { tokenHash: string })[] = [];
  readonly events: { dispatchId: string; kind: DispatchEvent; detail: Record<string, unknown> }[] = [];
  private readonly requests = new Map<string, MaintenanceDispatchV1["request"]>();

  constructor(
    private readonly propertyId: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The logged request as the database would join it in. */
  addRequest(requestId: string, request: MaintenanceDispatchV1["request"]): void {
    this.requests.set(requestId, request);
  }

  async open(requestId: string, input: OpenDispatchInput): Promise<MaintenanceDispatchV1> {
    const request = this.requests.get(requestId);
    if (!request) throw new Error("request_not_logged");
    if (this.rows.some((r) => r.requestId === requestId && (r.status === "sent" || r.status === "awaiting_owner"))) throw new Error("dispatch_open");
    const t = this.now().toISOString();
    const row = {
      dispatchId: randomUUID(),
      propertyId: this.propertyId,
      requestId,
      attemptNo: input.attemptNo,
      contactId: input.contactId,
      contactName: input.contactName,
      method: input.method,
      address: input.address,
      status: input.status,
      replyCode: input.replyCode,
      tokenHash: input.tokenHash,
      deadlineAt: input.deadlineAt,
      sentAt: null,
      respondedAt: null,
      visitStart: null,
      visitEnd: null,
      noticeHours: null,
      createdAt: t,
      version: 1,
      request,
    };
    this.rows.push(row);
    this.events.push({ dispatchId: row.dispatchId, kind: "created", detail: {} });
    this.events.push({ dispatchId: row.dispatchId, kind: input.status === "failed" ? "send_failed" : "approval_requested", detail: input.detail ?? {} });
    return this.view(row);
  }

  async update(d: MaintenanceDispatchV1, change: DispatchChange): Promise<MaintenanceDispatchV1> {
    const row = this.rows.find((r) => r.dispatchId === d.dispatchId);
    if (!row) throw new Error("not_found");
    if (row.version !== d.version) throw new Error("version_conflict");
    const status = change.status ?? row.status;
    if (status !== row.status && !(MOVES[row.status] ?? []).includes(status)) throw new Error(`invalid_transition ${row.status}->${status}`);
    if (change.visit && status !== "scheduled") throw new Error("invalid_field visit");
    const t = this.now().toISOString();
    const deadline = change.deadlineAt === undefined ? row.deadlineAt : change.deadlineAt;
    Object.assign(row, {
      status,
      respondedAt: ["accepted", "declined", "owner_declined"].includes(status) && !row.respondedAt ? t : row.respondedAt,
      deadlineAt: CLEARS_DEADLINE.includes(status) && !change.deadlineAt ? null : deadline,
      ...(change.visit ? { visitStart: change.visit.start, visitEnd: change.visit.end, noticeHours: change.visit.noticeHours } : {}),
      version: row.version + 1,
    });
    this.events.push({ dispatchId: row.dispatchId, kind: change.event, detail: change.detail ?? {} });
    return this.view(row);
  }

  async find(lookup: DispatchLookup): Promise<MaintenanceDispatchV1 | null> {
    let hit: (typeof this.rows)[number] | undefined;
    if ("tokenHash" in lookup) hit = this.rows.find((r) => r.tokenHash === lookup.tokenHash);
    else if ("replyCode" in lookup) hit = this.rows.find((r) => r.replyCode === lookup.replyCode.toUpperCase() && r.status === "sent");
    else {
      const recent = this.now().getTime() - 14 * 86400_000;
      hit = [...this.rows]
        .reverse()
        .filter((r) => r.address === lookup.address)
        .sort((a, b) => Number(b.status === "sent") - Number(a.status === "sent"))
        .find(
          (r) =>
            r.status === "sent" ||
            (r.status === "accepted" && Date.parse(r.respondedAt ?? "") > recent) ||
            (r.status === "scheduled" && Date.parse(r.visitEnd ?? "") > recent),
        );
    }
    return hit ? this.view(hit) : null;
  }

  async forRequest(requestId: string): Promise<MaintenanceDispatchV1[]> {
    return this.rows.filter((r) => r.requestId === requestId).map((r) => this.view(r));
  }

  async lapsed(): Promise<MaintenanceDispatchV1[]> {
    return lapsedAttempts(this.rows.map((r) => this.view(r)));
  }

  /** What the next sweep reports; tests set it to stand in for the database sweeper. */
  nextSweep: StuckDispatches = { unknownActions: [], orphaned: [] };

  async sweepStuck(): Promise<StuckDispatches> {
    const r = this.nextSweep;
    this.nextSweep = { unknownActions: [], orphaned: [] };
    return r;
  }

  async inPlay(): Promise<MaintenanceDispatchV1[]> {
    return this.rows.filter((r) => r.status === "sent" || r.status === "accepted").map((r) => this.view(r));
  }

  private view(r: (typeof this.rows)[number]): MaintenanceDispatchV1 {
    const { tokenHash: _t, ...rest } = r;
    return structuredClone(rest);
  }
}
