import type { LlmClient } from "../llm";
import type { ModelProvider, ProviderRequest, ProviderResponse } from "./types";

/**
 * Deterministic provider for tests, CI, local demos and evaluation dry runs.
 * Responses are scripted per operation id (matched by a marker in the
 * system prompt) or produced by a function. It costs nothing.
 */
export class FakeProvider implements ModelProvider {
  readonly id = "fake";
  readonly paid = false;
  readonly calls: ProviderRequest[] = [];
  private queue: ProviderResponse[] = [];

  constructor(private readonly respond?: (req: ProviderRequest) => ProviderResponse | Promise<ProviderResponse>) {}

  /** Queue responses consumed in order before `respond` is used. */
  enqueue(...responses: ProviderResponse[]): this {
    this.queue.push(...responses);
    return this;
  }

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    this.calls.push(req);
    const next = this.queue.shift();
    if (next) return next;
    if (this.respond) return this.respond(req);
    return { kind: "error", transient: false, message: "FakeProvider has no scripted response" };
  }

  static json(value: unknown, usage = { inputTokens: 100, outputTokens: 50 }): ProviderResponse {
    return { kind: "ok", text: JSON.stringify(value), modelId: "fake-model", usage: { ...usage, estimated: false } };
  }
}

/**
 * Adapter over the existing LlmClient (AnthropicLlm, in llm.ts), so the
 * gateway reuses the one place that calls the provider SDK. It does not
 * change llm.ts or any agent entry point. LlmClient reports no token usage,
 * so usage is estimated conservatively (4 characters per token) and marked
 * as estimated. Constructed only when policy allows a paid provider.
 */
export class LlmClientProvider implements ModelProvider {
  readonly paid = true;
  constructor(
    readonly id: string,
    private readonly client: LlmClient,
  ) {}

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<ProviderResponse>((resolve) => {
      timer = setTimeout(() => resolve({ kind: "error", transient: true, message: "timeout" }), req.timeoutMs);
    });
    try {
      const call = this.client
        .complete({ model: req.model, system: req.system, messages: [{ role: "user", content: req.user }], maxTokens: req.maxTokens, jsonSchema: req.jsonSchema })
        .then((r): ProviderResponse => {
          if (r.refused) return { kind: "refused", modelId: req.model };
          if (r.truncated) return { kind: "error", transient: false, message: "output truncated at the token limit" };
          return { kind: "ok", text: r.text, modelId: req.model, usage: { inputTokens: Math.ceil((req.system.length + req.user.length) / 4), outputTokens: Math.ceil(r.text.length / 4), estimated: true } };
        })
        .catch((e: unknown): ProviderResponse => {
          const status = (e as { status?: number }).status;
          const transient = status === undefined || status === 408 || status === 409 || status === 429 || status >= 500;
          return { kind: "error", transient, message: status ? `provider status ${status}` : "provider request failed" };
        });
      return await Promise.race([call, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
