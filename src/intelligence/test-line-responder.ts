import Anthropic from "@anthropic-ai/sdk";

/**
 * Replies for the SMS test line (milestone 1). This is a stand-in for the
 * shared inbound pipeline (workflows.md W8) and the Intake agent, which do
 * not exist yet. It answers one person who knows it is a test.
 *
 * The hazard check below is a placeholder for the shared safety screen
 * (workflows.md W6). It is deliberately crude and runs before the model.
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

const SYSTEM_PROMPT = `You are the SMS assistant a small landlord uses to answer their tenants. This is a test line: the only person texting is the builder, checking that texting works.

Write replies the way a helpful property manager would text:
- Plain text only. No markdown, no bullet symbols, no emoji.
- Short: aim for under 300 characters. One link at most.
- If asked something that would need lease or account data, say that in the real product you would check the lease, and give a sensible example answer marked as an example.
- Never promise money, waivers, rent changes or legal outcomes.
- If asked, say plainly that you are an AI assistant.`;

export interface TestLineResponderOptions {
  model: string;
  emergencyNumber: string;
  client?: Anthropic;
}

export class TestLineResponder {
  private readonly client: Anthropic;
  /** Short per-number history so replies have context. Not persisted. */
  private readonly history = new Map<string, Anthropic.Beta.Messages.BetaMessageParam[]>();

  constructor(private readonly opts: TestLineResponderOptions) {
    this.client = opts.client ?? new Anthropic();
  }

  async reply(from: string, text: string): Promise<string> {
    if (looksLikeHazard(text)) return safetyScript(this.opts.emergencyNumber);

    const turns = this.history.get(from) ?? [];
    turns.push({ role: "user", content: text });

    let answer: string;
    try {
      const response = await this.client.beta.messages.create({
        model: this.opts.model,
        max_tokens: 1024,
        system: SYSTEM_PROMPT,
        output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        messages: turns,
      });
      if (response.stop_reason === "refusal") {
        answer = "Sorry, I can't help with that by text. The landlord will follow up.";
      } else {
        answer = response.content
          .flatMap((b) => (b.type === "text" ? [b.text] : []))
          .join("")
          .trim();
        turns.push({ role: "assistant", content: response.content });
      }
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.APIConnectionError) {
        answer = "Thanks, got your message. I'm having trouble right now; the landlord will follow up shortly.";
      } else {
        throw err;
      }
    }
    // Keep the last 10 turns, starting on a user turn.
    while (turns.length > 10 || (turns.length > 0 && turns[0]?.role !== "user")) turns.shift();
    this.history.set(from, turns);
    return answer || "Thanks, got your message.";
  }
}
