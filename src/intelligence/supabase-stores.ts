import { call, type AgentClient } from "../integrations/supabase/agent-db.js";
import type { MaintenanceProposalV1 } from "../integrations/contracts/maintenance-proposal.js";
import { leaseRulesV1, type LeaseRulesV1 } from "../integrations/contracts/lease-rules.js";
import { leaseSection, type LeaseSection } from "../integrations/contracts/lease-sections.js";
import { buildSpaceTree } from "../modules/records/tree.js";
import {
  toAsset,
  toAuthorityVersion,
  toProperty,
  toSpace,
  type AssetRow,
  type AuthorityVersionRow,
  type PropertyPartyRow,
  type PropertyRow,
  type SpaceRow,
} from "../modules/records/types.js";
import { SupabaseMaintenanceContacts } from "./maintenance/contacts.js";
import { urgencySourceOf, type MaintenanceIntake } from "./maintenance/intake.js";
import type { PropertyContextV1 } from "./property-context.js";
import type { SafetyContacts, SafetyPolicy } from "./safety/index.js";
import type { ConversationRef, ConversationStore, MaintenanceRecordStore, Session } from "./test-line-responder.js";

/**
 * Supabase-backed stores for the agents. Everything the agents read
 * (property, lease rules, settings, contacts) and write (conversation state,
 * maintenance requests and proposals) goes through the agent commands.
 */

/** Conversation state per outside address on one platform number, saved with an expected version. */
export class SupabaseConversationStore implements ConversationStore {
  constructor(
    private readonly db: AgentClient,
    readonly endpointId: string,
  ) {}

  async load(contact: string): Promise<{ session: Session; ref: ConversationRef }> {
    const row = (await call(this.db, "agent_load_conversation", { p_endpoint_id: this.endpointId, p_address: contact })) as unknown as {
      id: string;
      version: number;
      agent_state: Partial<Session>;
    };
    const state = row.agent_state ?? {};
    return {
      session: { ...state, turns: Array.isArray(state.turns) ? state.turns : [] } as Session,
      ref: { conversationId: row.id, version: row.version },
    };
  }

  async save(_contact: string, session: Session, ref: ConversationRef): Promise<ConversationRef> {
    if (!ref.conversationId || ref.version === undefined) throw new Error("conversation was not loaded from Supabase");
    const version = (await call(this.db, "agent_save_conversation", {
      p_conversation_id: ref.conversationId,
      p_expected_version: ref.version,
      p_agent_state: JSON.parse(JSON.stringify(session)),
      p_last_responder: session.lastResponder ?? (null as unknown as string),
    })) as number;
    return { conversationId: ref.conversationId, version };
  }
}

export class SupabaseMaintenanceRecords implements MaintenanceRecordStore {
  constructor(
    private readonly db: AgentClient,
    readonly propertyId: string,
  ) {}

  async save(contact: string, intake: MaintenanceIntake, conversationId?: string): Promise<void> {
    await call(this.db, "agent_save_maintenance_request", {
      p_property_id: this.propertyId,
      p_contact: contact,
      // Whether code backs the urgency; the standing rule only applies when it does (audit H1).
      p_request: JSON.parse(JSON.stringify({ ...intake, urgencySource: urgencySourceOf(intake) })),
      ...(conversationId ? { p_conversation_id: conversationId } : {}),
    });
  }

  async recordProposal(intake: MaintenanceIntake, proposal: MaintenanceProposalV1): Promise<void> {
    await call(this.db, "agent_record_maintenance_proposal", {
      p_property_id: this.propertyId,
      p_request_id: intake.requestId,
      p_proposal_version: Math.max(1, intake.version),
      p_proposal: JSON.parse(JSON.stringify(proposal)),
    });
  }
}

export interface AgentPropertySetup {
  context: PropertyContextV1;
  dataClassification: string;
  safetyPolicy: Partial<SafetyPolicy>;
  safetyContacts: SafetyContacts;
  /** Active contacts by role (SMS), for the owner notifier. */
  contacts: { channel: string; address: string; role: string; label: string | null }[];
}

