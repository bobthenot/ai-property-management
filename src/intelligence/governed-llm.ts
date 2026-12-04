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
 *   agent_settle_model_budget(estimated cost)    released if nothing was used
 *
 * Usage is estimated from characters (the SDK response used here does not
 * report tokens) and marked as such in the log; the estimate errs high.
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

const chars = (req: LlmRequest) =>
  req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0) + (req.documents ?? []).reduce((n, d) => n + (d.kind === "text" ? d.data.length : d.data.length * 0.75), 0);

export class GovernedLlm implements LlmClient {
  constructor(
    private readonly inner: LlmClient,
    private readonly opts: GovernedOptions,
  ) {}

  async complete(req: LlmRequest): Promise<LlmResult> {
    const price = this.opts.prices[req.model];
    if (!price) throw new ModelBudgetError(`budget_not_authorized: no price is configured for ${req.model}`);
    const inputTokens = Math.ceil(chars(req) / 3);
    const worst = Math.max(1, costMicros(price, { inputTokens, outputTokens: req.maxTokens ?? 1024 }));
    let reservation: string;
    try {
      reservation = String(await call(this.opts.db, "agent_reserve_model_budget", { p_budget_id: this.opts.budgetId, p_operation: this.opts.operation, p_model: req.model, p_estimate_micros: worst }));
    } catch (err) {
      throw new ModelBudgetError(String(err instanceof Error ? err.message : err));
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        this.inner.complete(req),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("model_timeout")), this.opts.timeoutMs);
        }),
      ]);
      const outputTokens = result.refused ? 0 : Math.ceil(result.text.length / 4);
      const actual = costMicros(price, { inputTokens: Math.ceil(chars(req) / 4), outputTokens });
      await call(this.opts.db, "agent_settle_model_budget", { p_reservation_id: reservation, p_actual_micros: Math.min(actual, worst) });
      this.opts.log?.("model", this.opts.operation, req.model, `~${actual} micro-USD (estimated)`);
      return result;
    } catch (err) {
      // The call may have been billed: settle at the reserved worst case.
      await call(this.opts.db, "agent_settle_model_budget", { p_reservation_id: reservation, p_actual_micros: worst }).catch(() => undefined);
      throw err;
    } finally {
      clearTimeout(timer);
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
    timeoutMs: Number(env.MODEL_TIMEOUT_MS ?? 180_000),
    log: (...parts) => console.info(...parts),
  });
}
