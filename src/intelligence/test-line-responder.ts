import type { MediaRef } from "../integrations/channels/types.js";
import type { MaintenanceProposalV1 } from "../integrations/contracts/maintenance-proposal.js";
import { generalAgent, leaseAgent, maintenanceAgent, type AgentDeps, type AgentReply, type Turn } from "./agents.js";
import { direct, type Direction, type SubAgent } from "./director.js";
import { InMemoryLegalCaseStore, type LegalCaseStore } from "./legal/case-store.js";
import { LegalAgent } from "./legal/legal-agent.js";
import { NO_OWNER_NOTIFIER, type OwnerNotifier } from "./owner-notifier.js";
import type { LeaseRulesV1 } from "../integrations/contracts/lease-rules.js";
import type { LeaseSection } from "../integrations/contracts/lease-sections.js";
import { AnthropicLlm, type Evidence, type LlmClient } from "./llm.js";
import { buildProposal, raise, type MaintenanceIntake } from "./maintenance/intake.js";
import type { PropertyContextV1 } from "./property-context.js";
import { SafetyDesk, crisisLineFor, ownerNotifierSink, emergencyNumberFor, hazardSignals, type Incident, type SafetyAlertSink, type SafetyContacts, type SafetyIncidentStore, type SafetyPolicy } from "./safety/index.js";

/**
 * Replies for the SMS test line:
 *
 *   1. Hazard screen (code), or an open safety incident -> safety desk, no model call
 *   2. Director (small model)     -> picks one sub-agent; never replies itself
 *   3. Open legal case            -> stays with the legal agent until the owner closes it
 *   4. Sub-agent                  -> safety or legal (fixed replies in code, no model),
 *                                    or maintenance, lease or general (agent model)
 *
 * The property comes from Property context v1 (M1). This stands in for the
 * shared inbound pipeline and the Intake agent until they are built.
 */

export type Responder = SubAgent;

export interface TestLineResponderOptions {
  /** Model for the sub-agents. */
  model: string;
  /** Model for the director; small and cheap. */
  directorModel: string;
  property: PropertyContextV1;
  /** Lease rules (leaseRulesV1) for this property; must carry the property's id. */
  leaseRules?: LeaseRulesV1;
  /** The live lease's topic-tagged sections (from the web upload's extraction). */
  leaseSections?: LeaseSection[];
  llm?: LlmClient;
  /** Safety desk settings for this property. Without contacts, alerts are only recorded. */
  safety?: { contacts?: SafetyContacts; policy?: Partial<SafetyPolicy>; sink?: SafetyAlertSink; store?: SafetyIncidentStore; now?: () => Date };
  /** Where legal and accommodation cases are recorded. Defaults to memory only. */
  legalCases?: LegalCaseStore;
  /** How the owner is alerted. Defaults to none (tenants are then told only that a person will contact them). */
  ownerNotifier?: OwnerNotifier;
  /** Where each conversation's working state is kept. Defaults to memory only (tests). */
  conversations?: ConversationStore;
  /** Where maintenance requests and their proposals are recorded. Defaults to none (tests). */
  maintenanceRecords?: MaintenanceRecordStore;
  now?: () => Date;
}

export interface ResponderResult {
  text: string;
  responder: Responder;
  direction?: Direction;
  safetySignals: string[];
  proposal?: MaintenanceProposalV1;
  /** Safety only: the incident this text opened or joined. */
  incident?: Incident;
  intake?: Record<string, unknown>;
  /** The maintenance request in this conversation, if any. */
  maintenance?: MaintenanceIntake;
  evidence?: Evidence[];
  ruleIds?: string[];
  /** The landlord must act or answer (general agent); the test line logs it. */
  needsLandlord?: boolean;
  landlordNote?: string;
  /** The legal case this text was added to. */
  legalCaseId?: string;
}

export interface Session {
  turns: Turn[];
  lastResponder?: Responder;
  /** A maintenance request still collecting details. */
  repairOpen?: boolean;
  /** The maintenance request in this conversation (collecting or logged). */
  maintenance?: MaintenanceIntake;
  /** An open legal or accommodation case: later texts go to it until the owner closes it. */
  legalCaseId?: string;
}

/**
 * Keeps each conversation's Session between texts. The Supabase store saves
 * it with the version it was loaded at, so two texts can't overwrite each
 * other; the responder also handles one text per sender at a time.
 */
export interface ConversationStore {
  load(contact: string): Promise<{ session: Session; ref: ConversationRef }>;
  /** Returns the ref to use for the next save. */
  save(contact: string, session: Session, ref: ConversationRef): Promise<ConversationRef>;
}

export interface ConversationRef {
  conversationId?: string;
  version?: number;
}

