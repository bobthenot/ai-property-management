import { call, type AgentClient } from "../../integrations/supabase/agent-db.js";
import type { Incident, SafetyAlert, SafetyIncidentStore } from "./desk.js";
import type { SafetyKind } from "./screen.js";

interface IncidentRow {
  id: string;
  tenant: string;
  kinds: SafetyKind[];
  signals: string[];
  status: Incident["status"];
  openedAt: string;
  lastTenantTextAt: string;
  acknowledgedAt: string | null;
  closedAt: string | null;
  ownerRealerted: boolean;
  backupAlerted: boolean;
  rounds: number;
  lastRoundAt: string | null;
  dispatched: boolean;
  version: number;
  texts: string[];
  log: { at: string; alert: SafetyAlert; sent: boolean; reason?: string }[];
}

/**
 * Safety incidents on Supabase (safety_incidents + append-only
 * safety_incident_events). Each save sends the whole incident with the
 * version it was loaded at; the database appends only the texts and alert
 * attempts it hasn't stored yet, and refuses a stale save (409).
 */
export class SupabaseSafetyIncidentStore implements SafetyIncidentStore {
  private readonly versions = new WeakMap<Incident, number>();

  constructor(
    private readonly db: AgentClient,
    readonly propertyId: string,
  ) {}

  async current(tenant: string): Promise<Incident | undefined> {
    return (await this.load({ p_contact: tenant, p_not_closed: true })).at(-1);
  }

  async get(incidentId: string): Promise<Incident | undefined> {
    return (await this.load({ p_incident_id: incidentId, p_not_closed: false }))[0];
  }

  async listOpen(): Promise<Incident[]> {
    return (await this.load({ p_not_closed: true })).filter((i) => i.status === "open");
  }

  async save(incident: Incident): Promise<void> {
    const expected = this.versions.get(incident);
    const version = (await call(this.db, "agent_save_safety_incident", {
      p_property_id: this.propertyId,
      p_incident: {
        ...incident,
        openedAt: incident.openedAt.toISOString(),
        lastTenantTextAt: incident.lastTenantTextAt.toISOString(),
        acknowledgedAt: incident.acknowledgedAt?.toISOString() ?? null,
        closedAt: incident.closedAt?.toISOString() ?? null,
        lastRoundAt: incident.lastRoundAt?.toISOString() ?? null,
        log: incident.log.map((l) => ({ ...l, at: l.at.toISOString() })),
      } as never,
      ...(expected === undefined ? {} : { p_expected_version: expected }),
    })) as number;
    this.versions.set(incident, version);
  }

  private async load(filter: { p_contact?: string; p_incident_id?: string; p_not_closed: boolean }): Promise<Incident[]> {
    const rows = (await call(this.db, "agent_safety_incidents", { p_property_id: this.propertyId, ...filter })) as unknown as IncidentRow[];
    return rows.map((r) => {
      const inc: Incident = {
        id: r.id,
        tenant: r.tenant,
        kinds: r.kinds,
        signals: r.signals,
        openedAt: new Date(r.openedAt),
        lastTenantTextAt: new Date(r.lastTenantTextAt),
        texts: r.texts,
        status: r.status,
        ...(r.acknowledgedAt ? { acknowledgedAt: new Date(r.acknowledgedAt) } : {}),
        ...(r.closedAt ? { closedAt: new Date(r.closedAt) } : {}),
        ownerRealerted: r.ownerRealerted,
        backupAlerted: r.backupAlerted,
        rounds: r.rounds,
        ...(r.lastRoundAt ? { lastRoundAt: new Date(r.lastRoundAt) } : {}),
        dispatched: r.dispatched,
        log: r.log.map((l) => ({ ...l, at: new Date(l.at) })),
      };
      this.versions.set(inc, r.version);
      return inc;
    });
  }
}
