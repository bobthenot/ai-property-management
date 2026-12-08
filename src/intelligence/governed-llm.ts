import { call, type AgentClient } from "../integrations/supabase/agent-db.js";
import type { LlmCallOptions, LlmClient, LlmRequest, LlmResult } from "./llm.js";
import type { ModelPrice } from "./model-gateway/policy.js";
import { DEFAULT_MODEL_PRICES, usageCostMicros } from "./model-prices.js";

/**
 * The one enforced path to a paid model. Every agent builds its LlmClient
 * through governedLlm(), so these apply to all of them:
 *
 *   environment allowed (local, staging)?    no -> refused
 *   price known for the model?               no -> refused
 *   agent_reserve_model_budget(worst case)   refused without an authorised
 *                                            budget, above the per-request,
 *                                            daily or total limit (row-locked)
 *   call, cancelled at the timeout
 *   agent_settle_model_budget(actual cost)   from the provider's usage; the
 *                                            worst case when usage is unknown
 *
 * No budget exists by default; only the database owner can create one
 * (npm run admin -- model-budget, which needs the database password).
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

/** Worst-case input: text at 3 chars/token, images and PDFs generously; documents are cache writes. */
function inputUpperBound(req: LlmRequest): { inputTokens: number; cacheWriteTokens: number } {
  const text = req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0);
  let docs = 0;
  for (const d of req.documents ?? []) {
    docs += d.kind === "text" ? d.data.length / 3 : ((d.data.length * 0.75) / 1024) * PDF_TOKENS_PER_KB;
  }
  return { inputTokens: Math.ceil(text / 3 + (req.images?.length ?? 0) * IMAGE_TOKENS), cacheWriteTokens: Math.ceil(docs) };
}

const unitCost = (p: ModelPrice) => usageCostMicros(p, { inputTokens: 1e6, outputTokens: 1e6 });
const costliest = (prices: Record<string, ModelPrice>) => Object.values(prices).reduce((hi, p) => (unitCost(p) > unitCost(hi) ? p : hi));

export class GovernedLlm implements LlmClient {
  constructor(
    private readonly inner: LlmClient,
    private readonly opts: GovernedOptions,
  ) {}

  async complete(req: LlmRequest, callOpts: LlmCallOptions = {}): Promise<LlmResult> {
    if (!this.opts.prices[req.model]) throw new ModelBudgetError(`budget_not_authorized: no price is configured for ${req.model}`);
    // Server-side fallbacks may bill another model: reserve at the costliest known price.
    // Output includes hidden thinking, so the reservation assumes the whole maxTokens.
    const worst = Math.max(1, usageCostMicros(costliest(this.opts.prices), { ...inputUpperBound(req), outputTokens: req.maxTokens ?? 1024 }));
    let reservation: string;
    try {
      reservation = String(await call(this.opts.db, "agent_reserve_model_budget", { p_budget_id: this.opts.budgetId, p_operation: this.opts.operation, p_model: req.model, p_estimate_micros: worst }));
    } catch (err) {
      throw new ModelBudgetError(String(err instanceof Error ? err.message : err));
    }

    // The timeout cancels the HTTP request itself; so does a caller's signal.
    const controller = new AbortController();
    const timeout = new Error("model_timeout");
    const timer = setTimeout(() => controller.abort(timeout), this.opts.timeoutMs);
    const onAbort = () => controller.abort(callOpts.signal?.reason);
    callOpts.signal?.addEventListener("abort", onAbort, { once: true });
    let result: LlmResult;
    try {
      result = await this.inner.complete(req, { signal: controller.signal });
    } catch (err) {
      // A cancelled or failed call may still have been billed in part.
      await this.settle(reservation, worst);
      throw controller.signal.reason === timeout ? timeout : err;
    } finally {
      clearTimeout(timer);
      callOpts.signal?.removeEventListener("abort", onAbort);
    }

    let actual = worst;
    if (result.usage) {
      const u = result.usage;
      const own = this.opts.prices[u.model];
      actual = usageCostMicros(!u.fellBack && own ? own : costliest(this.opts.prices), u);
    }
    if (actual > worst) this.opts.log?.("model spend above its reservation", this.opts.operation, `${actual} > ${worst} micro-USD`);
    await this.settle(reservation, actual);
    this.opts.log?.("model", this.opts.operation, result.usage?.model ?? req.model, `${actual} micro-USD${result.usage ? "" : " (worst case; usage not reported)"}`);
    return result;
  }

  /** A failed settle must not discard a paid answer; the reservation still counts against the limits. */
  private async settle(reservation: string, micros: number): Promise<void> {
    try {
      await call(this.opts.db, "agent_settle_model_budget", { p_reservation_id: reservation, p_actual_micros: micros });
    } catch (err) {
      this.opts.log?.("model budget settle failed (reservation stays counted)", reservation, err instanceof Error ? err.message : String(err));
    }
  }
}

/** Environments where paid calls may run (with an authorised budget). Production and previews stay off until go-live. */
const SPEND_ENVIRONMENTS = new Set(["local", "staging"]);

/** Parses MODEL_GATEWAY_PRICES_JSON ({"model": {"inputUsdPerMTok": 4, "outputUsdPerMTok": 20}}); unset means the list prices. */
export function pricesFromEnv(json: string | undefined): Record<string, ModelPrice> {
  if (!json) return DEFAULT_MODEL_PRICES;
  const parsed = JSON.parse(json) as Record<string, { inputUsdPerMTok?: unknown; outputUsdPerMTok?: unknown }>;
  return Object.fromEntries(
    Object.entries(parsed).flatMap(([model, p]) =>
      typeof p?.inputUsdPerMTok === "number" && typeof p.outputUsdPerMTok === "number" ? [[model, { inputMicrosPerMTok: Math.round(p.inputUsdPerMTok * 1e6), outputMicrosPerMTok: Math.round(p.outputUsdPerMTok * 1e6) }]] : [],
    ),
  );
}

/** Texting must answer fast: a hung call holds up that tenant's later texts (audit M9). */
export const TEXTING_TIMEOUT_MS = 25_000;

/**
 * Builds the governed client from the environment (APP_ENV, MODEL_BUDGET_ID,
 * MODEL_GATEWAY_PRICES_JSON, and the timeout). Lease extraction uses
 * MODEL_TIMEOUT_MS (default 15 minutes); texting passes `{ texting: true }`
 * and uses SMS_MODEL_TIMEOUT_MS (default 25 seconds) instead.
 */
export function governedLlm(
  inner: LlmClient,
  db: AgentClient,
  operation: string,
  env: Record<string, string | undefined> = process.env,
  opts: { texting?: boolean } = {},
): LlmClient {
  // Fails closed: APP_ENV must say local or staging explicitly.
  const appEnv = env.APP_ENV;
  if (!appEnv || !SPEND_ENVIRONMENTS.has(appEnv)) {
    return {
      complete: async () => {
        throw new ModelBudgetError(`disabled_in_environment: paid model calls need APP_ENV=local or staging (it is ${appEnv ?? "unset"})`);
      },
    };
  }
  return new GovernedLlm(inner, {
    db,
    operation,
    budgetId: env.MODEL_BUDGET_ID ?? "default",
    prices: pricesFromEnv(env.MODEL_GATEWAY_PRICES_JSON),
    // Long streamed extractions (32k output tokens) can take several minutes;
    // a text reply must not.
    timeoutMs: opts.texting ? Number(env.SMS_MODEL_TIMEOUT_MS ?? TEXTING_TIMEOUT_MS) : Number(env.MODEL_TIMEOUT_MS ?? 900_000),
    log: (...parts) => console.info(...parts),
  });
}
