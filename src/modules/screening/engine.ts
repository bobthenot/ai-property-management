import { factsRead, type CriteriaSet, type Criterion } from "./criteria";

/**
 * The screening rules engine (plan 13). Pure code, no I/O, no model.
 * Same confirmed facts + same criteria version = same results, every time.
 * It recommends; the owner decides (decision.ts).
 */

export type FactValue = number | boolean | string[];

export interface Fact {
  value: FactValue;
  /** Only confirmed facts are scored; a draft (model-extracted, unchecked) counts as missing. */
  status: "draft" | "confirmed";
}

export type Facts = Record<string, Fact>;

export const RESULTS = ["pass", "fail", "needs_review", "not_applicable"] as const;
export type CriterionOutcome = (typeof RESULTS)[number];

export interface CriterionResult {
  key: string;
  label: string;
  result: CriterionOutcome;
  /** Stable code for notices and reason codes. */
  explanation: string;
  /** The confirmed inputs the result rests on. */
  inputs: Record<string, FactValue>;
  onFail: Criterion["onFail"];
}

export const RECOMMENDATIONS = ["approve", "approve_with_conditions", "deny", "hold"] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];

export interface Evaluation {
  results: CriterionResult[];
  recommendation: Recommendation;
}

/**
 * Keeps only the facts the set reads. Anything else (names, free text,
 * anything a reader extracted by mistake) never reaches the engine.
 */
export function redactFacts(set: CriteriaSet, facts: Facts): Facts {
  const out: Facts = {};
  for (const name of factsRead(set)) if (facts[name]) out[name] = facts[name];
  return out;
}

function confirmed(facts: Facts, name: string): FactValue | undefined {
  const f = facts[name];
  return f && f.status === "confirmed" ? f.value : undefined;
}

const num = (v: FactValue | undefined): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Whole-day date arithmetic on YYYY-MM-DD strings. */
function yearsBefore(asOf: string, years: number): string {
  const [y, m, d] = asOf.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y - years, m - 1, d));
  return date.toISOString().slice(0, 10);
}

function evaluateOne(c: Criterion, facts: Facts, asOf: string): CriterionResult {
  const base = { key: c.key, label: c.label, onFail: c.onFail };
  const missing = (names: string[]): CriterionResult => ({ ...base, result: "needs_review", explanation: `missing_${names.join("_and_")}`, inputs: {} });
  switch (c.kind) {
    case "income_multiple": {
      const income = num(confirmed(facts, "household_monthly_income"));
      const rent = num(confirmed(facts, "monthly_rent"));
      if (income === undefined || rent === undefined) return missing(["household_monthly_income", "monthly_rent"].filter((n) => num(confirmed(facts, n)) === undefined));
      if (rent <= 0) return { ...base, result: "not_applicable", explanation: "no_rent", inputs: { monthly_rent: rent } };
      // Compare in cents to avoid float edges: exactly 3x passes.
      const pass = Math.round(income * 100) >= Math.round(rent * c.multiple * 100);
      return { ...base, result: pass ? "pass" : "fail", explanation: pass ? "income_meets_multiple" : "income_below_multiple", inputs: { household_monthly_income: income, monthly_rent: rent } };
    }
    case "rental_history_months": {
      const months = num(confirmed(facts, "rental_history_months"));
      if (months === undefined) return missing(["rental_history_months"]);
      const pass = months >= c.min;
      return { ...base, result: pass ? "pass" : "fail", explanation: pass ? "rental_history_enough" : "rental_history_short", inputs: { rental_history_months: months } };
    }
    case "no_eviction_orders": {
      const v = confirmed(facts, "eviction_order_dates");
      if (!Array.isArray(v)) return missing(["eviction_order_dates"]);
      const since = yearsBefore(asOf, c.withinYears);
      const within = v.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d > since && d <= asOf);
      const pass = within.length === 0;
      return { ...base, result: pass ? "pass" : "fail", explanation: pass ? "no_eviction_orders_in_lookback" : "eviction_order_in_lookback", inputs: { eviction_order_dates: within } };
    }
    case "references": {
      const n = num(confirmed(facts, "positive_references"));
      if (n === undefined) return missing(["positive_references"]);
      const pass = n >= c.minPositive;
      return { ...base, result: pass ? "pass" : "fail", explanation: pass ? "references_enough" : "references_too_few", inputs: { positive_references: n } };
    }
    case "max_occupants": {
      const n = num(confirmed(facts, "occupants"));
      if (n === undefined) return missing(["occupants"]);
      const pass = n <= c.max;
      return { ...base, result: pass ? "pass" : "fail", explanation: pass ? "occupants_within_limit" : "occupants_over_limit", inputs: { occupants: n } };
    }
    case "fact_number": {
      const n = num(confirmed(facts, c.fact));
      if (n === undefined) return missing([c.fact]);
      const pass = c.op === ">=" ? n >= c.value : c.op === "<=" ? n <= c.value : n === c.value;
      return { ...base, result: pass ? "pass" : "fail", explanation: pass ? `${c.key}_met` : `${c.key}_not_met`, inputs: { [c.fact]: n } };
    }
    case "fact_yes_no": {
      const v = confirmed(facts, c.fact);
      if (typeof v !== "boolean") return missing([c.fact]);
      const pass = v === c.passIf;
      return { ...base, result: pass ? "pass" : "fail", explanation: pass ? `${c.key}_met` : `${c.key}_not_met`, inputs: { [c.fact]: v } };
    }
  }
}

/**
 * The fixed mapping from results to a recommendation:
 *  - any needs_review, or a failed "review" criterion -> hold (a person looks);
 *  - any failed "deny" criterion -> deny;
 *  - only "conditions" failures -> approve_with_conditions;
 *  - otherwise approve.
 */
export function recommend(results: CriterionResult[]): Recommendation {
  const failed = results.filter((r) => r.result === "fail");
  if (results.some((r) => r.result === "needs_review") || failed.some((r) => r.onFail === "review")) return "hold";
  if (failed.some((r) => r.onFail === "deny")) return "deny";
  if (failed.length) return "approve_with_conditions";
  return "approve";
}

/** Scores one application. `asOf` is the decision date (YYYY-MM-DD), so lookbacks are reproducible. */
export function evaluate(set: CriteriaSet, facts: Facts, asOf: string): Evaluation {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error("asOf must be YYYY-MM-DD");
  const scoped = redactFacts(set, facts);
  const results = set.criteria.map((c) => evaluateOne(c, scoped, asOf));
  return { results, recommendation: recommend(results) };
}
