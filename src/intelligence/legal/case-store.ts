import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { LegalCategory } from "./categories.js";

/**
 * Legal and accommodation case records.
 *
 * A case is an append-only list of events; nothing is edited or deleted. The
 * record is kept for the whole tenancy (and after), because it is the proof of
 * what the tenant said, what we replied, and when the owner was told. It is
 * also the "protected activity" record the Compliance agent's retaliation
 * guard reads (get_retaliation_status): any later rent reminder, notice or
 * rent change for this tenant is checked against it.
 */

export type LegalCaseEvent =
  | { type: "opened"; at: string; caseId: string; propertyId: string; tenantContact: string; categories: LegalCategory[]; sensitive: boolean }
  | { type: "tenant_message"; at: string; caseId: string; text: string; categories: LegalCategory[] }
  | { type: "reply_sent"; at: string; caseId: string; text: string }
  | { type: "related_repair"; at: string; caseId: string; text: string }
  | { type: "owner_alert"; at: string; caseId: string; kind: string; recipient: "owner" | "backup"; sent: boolean; reason?: string }
  | { type: "owner_acknowledged"; at: string; caseId: string; by: string; note?: string }
  | { type: "closed"; at: string; caseId: string; by: string; note?: string };

export interface LegalCase {
  id: string;
  propertyId: string;
  tenantContact: string;
  openedAt: string;
  categories: LegalCategory[];
  /** Health or disability details: shown only on this case. */
  sensitive: boolean;
  /** Always true: every legal or accommodation contact counts as protected activity. */
  protectedActivity: true;
  status: "open" | "acknowledged" | "closed";
  /** First successful alert to the owner, if any. */
  ownerAlertedAt?: string;
  ownerAcknowledgedAt?: string;
  events: LegalCaseEvent[];
}

export interface LegalCaseStore {
  append(event: LegalCaseEvent): Promise<void>;
  get(caseId: string): Promise<LegalCase | undefined>;
  /** Cases not closed, oldest first. */
  listOpen(): Promise<LegalCase[]>;
  /** Every case for a tenant contact, oldest first (for the retaliation guard). */
  forTenant(tenantContact: string): Promise<LegalCase[]>;
}

export function fold(events: LegalCaseEvent[]): Map<string, LegalCase> {
  const cases = new Map<string, LegalCase>();
  for (const e of events) {
    if (e.type === "opened") {
      cases.set(e.caseId, {
        id: e.caseId,
        propertyId: e.propertyId,
        tenantContact: e.tenantContact,
        openedAt: e.at,
        categories: [...e.categories],
        sensitive: e.sensitive,
        protectedActivity: true,
        status: "open",
        events: [e],
      });
      continue;
    }
    const c = cases.get(e.caseId);
    if (!c) continue;
    c.events.push(e);
    if (e.type === "tenant_message") {
      for (const cat of e.categories) if (!c.categories.includes(cat)) c.categories.push(cat);
      if (e.categories.includes("accommodation")) c.sensitive = true;
    }
    if (e.type === "owner_alert" && e.sent && e.recipient === "owner" && !c.ownerAlertedAt) c.ownerAlertedAt = e.at;
    if (e.type === "owner_acknowledged" && c.status === "open") {
      c.status = "acknowledged";
      c.ownerAcknowledgedAt = e.at;
    }
    if (e.type === "closed") c.status = "closed";
  }
  return cases;
}

export class InMemoryLegalCaseStore implements LegalCaseStore {
  protected events: LegalCaseEvent[] = [];

  async append(event: LegalCaseEvent): Promise<void> {
    this.events.push(event);
  }
  async get(caseId: string): Promise<LegalCase | undefined> {
    return fold(this.all()).get(caseId);
  }
  async listOpen(): Promise<LegalCase[]> {
    return [...fold(this.all()).values()].filter((c) => c.status !== "closed");
  }
  async forTenant(tenantContact: string): Promise<LegalCase[]> {
    return [...fold(this.all()).values()].filter((c) => c.tenantContact === tenantContact);
  }
  /** Every event, in order. */
  all(): LegalCaseEvent[] {
    return this.events;
  }
}

/**
 * One JSON event per line, appended and never rewritten. Stands in for the
 * database table until the shared case store exists. Keep the file in the
 * gitignored local-data/ folder: it holds tenants' own words.
 */
export class FileLegalCaseStore extends InMemoryLegalCaseStore {
  constructor(private readonly path: string) {
    super();
    mkdirSync(dirname(path), { recursive: true });
  }
  override async append(event: LegalCaseEvent): Promise<void> {
    appendFileSync(this.path, `${JSON.stringify(event)}\n`, { encoding: "utf8", mode: 0o600 });
  }
  /** Re-reads the file every time, so another process (the cases CLI) can add events. */
  override all(): LegalCaseEvent[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as LegalCaseEvent);
  }
}
