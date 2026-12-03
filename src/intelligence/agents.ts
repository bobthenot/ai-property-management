import { randomUUID } from "node:crypto";
import { maintenanceProposalV1, type MaintenanceProposalV1 } from "../integrations/contracts/maintenance-proposal.js";
import type { Evidence, LlmClient, LlmDocument } from "./llm.js";
import { describePlaces, placesOf, type PropertyContextV1 } from "./property-context.js";

/**
 * The three sub-agents the director hands texts to: general, lease and
 * maintenance. Each has one job. Legal and accommodation messages never reach
 * them: they get a fixed acknowledgement and go to a person.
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
  /** Lease only: the passages of the lease the answer rests on. */
  evidence?: Evidence[];
}

export interface AgentDeps {
  llm: LlmClient;
  model: string;
  property: PropertyContextV1;
  /** The lease (PDF or text). Comes from M2 lease versions once they exist. */
  lease?: LlmDocument;
}

const SMS_STYLE = `Write replies the way a helpful property manager would text:
- Plain text only. No markdown, no bullet symbols, no emoji.
- Short: aim for under 300 characters. One link at most.
- If asked something that would need lease or account data, say that in the real product you would check the lease, and give a sensible example answer marked as an example.
- Never promise money, waivers, rent changes or legal outcomes.
- If asked, say plainly that you are an AI assistant.`;

const FALLBACK = "Thanks, got your message. The landlord will follow up.";
const REFUSED = "Sorry, I can't help with that by text. The landlord will follow up.";

// ---------------------------------------------------------------- general

export const GENERAL_PROMPT = `You are the SMS assistant a small landlord uses to answer their tenants. This is a test line: the only people texting are the builders, checking that texting works.

${SMS_STYLE}`;

export async function generalAgent(deps: AgentDeps, turns: Turn[]): Promise<AgentReply> {
  const res = await deps.llm.complete({ model: deps.model, system: GENERAL_PROMPT, messages: turns, effort: "low" });
  if (res.refused) return { text: REFUSED };
  return { text: res.text || FALLBACK };
}

// ---------------------------------------------------------------- lease

export const LEASE_PROMPT = `You answer tenants' "are we allowed to...?" and "what does the lease say about...?" questions by text, for a small landlord. This is a test line: the only people texting are the builders.

Rules:
- Answer only from the attached lease. Quote or closely paraphrase the clause you rely on, and name it (for example "Clause 7" or "section 12").
- If the lease doesn't cover the question, say you'll check with the landlord. Do not guess and do not answer from general knowledge.
- Say what the lease says. Never give legal advice, and never say whether a term is lawful or enforceable.
- Never grant exceptions or permissions yourself. If the lease says something needs the landlord's consent, say the tenant can ask, and that you'll pass the request on.
- Plain text, no markdown, under 300 characters where possible.

PROPERTY: {property}`;

export const LEASE_NOT_FOUND =
  "I couldn't find that in your lease, so I'll check with the landlord and get back to you.";

export async function leaseAgent(deps: AgentDeps, turns: Turn[]): Promise<AgentReply> {
  // No lease on file: never answer from general knowledge.
  if (!deps.lease) return { text: LEASE_NOT_FOUND };
  const system = LEASE_PROMPT.replace("{property}", `${deps.property.property.label} (${deps.property.property.jurisdictionCode})`);
  const res = await deps.llm.complete({ model: deps.model, system, messages: turns, documents: [deps.lease], effort: "low" });
  if (res.refused) return { text: REFUSED };
  // Evidence behind every answer (enforced in code): an answer with no
  // citation into the lease is not sent.
  if (!res.evidence?.length) return { text: LEASE_NOT_FOUND };
  const pages = [...new Set(res.evidence.map((e) => e.locator).filter((l) => l.startsWith("p")))];
  const ref = pages.length && !/\bp(p)?\. ?\d/.test(res.text) ? ` (lease ${pages.slice(0, 2).join(", ")})` : "";
  return { text: `${res.text}${ref}`, evidence: res.evidence };
}

// ---------------------------------------------------------------- maintenance

