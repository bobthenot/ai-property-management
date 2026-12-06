/**
 * Where and how much the gateway may call a model. Fails closed.
 *
 *   preview  → disabled (no backend, no keys).
 *   staging  → disabled until a reviewed decision enables it.
 *   ci       → fake provider only.
 *   local    → fake by default; a paid provider only with an explicit
 *              budget AND a configured price for every model it may use.
 *
 * Prices are configuration, not constants asserted here: whoever authorises
 * a budget supplies current prices from the provider's price list.
 */

export type ProviderChoice = "none" | "fake" | "anthropic";

export interface ModelPrice {
  inputMicrosPerMTok: number;
  outputMicrosPerMTok: number;
  /** Prompt-cache writes; default 1.25 x input. */
  cacheWriteMicrosPerMTok?: number;
  /** Prompt-cache reads; default 0.1 x input (an upper bound for current models). */
  cacheReadMicrosPerMTok?: number;
}

export interface GatewayPolicy {
  appEnv: "local" | "ci" | "preview" | "staging";
  provider: ProviderChoice;
  models: { small: string; large: string };
  prices: Record<string, ModelPrice>;
  /** Null = no paid calls authorised. Micro-USD. */
  budget: { dailyLimitMicros: number; perRequestLimitMicros: number } | null;
  maxAttempts: number;
}

export type PolicyDecision = { allowed: true } | { allowed: false; reason: "no_provider_configured" | "disabled_in_environment" | "budget_not_authorized" };

export function decide(policy: GatewayPolicy, provider: { paid: boolean } | null, model: string): PolicyDecision {
  if (policy.appEnv === "preview" || policy.appEnv === "staging") return { allowed: false, reason: "disabled_in_environment" };
  if (!provider || policy.provider === "none") return { allowed: false, reason: "no_provider_configured" };
  if (provider.paid) {
    if (policy.appEnv !== "local") return { allowed: false, reason: "disabled_in_environment" };
    if (!policy.budget || policy.budget.dailyLimitMicros <= 0 || !policy.prices[model]) return { allowed: false, reason: "budget_not_authorized" };
  }
  return { allowed: true };
}

export function costMicros(price: ModelPrice | undefined, usage: { inputTokens: number; outputTokens: number }): number {
  if (!price) return 0;
  return Math.ceil((usage.inputTokens * price.inputMicrosPerMTok + usage.outputTokens * price.outputMicrosPerMTok) / 1_000_000);
}

/** Reads policy from environment variables; anything missing or malformed means "no paid calls". */
export function policyFromEnv(env: Record<string, string | undefined>): GatewayPolicy {
  const appEnv = (["local", "ci", "preview", "staging"] as const).find((e) => e === env.APP_ENV) ?? "preview";
  const provider = (["none", "fake", "anthropic"] as const).find((p) => p === env.MODEL_GATEWAY_PROVIDER) ?? "none";
  const usd = (v: string | undefined) => (v && /^\d+(\.\d{1,6})?$/.test(v) ? Math.round(Number(v) * 1_000_000) : null);
  const daily = usd(env.MODEL_GATEWAY_DAILY_BUDGET_USD);
  const perRequest = usd(env.MODEL_GATEWAY_PER_REQUEST_LIMIT_USD);
  let prices: Record<string, ModelPrice> = {};
  try {
    const parsed = JSON.parse(env.MODEL_GATEWAY_PRICES_JSON ?? "{}") as Record<string, { inputUsdPerMTok?: unknown; outputUsdPerMTok?: unknown }>;
    prices = Object.fromEntries(
      Object.entries(parsed).flatMap(([model, p]) =>
        typeof p?.inputUsdPerMTok === "number" && typeof p.outputUsdPerMTok === "number" ? [[model, { inputMicrosPerMTok: Math.round(p.inputUsdPerMTok * 1e6), outputMicrosPerMTok: Math.round(p.outputUsdPerMTok * 1e6) }]] : [],
      ),
    );
  } catch {
    prices = {};
  }
  return {
    appEnv,
    provider: appEnv === "ci" && provider === "anthropic" ? "fake" : provider,
    models: { small: env.MODEL_GATEWAY_SMALL_MODEL ?? "", large: env.MODEL_GATEWAY_LARGE_MODEL ?? "" },
    prices,
    budget: daily && perRequest ? { dailyLimitMicros: daily, perRequestLimitMicros: perRequest } : null,
    maxAttempts: 3,
  };
}

/** Records spend; the in-memory ledger is for tests and single local processes. */
export interface CostLedger {
  spentMicros(day: string): number;
  record(day: string, micros: number): void;
}

export class InMemoryCostLedger implements CostLedger {
  private byDay = new Map<string, number>();
  spentMicros(day: string): number {
    return this.byDay.get(day) ?? 0;
  }
  record(day: string, micros: number): void {
    this.byDay.set(day, this.spentMicros(day) + micros);
  }
}
