import { randomUUID } from "node:crypto";
import type { MaintenanceProposalV1 } from "../integrations/contracts/maintenance-proposal.js";
import { generalAgent, leaseAgent, maintenanceAgent, type AgentDeps, type AgentReply, type Turn } from "./agents.js";
import { direct, type Direction, type SubAgent } from "./director.js";
import { InMemoryLegalCaseStore, type LegalCaseStore } from "./legal/case-store.js";
import { LegalAgent } from "./legal/legal-agent.js";
import { NO_OWNER_NOTIFIER, type OwnerNotifier } from "./owner-notifier.js";
import type { LeaseRulesV1 } from "../integrations/contracts/lease-rules.js";
import { AnthropicLlm, type Evidence, type LlmClient } from "./llm.js";
import type { PropertyContextV1 } from "./property-context.js";
import { emergencyNumberFor, hazardSignals, safetyScript } from "./safety-screen.js";

/**
 * Replies for the SMS test line:
 *
 *   1. Hazard screen (code)       -> safety agent, no model call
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
  llm?: LlmClient;
  /** Where legal and accommodation cases are recorded. Defaults to memory only. */
  legalCases?: LegalCaseStore;
  /** How the owner is alerted. Defaults to none (tenants are then told only that a person will contact them). */
  ownerNotifier?: OwnerNotifier;
  now?: () => Date;
}

export interface ResponderResult {
  text: string;
  responder: Responder;
  direction?: Direction;
  safetySignals: string[];
  proposal?: MaintenanceProposalV1;
  intake?: Record<string, unknown>;
  evidence?: Evidence[];
  ruleIds?: string[];
  /** The legal case this text was added to. */
  legalCaseId?: string;
}

interface Session {
  turns: Turn[];
  lastResponder?: Responder;
  /** A maintenance request still collecting details. */
  repairOpen?: boolean;
  /** An open legal or accommodation case: later texts go to it until the owner closes it. */
  legalCaseId?: string;
}

export class TestLineResponder {
  private readonly llm: LlmClient;
  private readonly sessions = new Map<string, Session>();
  private readonly emergencyNumber: string;
  /** The legal sub-agent; call legal.tick() on a timer for owner reminders. */
  readonly legal: LegalAgent;

  constructor(private readonly opts: TestLineResponderOptions) {
    this.llm = opts.llm ?? new AnthropicLlm();
    const n = emergencyNumberFor(opts.property.property.jurisdictionCode);
    if (!n) {
      throw new Error(`No emergency number for jurisdiction ${opts.property.property.jurisdictionCode}; refusing to start`);
    }
    this.emergencyNumber = n;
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

  async respond(from: string, text: string): Promise<ResponderResult> {
    const session = this.sessions.get(from) ?? { turns: [] };
    this.sessions.set(from, session);
    const correlationId = randomUUID();

    // 1. Code hazard screen first. A hit never reaches a model.
    const signals = hazardSignals(text);
    if (signals.length > 0) {
      return this.finish(session, text, { text: safetyScript(this.emergencyNumber) }, "safety", signals);
    }

    // 2. Director picks the sub-agent.
    const direction = await direct(this.llm, this.opts.directorModel, text, session.turns);
    let agent: SubAgent = direction.agent;

    // 3. Safety first, even inside an open legal case.
    if (agent === "safety") {
      return { ...this.finish(session, text, { text: safetyScript(this.emergencyNumber) }, "safety", [`director_${direction.hazard}`]), direction };
    }

    // 4. An open legal case keeps the conversation with the owner; legal is a fixed reply, no model.
    if (session.legalCaseId && !(await this.legal.openCase(session.legalCaseId))) delete session.legalCaseId;
    if (agent === "legal" || session.legalCaseId) {
      const turn = await this.legal.handle(from, text, session.legalCaseId);
      session.legalCaseId = turn.caseId;
      return { ...this.finish(session, text, { text: turn.text }, "legal", []), direction, legalCaseId: turn.caseId };
    }

    // An open repair keeps short follow-ups with maintenance.
    if (session.lastResponder === "maintenance" && session.repairOpen && agent === "general") agent = "maintenance";

    const deps: AgentDeps = {
      llm: this.llm,
      model: this.opts.model,
      property: this.opts.property,
      ...(this.opts.leaseRules ? { leaseRules: this.opts.leaseRules } : {}),
    };
    const turns: Turn[] = [...session.turns, { role: "user", content: text }];
    let reply: AgentReply;
    try {
      reply =
        agent === "maintenance"
          ? await maintenanceAgent(deps, turns, { safetySignals: [], correlationId })
          : agent === "lease"
            ? await leaseAgent(deps, turns, direction.leaseTopic)
            : await generalAgent(deps, turns);
    } catch {
      reply = { text: "Thanks, got your message. I'm having trouble right now; the landlord will follow up shortly." };
    }
    return { ...this.finish(session, text, reply, agent, []), direction };
  }

  private finish(session: Session, text: string, reply: AgentReply, responder: Responder, signals: string[]): ResponderResult {
    session.turns.push({ role: "user", content: text }, { role: "assistant", content: reply.text });
    while (session.turns.length > 12) session.turns.splice(0, 2);
    session.lastResponder = responder;
    session.repairOpen = responder === "maintenance" && reply.complete !== true;
    return {
      text: reply.text,
      responder,
      safetySignals: signals,
      ...(reply.proposal ? { proposal: reply.proposal } : {}),
      ...(reply.intake ? { intake: reply.intake } : {}),
      ...(reply.evidence ? { evidence: reply.evidence } : {}),
      ...(reply.ruleIds ? { ruleIds: reply.ruleIds } : {}),
    };
  }
}
