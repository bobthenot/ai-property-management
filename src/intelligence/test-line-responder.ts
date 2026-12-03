import { randomUUID } from "node:crypto";
import type { MaintenanceProposalV1 } from "../integrations/contracts/maintenance-proposal.js";
import { LEGAL_ACK, generalAgent, leaseAgent, maintenanceAgent, type AgentDeps, type AgentReply, type Turn } from "./agents.js";
import { direct, type Direction, type SubAgent } from "./director.js";
import { AnthropicLlm, type Evidence, type LlmClient, type LlmDocument } from "./llm.js";
import type { PropertyContextV1 } from "./property-context.js";
import { emergencyNumberFor, hazardSignals, safetyScript } from "./safety-screen.js";

/**
 * Replies for the SMS test line:
 *
 *   1. Hazard screen (code)       -> fixed safety script, no model call
 *   2. Director (small model)     -> second hazard check, legal flag, picks a sub-agent
 *   3. Legal or accommodation     -> fixed acknowledgement, a person follows up
 *   4. Sub-agent (agent model)    -> general, lease or maintenance
 *
 * The property comes from Property context v1 (M1). This stands in for the
 * shared inbound pipeline and the Intake agent until they are built.
 */

export type Responder = "safety" | "legal_ack" | SubAgent;

export interface TestLineResponderOptions {
  /** Model for the sub-agents. */
  model: string;
  /** Model for the director; small and cheap. */
  directorModel: string;
  property: PropertyContextV1;
  lease?: LlmDocument;
  llm?: LlmClient;
}

export interface ResponderResult {
  text: string;
  responder: Responder;
  direction?: Direction;
  safetySignals: string[];
  proposal?: MaintenanceProposalV1;
  intake?: Record<string, unknown>;
  evidence?: Evidence[];
}

interface Session {
  turns: Turn[];
  lastResponder?: Responder;
  /** A maintenance request still collecting details. */
  repairOpen?: boolean;
}

export class TestLineResponder {
  private readonly llm: LlmClient;
  private readonly sessions = new Map<string, Session>();
  private readonly emergencyNumber: string;

  constructor(private readonly opts: TestLineResponderOptions) {
    this.llm = opts.llm ?? new AnthropicLlm();
    const n = emergencyNumberFor(opts.property.property.jurisdictionCode);
    if (!n) {
      throw new Error(`No emergency number for jurisdiction ${opts.property.property.jurisdictionCode}; refusing to start`);
    }
    this.emergencyNumber = n;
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

    // 2. Director: second hazard check, legal flag, and routing in one call.
    const direction = await direct(this.llm, this.opts.directorModel, text, session.turns);
    if (direction.hazard !== "none") {
      const r = this.finish(session, text, { text: safetyScript(this.emergencyNumber) }, "safety", [`director_${direction.hazard}`]);
      return { ...r, direction };
    }

    // 3. Legal and accommodation: fixed acknowledgement only.
    if (direction.legalOrAccommodation) {
      return { ...this.finish(session, text, { text: LEGAL_ACK }, "legal_ack", []), direction };
    }

    // 4. Sub-agent. An open repair keeps short follow-ups with maintenance.
    let agent: SubAgent = direction.agent;
    if (session.lastResponder === "maintenance" && session.repairOpen && agent === "general") agent = "maintenance";

    const deps: AgentDeps = {
      llm: this.llm,
      model: this.opts.model,
      property: this.opts.property,
      ...(this.opts.lease ? { lease: this.opts.lease } : {}),
    };
    const turns: Turn[] = [...session.turns, { role: "user", content: text }];
    let reply: AgentReply;
    try {
      reply =
        agent === "maintenance"
          ? await maintenanceAgent(deps, turns, { safetySignals: [], correlationId })
          : agent === "lease"
            ? await leaseAgent(deps, turns)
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
    };
  }
}
