import type { ConditionKind } from "./criteria";
import type { Evaluation, Recommendation } from "./engine";

/**
 * The owner's decision on an application (plan 13, slice 4). The owner
 * decides every application, including ones that pass everything. With no
 * second reviewer, code constrains the choice instead:
 *  - a denial must cite criteria the engine marked failed, or a fixed
 *    non-screening reason;
 *  - conditions come only from the published menu;
 *  - any departure from the recommendation needs a written reason;
 *  - nothing can be decided while an accommodation request is open.
 */

export const OUTCOMES = ["approve", "approve_with_conditions", "deny"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Reasons that are not about the applicant's screening. */
export const NON_SCREENING_REASONS = ["home_no_longer_available", "applicant_withdrew", "another_applicant_accepted_first"] as const;
export type NonScreeningReason = (typeof NON_SCREENING_REASONS)[number];

export interface DecisionInput {
  outcome: Outcome;
  /** Keys of failed criteria the decision rests on (deny / conditions). */
  reasonKeys: string[];
  nonScreeningReason?: NonScreeningReason;
  conditions?: ConditionKind[];
  /** Required when the outcome differs from the recommendation. */
  departureReason?: string;
}

export type DecisionCheck = { ok: true; departure: boolean } | { ok: false; error: string };

const MAP: Record<Recommendation, Outcome | null> = {
  approve: "approve",
  approve_with_conditions: "approve_with_conditions",
  deny: "deny",
  hold: null,
};

export function checkDecision(
  evaluation: Evaluation,
  input: DecisionInput,
  ctx: { offeredConditions: ConditionKind[]; accommodationOpen: boolean },
): DecisionCheck {
  if (ctx.accommodationOpen) return { ok: false, error: "accommodation_request_open" };
  if (!OUTCOMES.includes(input.outcome)) return { ok: false, error: "unknown_outcome" };
  const failed = new Set(evaluation.results.filter((r) => r.result === "fail").map((r) => r.key));
  const pending = evaluation.results.some((r) => r.result === "needs_review");
  for (const k of input.reasonKeys) if (!failed.has(k)) return { ok: false, error: "reason_not_a_failed_criterion" };

  if (input.outcome === "deny") {
    if (input.nonScreeningReason) {
      if (!NON_SCREENING_REASONS.includes(input.nonScreeningReason)) return { ok: false, error: "unknown_non_screening_reason" };
    } else if (!input.reasonKeys.length) {
      return { ok: false, error: "denial_needs_failed_criterion" };
    }
  }
  if (input.outcome === "approve_with_conditions") {
    const conds = input.conditions ?? [];
    if (!conds.length) return { ok: false, error: "conditions_required" };
    if (conds.some((c) => !ctx.offeredConditions.includes(c))) return { ok: false, error: "condition_not_offered" };
  } else if (input.conditions?.length) {
    return { ok: false, error: "conditions_only_with_conditional_approval" };
  }
  // A decision while facts are still missing is allowed only to deny for a
  // non-screening reason; otherwise confirm the facts first.
  if (pending && !(input.outcome === "deny" && input.nonScreeningReason)) return { ok: false, error: "facts_need_review" };

  const expected = MAP[evaluation.recommendation];
  const departure = expected !== null && expected !== input.outcome && !input.nonScreeningReason;
  const reason = input.departureReason?.trim() ?? "";
  if ((departure || evaluation.recommendation === "hold") && !input.nonScreeningReason && reason.length < 10) {
    return { ok: false, error: "departure_reason_required" };
  }
  if (reason.length > 1000) return { ok: false, error: "departure_reason_too_long" };
  return { ok: true, departure: departure || evaluation.recommendation === "hold" };
}

/**
 * A model-written packet summary may only restate the engine. Every number
 * in it must be one of the engine's inputs or criterion thresholds, and it
 * may not use a verdict word that contradicts the recommendation. Returns
 * the problems; empty = the summary may be shown.
 */
export function checkSummary(summary: string, evaluation: Evaluation, allowedNumbers: number[]): string[] {
  const problems: string[] = [];
  const allowed = new Set<string>();
  const add = (n: number) => {
    allowed.add(String(n));
    allowed.add(n.toFixed(2));
    allowed.add(Math.round(n).toString());
  };
  for (const n of allowedNumbers) add(n);
  for (const r of evaluation.results) for (const v of Object.values(r.inputs)) if (typeof v === "number") add(v);
  for (const m of summary.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const raw = m[0].replace(/,/g, "");
    if (!allowed.has(raw) && !allowed.has(Number(raw).toString())) problems.push(`number ${m[0]} is not in the engine's output`);
  }
  const lower = summary.toLowerCase();
  const says = (w: RegExp) => w.test(lower);
  if (evaluation.recommendation !== "deny" && says(/\b(deny|denied|reject|rejected|decline)\b/)) problems.push("says deny, but the engine did not recommend it");
  if (evaluation.recommendation !== "approve" && evaluation.recommendation !== "approve_with_conditions" && says(/\b(approve|approved|accept)\b/)) problems.push("says approve, but the engine did not recommend it");
  if (says(/\b(score|rank|ranked|best|worst|risky|trustworthy)\b/)) problems.push("ranks or judges the applicant");
  return problems;
}