export class InMemoryConversationStore implements ConversationStore {
  readonly sessions = new Map<string, Session>();
  async load(contact: string) {
    const session = this.sessions.get(contact) ?? { turns: [] };
    return { session, ref: {} };
  }
  async save(contact: string, session: Session, ref: ConversationRef) {
    this.sessions.set(contact, session);
    return ref;
  }
}

/** The queryable record of maintenance requests (the session holds the working copy). */
export interface MaintenanceRecordStore {
  save(contact: string, intake: MaintenanceIntake, conversationId?: string): Promise<void>;
  recordProposal(intake: MaintenanceIntake, proposal: MaintenanceProposalV1): Promise<void>;
}

/** Hazard signals about a person, not the property: never copied onto a repair. */
const PERSONAL_SIGNALS = /self_harm|violence/;

/** A request still collecting details is dropped after this long without a text. */
const INTAKE_IDLE_MS = 24 * 60 * 60 * 1000;
/** Follow-ups ("any update?") stay with a logged request for this long. */
const LOGGED_FOLLOW_UP_MS = 14 * 24 * 60 * 60 * 1000;

export class TestLineResponder {
  private readonly llm: LlmClient;
  private readonly conversations: ConversationStore;
  /** One text per sender at a time, so a conversation's state is never saved out of order. */
  private readonly queues = new Map<string, Promise<unknown>>();
  readonly safety: SafetyDesk;
  private readonly emergencyNumber: string;
  /** The legal sub-agent; call legal.tick() on a timer for owner reminders. */
  readonly legal: LegalAgent;

  constructor(private readonly opts: TestLineResponderOptions) {
    this.llm = opts.llm ?? new AnthropicLlm();
    this.conversations = opts.conversations ?? new InMemoryConversationStore();
    const n = emergencyNumberFor(opts.property.property.jurisdictionCode);
    if (!n) {
      throw new Error(`No emergency number for jurisdiction ${opts.property.property.jurisdictionCode}; refusing to start`);
    }
    this.emergencyNumber = n;
    const p = opts.property.property;
    this.safety = new SafetyDesk({
      numbers: { emergency: n, crisis: crisisLineFor(p.jurisdictionCode) },
      propertyLabel: p.label,
      ...opts.safety,
      // Safety alerts go through the owner notifier unless a sink is given.
      ...(opts.ownerNotifier && !opts.safety?.sink ? { sink: ownerNotifierSink(opts.ownerNotifier) } : {}),
    });
    this.legal = new LegalAgent({
      store: opts.legalCases ?? new InMemoryLegalCaseStore(),
      notifier: opts.ownerNotifier ?? NO_OWNER_NOTIFIER,
      propertyId: opts.property.property.id,
      propertyLabel: opts.property.property.label,
      timezone: opts.property.property.timezone,
      ...(opts.now ? { now: opts.now } : {}),
    });
    if (opts.leaseRules && opts.leaseRules.propertyId !== opts.property.property.id) {
      throw new Error("Lease rules belong to a different property; refusing to start");
    }
  }

  async respond(from: string, text: string, media: MediaRef[] = []): Promise<ResponderResult> {
    const prior = this.queues.get(from) ?? Promise.resolve();
    const run = prior.catch(() => undefined).then(() => this.respondNow(from, text, media));
    this.queues.set(from, run);
    try {
      return await run;
    } finally {
      if (this.queues.get(from) === run) this.queues.delete(from);
    }
  }

  private async respondNow(from: string, text: string, media: MediaRef[]): Promise<ResponderResult> {
    const { session, ref } = await this.conversations.load(from);
    const before = JSON.stringify(session.maintenance ?? null);
    const result = await this.respondWith(session, from, text, media);
    await this.conversations.save(from, session, ref);
    const records = this.opts.maintenanceRecords;
    if (records && session.maintenance) {
      if (JSON.stringify(session.maintenance) !== before) await records.save(from, session.maintenance, ref.conversationId);
      if (result.proposal) await records.recordProposal(session.maintenance, result.proposal);
    }
    return result;
  }

