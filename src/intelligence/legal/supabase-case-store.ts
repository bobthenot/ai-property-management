import { call, type AgentClient } from "../../integrations/supabase/agent-db.js";
import { fold, type LegalCase, type LegalCaseEvent, type LegalCaseStore } from "./case-store.js";

/**
 * Legal case record on Supabase (legal_cases + append-only
 * legal_case_events). Events are appended exactly as the legal agent writes
 * them; reads fold them with the same fold() as the in-memory store, so
 * both stores answer identically.
 */
export class SupabaseLegalCaseStore implements LegalCaseStore {
  constructor(
    private readonly db: AgentClient,
    readonly propertyId: string,
  ) {}

  async append(event: LegalCaseEvent): Promise<void> {
    await call(this.db, "agent_append_legal_event", { p_property_id: this.propertyId, p_event: event as never });
  }

  async get(caseId: string): Promise<LegalCase | undefined> {
    return fold(await this.events({ p_case_id: caseId })).get(caseId);
  }

  async listOpen(): Promise<LegalCase[]> {
    return [...fold(await this.events({ p_open_only: true })).values()].filter((c) => c.status !== "closed");
  }

  async forTenant(tenantContact: string): Promise<LegalCase[]> {
    return [...fold(await this.events({ p_contact: tenantContact })).values()];
  }

  /** Every event of this property's cases, in order (for the cases CLI). */
  async all(): Promise<LegalCaseEvent[]> {
    return this.events({});
  }

  private async events(filter: { p_case_id?: string; p_contact?: string; p_open_only?: boolean }): Promise<LegalCaseEvent[]> {
    return (await call(this.db, "agent_legal_events", { p_property_id: this.propertyId, ...filter })) as unknown as LegalCaseEvent[];
  }
}
