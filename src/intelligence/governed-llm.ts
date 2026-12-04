import { call, type AgentClient } from "../integrations/supabase/agent-db.js";
import type { LlmClient, LlmRequest, LlmResult } from "./llm.js";
import { costMicros, policyFromEnv, type ModelPrice } from "./model-gateway/policy.js";

/**
 * The one enforced path to a paid model (Phase 2, Package E). Every agent
 * builds its LlmClient through governedLlm(), so policy, durable budget,
 * timeout and usage accounting apply to all of them without changing the
 * agents:
 *
 *   price configured for the model?            no  -> refused
 *   agent_reserve_model_budget(worst case)       refused without an
 *                                                authorised budget, above the
 *                                                per-request limit, or past
 *                                                today's limit (row-locked)
 *   call with a timeout
 *   agent_settle_model_budget(worst case)        the response does not report
 *                                                usage, so the worst case is
 *                                                recorded
 *
 * The worst case covers images, PDF pages, cache writes, hidden thinking
 * (the whole maxTokens) and the most expensive configured model (fallbacks).
 * No budget exists by default, so nothing here can spend money until a
 * founder authorises one (scripts/admin.ts).
 */

export class ModelBudgetError extends Error {
  override name = "ModelBudgetError";
}

export interface GovernedOptions {
  db: AgentClient;
  operation: string;
  budgetId: string;
  prices: Record<string, ModelPrice>;
  timeoutMs: number;
  log?: (...parts: unknown[]) => void;
}

const IMAGE_TOKENS = 1_600;
/** A scanned or image-heavy PDF page can bill ~3k tokens; budget for one per 20 KB of decoded bytes. */
const PDF_TOKENS_PER_KB = 150;
const CACHE_WRITE = 1.25;

/** Worst-case input tokens: text at 3 chars/token, images and PDFs generously, documents as cache writes. */
function inputTokensUpperBound(req: LlmRequest): number {
  const text = req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0);
  let docs = 0;
  for (const d of req.documents ?? []) {
    docs += d.kind === "text" ? d.data.length / 3 : ((d.data.length * 0.75) / 1024) * PDF_TOKENS_PER_KB;
  }
  return Math.ceil(text / 3 + docs * CACHE_WRITE + (req.images?.length ?? 0) * IMAGE_TOKENS);
}

export class GovernedLlm implements LlmClient {
  constructor(
    private readonly inner: LlmClient,
    private readonly opts: GovernedOptions,
  ) {}

  async complete(req: LlmRequest): Promise<LlmResult> {
    if (!this.opts.prices[req.model]) throw new ModelBudgetError(`budget_not_authorized: no price is configured for ${req.model}`);
    // Server-side fallbacks may bill another model: price at the most expensive configured one.
    const price = Object.values(this.opts.prices).reduce((hi, p) => (costMicros(p, { inputTokens: 1e6, outputTokens: 1e6 }) > costMicros(hi, { inputTokens: 1e6, outputTokens: 1e6 }) ? p : hi));
    // Output includes hidden thinking, so the reservation assumes the whole maxTokens.
    const worst = Math.max(1, costMicros(price, { inputTokens: inputTokensUpperBound(req), outputTokens: req.maxTokens ?? 1024 }));
    let reservation: string;
    try {
      reservation = String(await call(this.opts.db, "agent_reserve_model_budget", { p_budget_id: this.opts.budgetId, p_operation: this.opts.operation, p_model: req.model, p_estimate_micros: worst }));
    } catch (err) {
      throw new ModelBudgetError(String(err instanceof Error ? err.message : err));
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: LlmResult;
    try {
      result = await Promise.race([
        this.inner.complete(req),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("model_timeout")), this.opts.timeoutMs);
        }),
      ]);
    } catch (err) {
      // The call may have been billed (a timeout does not cancel the request).
      await this.settle(reservation, worst);
      throw err;
    } finally {
      clearTimeout(timer);
    }
    // The response does not report usage (thinking tokens are invisible in the
    // text), so the ledger records the reserved worst case: spend is never
    // under-counted. Replace with the provider's usage when llm.ts exposes it.
    await this.settle(reservation, worst);
    this.opts.log?.("model", this.opts.operation, req.model, `<= ${worst} micro-USD (worst case recorded)`);
    return result;
  }

  /** A failed settle must not discard a paid answer; the reservation still counts against today's limit. */
  private async settle(reservation: string, micros: number): Promise<void> {
    try {
      await call(this.opts.db, "agent_settle_model_budget", { p_reservation_id: reservation, p_actual_micros: micros });
    } catch (err) {
      this.opts.log?.("model budget settle failed (reservation stays counted)", reservation, err instanceof Error ? err.message : String(err));
    }
  }
}

/** Builds the governed client from the environment (MODEL_GATEWAY_PRICES_JSON, MODEL_BUDGET_ID). */
export function governedLlm(inner: LlmClient, db: AgentClient, operation: string, env: Record<string, string | undefined> = process.env): GovernedLlm {
  const policy = policyFromEnv({ ...env, APP_ENV: env.APP_ENV ?? "local" });
  return new GovernedLlm(inner, {
    db,
    operation,
    budgetId: env.MODEL_BUDGET_ID ?? "default",
    prices: policy.prices,
    // Long streamed extractions (32k output tokens) can take several minutes.
    timeoutMs: Number(env.MODEL_TIMEOUT_MS ?? 900_000),
    log: (...parts) => console.info(...parts),
  });
}
