import type { MaintenanceProposalV1 } from "../integrations/contracts/maintenance-proposal.js";
import type { LeaseRulesV1, LeaseTopic } from "../integrations/contracts/lease-rules.js";
import { rulesForTopic } from "./lease-rules.js";
import type { Evidence, LlmClient } from "./llm.js";
import type { MaintenanceIntake } from "./maintenance/intake.js";
import type { PropertyContextV1 } from "./property-context.js";

/**
 * The sub-agents the director hands texts to. safety and legal are fixed
 * replies written in code (no model), so they can't go wrong; maintenance,
 * lease and general are model agents, each with one job.
 */

export type Turn = { role: "user" | "assistant"; content: string };

export interface AgentReply {
  text: string;
  /** Maintenance only: a typed proposal (maintenanceProposalV1) once enough is known. */
  proposal?: MaintenanceProposalV1;
  /** Maintenance only: intake details the proposal contract doesn't carry. */
  intake?: Record<string, unknown>;
  /** Maintenance only: false while the agent still needs details. */
  complete?: boolean;
  /** Maintenance only: the request as it now stands (kept per conversation). */
  maintenance?: MaintenanceIntake;
  /** Lease only: the passages of the lease the answer rests on. */
  evidence?: Evidence[];
  /** Lease only: the lease rules the answer rests on. */
  ruleIds?: string[];
}

export interface AgentDeps {
  llm: LlmClient;
  model: string;
  property: PropertyContextV1;
  /** Rules extracted from the lease (leaseRulesV1). Comes from M2 lease versions once they exist. */
  leaseRules?: LeaseRulesV1;
}

const SMS_STYLE = `Write replies the way a helpful property manager would text:
- Plain text only. No markdown, no bullet symbols, no emoji.
- Short: aim for under 300 characters. One link at most.
- Never promise money, waivers, rent changes or legal outcomes.
- If asked, say plainly that you are an AI assistant.`;

const FALLBACK = "Thanks, got your message. The landlord will follow up.";
const REFUSED = "Sorry, I can't help with that by text. The landlord will follow up.";

// ---------------------------------------------------------------- general

export const GENERAL_PROMPT = `You are the SMS assistant a small landlord uses to answer their tenants.

${SMS_STYLE}
- Never make up facts about the lease, rent, the tenant's account or the property. If you don't know, say the landlord will follow up.`;

export async function generalAgent(deps: AgentDeps, turns: Turn[]): Promise<AgentReply> {
  const res = await deps.llm.complete({ model: deps.model, system: GENERAL_PROMPT, messages: turns, effort: "low" });
  if (res.refused) return { text: REFUSED };
  return { text: res.text || FALLBACK };
}

// ---------------------------------------------------------------- lease

export const LEASE_PROMPT = `You answer tenants' lease and account questions by text, for a small landlord: "are we allowed to...?", "what does the lease say about...?", rent, deposits and payments.

You get the lease rules for the topic of the question, each with an id, the clause and what it says. They were taken from the tenant's lease.

Rules:
- Answer only from these lease rules. Name the clause you rely on (for example "Clause 7").
- If none of them answers the question, say you'll check with the landlord and list no rule ids. Do not guess and do not answer from general knowledge.
- Say what the lease says. Never give legal advice, and never say whether a term is lawful or enforceable.
- Never grant exceptions or permissions yourself. If a rule says something needs the landlord's consent, say the tenant can ask, and that you'll pass the request on.
- reply: plain text, no markdown, under 300 characters where possible.
- rule_ids: the ids of the rules your reply rests on.

PROPERTY: {property}

LEASE RULES ({topic}):
{rules}`;

export const LEASE_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string" },
    rule_ids: { type: "array", items: { type: "string" } },
  },
  required: ["reply", "rule_ids"],
  additionalProperties: false,
};

export const LEASE_NOT_FOUND =
  "I couldn't find that in your lease, so I'll check with the landlord and get back to you.";

export async function leaseAgent(deps: AgentDeps, turns: Turn[], topic: LeaseTopic): Promise<AgentReply> {
  // No lease rules for this topic: never answer from general knowledge, and skip the model.
  const rules = deps.leaseRules ? rulesForTopic(deps.leaseRules, topic) : [];
  if (!rules.length) return { text: LEASE_NOT_FOUND };
  const system = LEASE_PROMPT.replace("{property}", `${deps.property.property.label} (${deps.property.property.jurisdictionCode})`)
    .replace("{topic}", topic)
    .replace("{rules}", rules.map((r) => `${r.id} [${r.clause ?? "no clause number"}; ${r.effect}]: ${r.statement}`).join("\n"));
  const res = await deps.llm.complete({ model: deps.model, system, messages: turns, jsonSchema: LEASE_SCHEMA, maxTokens: 600, effort: "low" });
  if (res.refused) return { text: REFUSED };
  let out: { reply: string; rule_ids: string[] };
  try {
    out = JSON.parse(res.text) as typeof out;
  } catch {
    return { text: LEASE_NOT_FOUND };
  }
  // Evidence behind every answer (enforced in code): the reply must rest on
  // rules we actually gave it, or it is not sent.
  const used = rules.filter((r) => out.rule_ids.includes(r.id));
  if (!used.length || !out.reply.trim()) return { text: LEASE_NOT_FOUND };
  const title = deps.leaseRules?.leaseVersion.title ?? "lease";
  const evidence: Evidence[] = used.flatMap((r) => r.evidence.map((e) => ({ document: title, locator: e.locator, excerpt: e.excerpt })));
  const pages = [...new Set(evidence.map((e) => e.locator).filter((l) => l.startsWith("p")))];
  const ref = pages.length && !/\bp(p)?\. ?\d/.test(out.reply) ? ` (lease ${pages.slice(0, 2).join(", ")})` : "";
  return { text: `${out.reply.trim()}${ref}`, evidence, ruleIds: used.map((r) => r.id) };
}

// ---------------------------------------------------------------- maintenance

// Lives in ./maintenance/ (intake state, urgency rules, safe checks, fixed replies).
export { MAINTENANCE_PROMPT, maintenanceAgent } from "./maintenance/index.js";

// ---------------------------------------------------------------- fixed replies

/** Legal and accommodation messages never get a model-written answer. */
export const LEGAL_ACK =
  "Thank you for telling us. I've shared this with your landlord, and a person will contact you directly. I can't answer this by text.";
