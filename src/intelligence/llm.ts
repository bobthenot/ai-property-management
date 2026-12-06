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
  /**
   * Documents placed before the first user turn, with citations on, so the
   * answer points to the page or passage it came from. Cached between calls.
   * Not combinable with jsonSchema (the API rejects citations with a format).
   */
  documents?: LlmDocument[];
  /** Images (base64) shown with the newest user turn, e.g. a photo the tenant texted. */
  images?: LlmImage[];
}

export interface LlmImage {
  mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  /** Base64. */
  data: string;
}

export interface LlmDocument {
  title: string;
  kind: "pdf" | "text";
  /** Base64 for a PDF, plain text for text. */
  data: string;
}

/** Where a sentence in the answer came from: Sol's evidence model (locator + excerpt). */
export interface Evidence {
  document: string;
  /** "p. 4" for a PDF, "chars 120-260" for text. */
  locator: string;
  excerpt: string;
}

/** One piece of the answer and the passages it cites (none for uncited text). */
export interface Segment {
  text: string;
  evidence: Evidence[];
}

/** What the provider billed for one call (thinking counts as output). */
export interface LlmUsage {
  /** The model that served the reply (a fallback may differ from the request). */
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  /** More than one model ran (server-side fallback). */
  fellBack: boolean;
}

export type LlmResult =
  | { refused: false; text: string; evidence?: Evidence[]; segments?: Segment[]; /** The reply hit maxTokens and is cut off. */ truncated?: boolean; usage?: LlmUsage }
  | { refused: true; usage?: LlmUsage };

export interface LlmCallOptions {
  /** Aborting cancels the HTTP request. */
  signal?: AbortSignal;
}

export interface LlmClient {
  complete(req: LlmRequest, opts?: LlmCallOptions): Promise<LlmResult>;
}

// Server-side refusal fallbacks exist only on these model families.
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5|mythos-5)/;
// Older models that reject the effort setting.
const NO_EFFORT_MODELS = /^claude-(haiku-4|sonnet-4-5|3)/;

export class AnthropicLlm implements LlmClient {
  constructor(private readonly client: Anthropic = new Anthropic()) {}

  async complete(req: LlmRequest, opts: LlmCallOptions = {}): Promise<LlmResult> {
    const requestOptions = opts.signal ? { signal: opts.signal } : undefined;
    const outputConfig: Record<string, unknown> = {};
    if (req.effort && !NO_EFFORT_MODELS.test(req.model)) outputConfig.effort = req.effort;
    if (req.jsonSchema) outputConfig.format = { type: "json_schema", schema: req.jsonSchema };

    if (req.documents?.length && req.jsonSchema) throw new Error("documents and jsonSchema cannot be combined");
    const messages: Anthropic.Messages.MessageParam[] = req.messages.map((m) => ({ role: m.role, content: m.content }));
    if (req.images?.length) {
      const last = messages.map((m) => m.role).lastIndexOf("user");
      const turn = messages[last];
      if (turn && typeof turn.content === "string") {
        turn.content = [
          ...req.images.map((img): Anthropic.Messages.ImageBlockParam => ({
            type: "image",
            source: { type: "base64", media_type: img.mediaType, data: img.data },
          })),
          { type: "text", text: turn.content || "(photo only)" },
        ];
      }
    }
    if (req.documents?.length) {
      const firstUser = messages.findIndex((m) => m.role === "user");
      const docs: Anthropic.Messages.DocumentBlockParam[] = req.documents.map((d, i, all) => ({
        type: "document",
        title: d.title,
        source:
          d.kind === "pdf"
            ? { type: "base64", media_type: "application/pdf", data: d.data }
            : { type: "text", media_type: "text/plain", data: d.data },
        citations: { enabled: true },
        ...(i === all.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
      }));
      const first = messages[firstUser];
      if (first) first.content = [...docs, { type: "text", text: first.content as string }];
    }

    const params = {
      model: req.model,
      max_tokens: req.maxTokens ?? 1024,
      system: req.system,
      messages,
      ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
    };

    // Long outputs (lease extraction) stream, so the SDK doesn't refuse them for running too long.
    const stream = (params.max_tokens as number) > 16000;
    const response = FALLBACK_MODELS.test(req.model)
      ? stream
        ? await this.client.beta.messages
            .stream({
              ...(params as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming),
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
            } as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming, requestOptions)
            .finalMessage()
        : await this.client.beta.messages.create({
            ...(params as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming),
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          }, requestOptions)
      : stream
        ? await this.client.messages.stream(params as Anthropic.Messages.MessageStreamParams, requestOptions).finalMessage()
        : await this.client.messages.create(params as Anthropic.Messages.MessageCreateParamsNonStreaming, requestOptions);

    // Usage is always present on real responses; tolerate fakes without it.
    const u = (response.usage ?? {}) as {
      input_tokens?: number | null;
      output_tokens?: number | null;
      cache_creation_input_tokens?: number | null;
      cache_read_input_tokens?: number | null;
      iterations?: { type?: string; input_tokens?: number | null; output_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }[] | null;
    };
    // With a fallback, each attempt (including one that declined mid-stream)
    // is billed; the per-attempt counts are in usage.iterations. Use the
    // larger of the top-level and summed counts so nothing is under-counted.
    const sum = (k: "input_tokens" | "output_tokens" | "cache_creation_input_tokens" | "cache_read_input_tokens") =>
      Math.max(u[k] ?? 0, (u.iterations ?? []).reduce((n, i) => n + (i[k] ?? 0), 0));
    const usage: LlmUsage = {
      model: response.model ?? req.model,
      inputTokens: sum("input_tokens"),
      outputTokens: sum("output_tokens"),
      cacheWriteTokens: sum("cache_creation_input_tokens"),
      cacheReadTokens: sum("cache_read_input_tokens"),
      fellBack: (u.iterations ?? []).some((i) => i.type === "fallback_message") || (response.model ?? req.model) !== req.model,
    };
    if (response.stop_reason === "refusal") return { refused: true, usage };
    type Block = {
      type: string;
      text?: string;
      citations?: { type: string; cited_text: string; document_title: string | null; start_page_number?: number; end_page_number?: number; start_char_index?: number; end_char_index?: number }[] | null;
    };
    const blocks = response.content as Block[];
    const text = blocks
      .flatMap((b) => (b.type === "text" && b.text ? [b.text] : []))
      .join("")
      .trim();
    const toEvidence = (c: NonNullable<Block["citations"]>[number]): Evidence => ({
      document: c.document_title ?? "document",
      locator:
        c.type === "page_location"
          ? c.start_page_number === (c.end_page_number ?? 0) - 1 || c.end_page_number === undefined
            ? `p. ${c.start_page_number}`
            : `pp. ${c.start_page_number}-${(c.end_page_number ?? 1) - 1}`
          : `chars ${c.start_char_index ?? "?"}-${c.end_char_index ?? "?"}`,
      excerpt: c.cited_text.trim(),
    });
    const segments: Segment[] = blocks.flatMap((b) =>
      b.type === "text" && b.text ? [{ text: b.text, evidence: (b.citations ?? []).map(toEvidence) }] : [],
    );
    const evidence = segments.flatMap((s) => s.evidence);
    return {
      refused: false,
      text,
      ...(evidence.length ? { evidence, segments } : {}),
      ...(response.stop_reason === "max_tokens" ? { truncated: true } : {}),
      usage,
    };
  }
}
