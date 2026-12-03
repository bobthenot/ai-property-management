import { LEGAL_ACK, generalAgent, maintenanceAgent, type AgentReply, type Turn } from "./agents.js";
import { AnthropicLlm, type LlmClient } from "./llm.js";
import { routeMessage, type Category, type RouteDecision } from "./router.js";

/**
 * Replies for the SMS test line. Order of checks:
 *   1. Hazard check (code)        -> fixed safety script
 *   2. Router (small model)       -> picks a category
 *   3. Specialist agent           -> maintenance agent, fixed legal acknowledgement, or the general agent
 *
 * This stands in for the shared inbound pipeline (workflows.md W8), the
 * Intake agent and the safety screen (W6), which don't exist yet. The hazard
 * check is deliberately crude.
 */

const HAZARD_PATTERNS = [
  /\bgas\b.*\b(smell|leak)|\b(smell|leak)\w*\b.*\bgas\b/i,
  /\b(fire|smoke|burning)\b/i,
  /\bcarbon monoxide|\bco alarm\b/i,
  /\bflood(ing|ed)?\b|\bburst pipe\b|\bwater (pouring|everywhere)\b/i,
  /\bsparks?\b|\bexposed wires?\b/i,
  /\b(kill|hurt) (myself|me)\b|\bsuicid/i,
];

export function looksLikeHazard(text: string): boolean {
  return HAZARD_PATTERNS.some((re) => re.test(text));
}

export function safetyScript(emergencyNumber: string): string {
  return `If anyone is in danger, call ${emergencyNumber} now. If you smell gas, leave the building and call from outside. This is a test line and is not monitored for emergencies.`;
}

export type AgentName = "safety" | "maintenance" | "legal_ack" | "general";

/** Which agent answers each category. Categories without a specialist yet go to the general agent. */
export const AGENT_FOR: Record<Category, AgentName> = {
  maintenance: "maintenance",
  legal_or_accommodation: "legal_ack",
  payment: "general",
  lease_question: "general",
  complaint: "general",
  move_out_or_renewal: "general",
  general: "general",
};

export interface TestLineResponderOptions {
  /** Model for the specialist agents. */
  model: string;
  /** Model for the router; small and cheap. */
  routerModel: string;
  emergencyNumber: string;
  llm?: LlmClient;
  /** Append the chosen agent to each reply, for testing from a phone. */
  showRoute?: boolean;
}

export interface ResponderResult {
  text: string;
  agent: AgentName;
  route?: RouteDecision;
  record?: Record<string, unknown>;
}

interface Session {
  turns: Turn[];
  /** The agent that handled the last message, and whether its task is still open. */
  activeAgent?: AgentName;
  taskOpen?: boolean;
}

export class TestLineResponder {
  private readonly llm: LlmClient;
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly opts: TestLineResponderOptions) {
    this.llm = opts.llm ?? new AnthropicLlm();
  }

  async reply(from: string, text: string): Promise<string> {
    const r = await this.respond(from, text);
    return this.opts.showRoute ? `${r.text} [${r.agent}]` : r.text;
  }

  async respond(from: string, text: string): Promise<ResponderResult> {
    const session = this.sessions.get(from) ?? { turns: [] };
    this.sessions.set(from, session);

    if (looksLikeHazard(text)) {
      return this.finish(session, text, { text: safetyScript(this.opts.emergencyNumber) }, "safety", false);
    }

    const route = await routeMessage(this.llm, this.opts.routerModel, text, session.turns);
    let agent = AGENT_FOR[route.category];
    // Stay with an open maintenance request when the router is unsure or sees small talk.
    if (
      session.activeAgent === "maintenance" &&
      session.taskOpen &&
      agent === "general" &&
      (route.category === "general" || route.confidence < 0.7)
    ) {
      agent = "maintenance";
    }

    const turns: Turn[] = [...session.turns, { role: "user", content: text }];
    let reply: AgentReply;
    let taskOpen = false;
    try {
      if (agent === "legal_ack") {
        reply = { text: LEGAL_ACK };
      } else if (agent === "maintenance") {
        reply = await maintenanceAgent(this.llm, this.opts.model, turns);
        taskOpen = reply.record?.complete !== true;
      } else {
        reply = await generalAgent(this.llm, this.opts.model, turns);
      }
    } catch {
      reply = { text: "Thanks, got your message. I'm having trouble right now; the landlord will follow up shortly." };
    }
    return { ...this.finish(session, text, reply, agent, taskOpen), route };
  }

  private finish(session: Session, text: string, reply: AgentReply, agent: AgentName, taskOpen: boolean): ResponderResult {
    session.turns.push({ role: "user", content: text }, { role: "assistant", content: reply.text });
    while (session.turns.length > 12) session.turns.splice(0, 2);
    session.activeAgent = agent;
    session.taskOpen = taskOpen;
    return { text: reply.text, agent, ...(reply.record ? { record: reply.record } : {}) };
  }
}
