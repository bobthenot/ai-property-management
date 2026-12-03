import Anthropic from "@anthropic-ai/sdk";

/**
 * The one place the test line calls Claude. Agents depend on the LlmClient
 * interface so tests can use a fake.
 */

export interface LlmRequest {
  model: string;
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  maxTokens?: number;
  /** When set, the reply must be JSON matching this schema. */
  jsonSchema?: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
}

export type LlmResult = { refused: false; text: string } | { refused: true };

export interface LlmClient {
  complete(req: LlmRequest): Promise<LlmResult>;
}

// Server-side refusal fallbacks exist only on these model families.
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5|mythos-5)/;
// Older models that reject the effort setting.
const NO_EFFORT_MODELS = /^claude-(haiku-4|sonnet-4-5|3)/;

export class AnthropicLlm implements LlmClient {
  constructor(private readonly client: Anthropic = new Anthropic()) {}

  async complete(req: LlmRequest): Promise<LlmResult> {
    const outputConfig: Record<string, unknown> = {};
    if (req.effort && !NO_EFFORT_MODELS.test(req.model)) outputConfig.effort = req.effort;
    if (req.jsonSchema) outputConfig.format = { type: "json_schema", schema: req.jsonSchema };

    const params = {
      model: req.model,
      max_tokens: req.maxTokens ?? 1024,
      system: req.system,
      messages: req.messages,
      ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
    };

    const response = FALLBACK_MODELS.test(req.model)
      ? await this.client.beta.messages.create({
          ...(params as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming),
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        })
      : await this.client.messages.create(params as Anthropic.Messages.MessageCreateParamsNonStreaming);

    if (response.stop_reason === "refusal") return { refused: true };
    const text = (response.content as { type: string; text?: string }[])
      .flatMap((b) => (b.type === "text" && b.text ? [b.text] : []))
      .join("")
      .trim();
    return { refused: false, text };
  }
}