/** Property context v1 plus agent settings and alert contacts, read from Supabase. */
export async function loadAgentProperty(db: AgentClient, propertyId: string): Promise<AgentPropertySetup> {
  const raw = (await call(db, "agent_property_context", { p_property_id: propertyId })) as unknown as {
    workspace_id: string;
    data_classification: string;
    property: PropertyRow;
    authority: AuthorityVersionRow | null;
    spaces: SpaceRow[];
    assets: AssetRow[];
    relationships: PropertyPartyRow[];
    safety_policy: Partial<SafetyPolicy>;
    contacts: { channel: string; address: string; role: string; label: string | null }[];
  };
  const spaces = raw.spaces.map(toSpace);
  const assets = raw.assets.map(toAsset);
  const context: PropertyContextV1 = {
    schemaVersion: 1,
    workspaceId: raw.workspace_id,
    property: toProperty(raw.property),
    authority: raw.authority ? toAuthorityVersion(raw.authority) : null,
    spaces: buildSpaceTree(spaces, assets),
    assets,
    relationships: raw.relationships.map((r) => ({
      id: r.id,
      propertyId: r.property_id,
      partyId: r.party_id,
      partyDisplayName: null,
      partyKind: null,
      role: r.role,
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to,
      status: r.status,
      version: r.version,
    })),
    unavailable: { verifiedFacts: "M3", occupancy: "M2", cases: "M5" },
  };
  const sms = raw.contacts.filter((c) => c.channel === "sms");
  const first = (role: string) => sms.find((c) => c.role === role)?.address;
  const owner = first("owner");
  const backup = first("backup");
  // The urgent safety tradie comes from the one contractor directory
  // (maintenance contacts: category safety, urgency emergency), not from a
  // separate channel contact (consolidation, 20261204010000).
  // Resolved when an alert is sent, because who can be texted depends on the hour.
  const resolveUrgentTradie = (await hasUrgentSafetyTradie(db, propertyId)) ? () => urgentSafetyTradie(db, propertyId) : undefined;
  return {
    context,
    dataClassification: raw.data_classification,
    safetyPolicy: raw.safety_policy ?? {},
    safetyContacts: { ...(owner ? { owner } : {}), ...(backup ? { backup } : {}), ...(resolveUrgentTradie ? { resolveUrgentTradie } : {}) },
    contacts: raw.contacts,
  };
}

/** The live lease's newest rules for a property, or undefined. */
export async function loadLeaseRulesFromDb(db: AgentClient, propertyId: string): Promise<(LeaseRulesV1 & { ruleSetId: string }) | undefined> {
  const raw = (await call(db, "agent_lease_rules", { p_property_id: propertyId })) as (Record<string, unknown> & { ruleSetId: string }) | null;
  if (!raw) return undefined;
  const { ruleSetId, ...rest } = raw;
  return { ...leaseRulesV1.parse(rest), ruleSetId };
}

/** The live lease's sections (all topics), or undefined when none have been extracted. */
export async function loadLeaseSectionsFromDb(db: AgentClient, propertyId: string): Promise<LeaseSection[] | undefined> {
  const raw = (await call(db, "agent_lease_sections", { p_property_id: propertyId })) as { sections: unknown[] } | null;
  if (!raw) return undefined;
  return raw.sections.map((s) => leaseSection.parse(s));
}

/**
 * The urgent safety tradesperson's SMS number for an alert sent at `at`, from
 * maintenance contacts (category safety, urgency emergency), in priority
 * order. A contact counts when the method to use now is SMS, or when their
 * preferred method now is a call or email but they also have an SMS number
 * available at any time.
 */
export async function urgentSafetyTradie(db: AgentClient, propertyId: string, at: Date = new Date()): Promise<string | undefined> {
  const matches = await new SupabaseMaintenanceContacts(db).forRequest({ propertyId, category: "safety", urgency: "emergency", at });
  for (const m of matches) {
    if (!m.contactNow) continue;
    if (m.contactNow.method === "sms") return m.contactNow.address;
    const anyTime = m.methods.find((x) => x.method === "sms" && x.availability === "any_time");
    if (anyTime) return anyTime.address;
  }
  return undefined;
}

/** Whether any safety/emergency maintenance contact can ever be texted (checked at startup, whatever the hour). */
export async function hasUrgentSafetyTradie(db: AgentClient, propertyId: string): Promise<boolean> {
  const matches = await new SupabaseMaintenanceContacts(db).forRequest({ propertyId, category: "safety", urgency: "emergency" });
  return matches.some((m) => m.methods.some((x) => x.method === "sms"));
}
