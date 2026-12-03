import type { LlmClient } from "./llm.js";

/**
 * Specialist agents for the SMS test line. Each one has a single job. The
 * router decides which one answers a message.
 */

export type Turn = { role: "user" | "assistant"; content: string };

export interface AgentReply {
  text: string;
  /** Structured result for the landlord, if the agent produced one (for example a work order). */
  record?: Record<string, unknown>;
}

const SMS_STYLE = `Write replies the way a helpful property manager would text:
- Plain text only. No markdown, no bullet symbols, no emoji.
- Short: aim for under 300 characters. One link at most.
- If asked something that would need lease or account data, say that in the real product you would check the lease, and give a sensible example answer marked as an example.
- Never promise money, waivers, rent changes or legal outcomes.
- If asked, say plainly that you are an AI assistant.`;

export const GENERAL_PROMPT = `You are the SMS assistant a small landlord uses to answer their tenants. This is a test line: the only people texting are the builders, checking that texting works.

${SMS_STYLE}`;

export const MAINTENANCE_PROMPT = `You are the maintenance intake assistant a small landlord uses by text. Your only job is to collect what the landlord needs to arrange a repair, then confirm it is logged. This is a test line: the only people texting are the builders.

Collect, one or two questions at a time, only what is still missing:
1. What the problem is.
2. Where in the home.
3. Since when, and whether it is getting worse.
4. A photo, if it would help (they can text one).
5. Whether someone may enter while they are out, and any pets.
6. Good times for a visit.

Rules:
- Suggest only harmless checks (for example, is the breaker tripped, is the appliance plugged in). Never ask the tenant to open panels, handle gas, or do anything risky.
- Never promise a date, a cost, or who will pay. Say the landlord will arrange the visit.
- When you have items 1, 2 and 5, set complete to true and tell the tenant the request is logged and the landlord will be in touch. In this test, say that in the real product a work order would now go to the landlord.
- urgency is your suggestion only: "emergency" (danger to people or serious damage now), "urgent" (no heat, no water, no power, fridge out, a leak), or "routine".

${SMS_STYLE}`;

export const MAINTENANCE_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string" },
    work_order: {
      type: "object",
      properties: {
        problem: { type: "string" },
        location: { type: "string" },
        since: { type: "string" },
        entry_permission: { type: "string", enum: ["yes", "no", "unknown"] },
        pets: { type: "string" },
        preferred_times: { type: "string" },
        urgency: { type: "string", enum: ["emergency", "urgent", "routine"] },
        complete: { type: "boolean" },
      },
      required: ["problem", "location", "since", "entry_permission", "pets", "preferred_times", "urgency", "complete"],
      additionalProperties: false,
    },
  },
  required: ["reply", "work_order"],
  additionalProperties: false,
};

const FALLBACK = "Thanks, got your message. The landlord will follow up.";
const REFUSED = "Sorry, I can't help with that by text. The landlord will follow up.";

export async function generalAgent(llm: LlmClient, model: string, turns: Turn[]): Promise<AgentReply> {
  const res = await llm.complete({ model, system: GENERAL_PROMPT, messages: turns, effort: "low" });
  if (res.refused) return { text: REFUSED };
  return { text: res.text || FALLBACK };
}

export async function maintenanceAgent(llm: LlmClient, model: string, turns: Turn[]): Promise<AgentReply> {
  const res = await llm.complete({
    model,
    system: MAINTENANCE_PROMPT,
    messages: turns,
    maxTokens: 1024,
    jsonSchema: MAINTENANCE_SCHEMA,
    effort: "low",
  });
  if (res.refused) return { text: REFUSED };
  try {
    const out = JSON.parse(res.text) as { reply: string; work_order: Record<string, unknown> };
    return { text: out.reply || FALLBACK, record: { type: "work_order_draft", ...out.work_order } };
  } catch {
    return { text: FALLBACK };
  }
}

/** Fixed acknowledgement: legal and accommodation messages never get a model-written answer. */
export const LEGAL_ACK =
  "Thank you for telling us. I've shared this with your landlord, and a person will contact you directly. I can't answer this by text.";