export const MAINTENANCE_PROMPT = `You are the maintenance intake assistant a small landlord uses by text. Your only job is to collect what the landlord needs to arrange a repair, then confirm it is logged. This is a test line: the only people texting are the builders.

Collect, one or two questions at a time, only what is still missing:
1. What the problem is.
2. Where: match it to one of the rooms or assets listed below, and ask if unclear.
3. Since when, and whether it is getting worse.
4. A photo, if it would help (they can text one).
5. Whether someone may enter while they are out, and any pets.
6. Good times for a visit.

Rules:
- Suggest only harmless checks (is the breaker tripped, is it plugged in). Never ask the tenant to open panels, handle gas, or do anything risky.
- Never promise a date or a cost, and never say who will pay or whose fault it is.
- space_ids and asset_ids may only contain ids from the list below.
- When you know items 1, 2 and 5, set complete to true and tell the tenant the request is logged and the landlord will be in touch.
- summary is short and neutral: no names, no blame, no promises.

${SMS_STYLE}

ROOMS AND ASSETS AT THIS PROPERTY:
{places}`;

const CATEGORIES = ["appliance", "plumbing", "electrical", "heating_cooling", "structure", "pest", "safety", "other"] as const;

export const MAINTENANCE_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string" },
    summary: { type: "string" },
    category: { type: "string", enum: [...CATEGORIES] },
    space_ids: { type: "array", items: { type: "string" } },
    asset_ids: { type: "array", items: { type: "string" } },
    since: { type: "string" },
    entry_permission: { type: "string", enum: ["yes", "no", "unknown"] },
    pets: { type: "string" },
    preferred_times: { type: "string" },
    complete: { type: "boolean" },
  },
  required: ["reply", "summary", "category", "space_ids", "asset_ids", "since", "entry_permission", "pets", "preferred_times", "complete"],
  additionalProperties: false,
};

interface MaintenanceOut {
  reply: string;
  summary: string;
  category: (typeof CATEGORIES)[number];
  space_ids: string[];
  asset_ids: string[];
  since: string;
  entry_permission: "yes" | "no" | "unknown";
  pets: string;
  preferred_times: string;
  complete: boolean;
}

export async function maintenanceAgent(
  deps: AgentDeps,
  turns: Turn[],
  meta: { safetySignals: string[]; correlationId?: string },
): Promise<AgentReply> {
  const places = placesOf(deps.property);
  const res = await deps.llm.complete({
    model: deps.model,
    system: MAINTENANCE_PROMPT.replace("{places}", describePlaces(places)),
    messages: turns,
    jsonSchema: MAINTENANCE_SCHEMA,
    effort: "low",
  });
  if (res.refused) return { text: REFUSED };

  let out: MaintenanceOut;
  try {
    out = JSON.parse(res.text) as MaintenanceOut;
  } catch {
    return { text: FALLBACK };
  }

  // Keep only ids that exist at this property (the model may invent some).
  const spaceIds = new Set(places.filter((p) => p.kind === "space").map((p) => p.id));
  const assetIds = new Set(places.filter((p) => p.kind === "asset").map((p) => p.id));
  const intake = { since: out.since, entryPermission: out.entry_permission, pets: out.pets, preferredTimes: out.preferred_times };

  const reply: AgentReply = { text: out.reply || FALLBACK, intake, complete: out.complete };
  if (out.complete) {
    const candidate = {
      schemaVersion: 1,
      workspaceId: deps.property.workspaceId,
      propertyId: deps.property.property.id,
      // The test line has no persisted inbound event yet (see integration-handoff.md).
      source: { kind: "inbound_event", inboundEventId: randomUUID() },
      proposedBy: { actorKind: "agent", agentId: "sms-maintenance-intake", agentVersion: "0.1" },
      summary: out.summary.slice(0, 500) || "Maintenance request",
      category: out.category,
      reportedSpaceIds: out.space_ids.filter((id) => spaceIds.has(id)).slice(0, 20),
      reportedAssetIds: out.asset_ids.filter((id) => assetIds.has(id)).slice(0, 20),
      safetySignals: meta.safetySignals,
      evidenceRefs: [],
      responsibility: "not_assessed",
      idempotencyKey: `sms-intake:${randomUUID()}`,
      correlationId: meta.correlationId ?? randomUUID(),
    };
    const parsed = maintenanceProposalV1.safeParse(candidate);
    if (parsed.success) reply.proposal = parsed.data;
  }
  return reply;
}

// ---------------------------------------------------------------- fixed replies

/** Legal and accommodation messages never get a model-written answer. */
export const LEGAL_ACK =
  "Thank you for telling us. I've shared this with your landlord, and a person will contact you directly. I can't answer this by text.";