  private async respondWith(session: Session, from: string, text: string, media: MediaRef[]): Promise<ResponderResult> {
    this.expireMaintenance(session);
    // A photo is part of the message the agents see.
    const photos = media.filter((m) => m.contentType.startsWith("image/")).length;
    const content = photos ? `${text}${text ? "\n" : ""}[Tenant sent ${photos} photo${photos > 1 ? "s" : ""}]` : text;

    // 1. Code hazard screen first, and an open incident keeps follow-ups with
    //    the safety desk. Neither reaches a model.
    const signals = hazardSignals(text);
    if (signals.length > 0 || (await this.safety.openIncident(from))) {
      const flagged = signals.length ? this.flagHazardOnRepair(session, signals) : {};
      return this.safetyReply(session, from, text, content, signals, flagged);
    }

    // 2. Director picks the sub-agent.
    const direction = await direct(this.llm, this.opts.directorModel, content, session.turns);
    let agent: SubAgent = direction.agent;

    // 3. Safety first, even inside an open legal case.
    if (agent === "safety") {
      return { ...(await this.safetyReply(session, from, text, content, [`director_${direction.hazard}`])), direction };
    }

    // 4. An open legal case keeps the conversation with the owner; legal is a fixed reply, no model.
    if (session.legalCaseId && !(await this.legal.openCase(session.legalCaseId))) delete session.legalCaseId;
    if (agent === "legal" || session.legalCaseId) {
      const turn = await this.legal.handle(from, text, session.legalCaseId);
      session.legalCaseId = turn.caseId;
      return { ...this.finish(session, text, { text: turn.text }, "legal", []), direction, legalCaseId: turn.caseId };
    }

    // An open repair keeps short follow-ups with maintenance, and a photo goes
    // to the repair it belongs to.
    if (session.lastResponder === "maintenance" && session.repairOpen && agent === "general") agent = "maintenance";
    if (photos && session.maintenance && agent === "general") agent = "maintenance";

    const deps: AgentDeps = {
      llm: this.llm,
      model: this.opts.model,
      property: this.opts.property,
      ...(this.opts.leaseRules ? { leaseRules: this.opts.leaseRules } : {}),
      ...(this.opts.leaseSections ? { leaseSections: this.opts.leaseSections } : {}),
    };
    const turns: Turn[] = [...session.turns, { role: "user", content }];
    let reply: AgentReply;
    try {
      reply =
        agent === "maintenance"
          ? await maintenanceAgent(deps, turns, { ...(session.maintenance ? { intake: session.maintenance } : {}), media })
          : agent === "lease"
            ? await leaseAgent(deps, turns, direction.leaseTopic)
            : await generalAgent(deps, turns, this.emergencyNumber);
    } catch {
      reply = { text: "Thanks, got your message. I'm having trouble right now; the landlord will follow up shortly." };
    }
    if (reply.maintenance) session.maintenance = reply.maintenance;
    return { ...this.finish(session, content, reply, agent, []), direction };
  }

  /** Drop a stale request that never finished collecting, or a logged one long past follow-ups. */
  private expireMaintenance(session: Session) {
    const m = session.maintenance;
    if (!m) return;
    const idle = Date.now() - Date.parse(m.updatedAt);
    if ((m.status === "collecting" && idle > INTAKE_IDLE_MS) || idle > LOGGED_FOLLOW_UP_MS) delete session.maintenance;
  }

  /**
   * The hazard screen fired while a repair is open: the safety reply goes out
   * unchanged, and the repair is marked emergency with the screen's signals.
   * A logged repair gets a revised proposal.
   */
  private flagHazardOnRepair(session: Session, signals: string[]): Pick<AgentReply, "proposal"> {
    // Only hazards to the property go on a work order; personal crises never do.
    const propertySignals = signals.filter((s) => !PERSONAL_SIGNALS.test(s));
    if (!session.maintenance || !propertySignals.length) return {};
    let m = raise(session.maintenance, "emergency", propertySignals);
    m = { ...m, updatedAt: new Date().toISOString() };
    if (m.status === "logged" && (m.urgency !== session.maintenance.urgency || m.signals.length !== session.maintenance.signals.length)) {
      m = { ...m, version: m.version + 1 };
      session.maintenance = m;
      const proposal = buildProposal(m, this.opts.property);
      return proposal ? { proposal } : {};
    }
    session.maintenance = m;
    return {};
  }

  private async safetyReply(
    session: Session,
    from: string,
    text: string,
    content: string,
    signals: string[],
    extra: Pick<AgentReply, "proposal"> = {},
  ): Promise<ResponderResult> {
    const r = await this.safety.handle(from, text, signals);
    return { ...this.finish(session, content, { text: r.text, ...extra }, "safety", signals.length > 0 ? signals : r.incident.signals), incident: r.incident };
  }

  private finish(session: Session, text: string, reply: AgentReply, responder: Responder, signals: string[]): ResponderResult {
    session.turns.push({ role: "user", content: text }, { role: "assistant", content: reply.text });
    while (session.turns.length > 12) session.turns.splice(0, 2);
    session.lastResponder = responder;
    session.repairOpen = session.maintenance?.status === "collecting";
    return {
      text: reply.text,
      responder,
      safetySignals: signals,
      ...(reply.proposal ? { proposal: reply.proposal } : {}),
      ...(reply.intake ? { intake: reply.intake } : {}),
      ...(session.maintenance && (responder === "maintenance" || responder === "safety" || reply.proposal) ? { maintenance: session.maintenance } : {}),
      ...(reply.evidence ? { evidence: reply.evidence } : {}),
      ...(reply.ruleIds ? { ruleIds: reply.ruleIds } : {}),
      ...(reply.needsLandlord ? { needsLandlord: true, landlordNote: reply.landlordNote ?? "" } : {}),
    };
  }
}
