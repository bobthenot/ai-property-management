import type { ExtractedTermLike } from "./review";

/**
 * Extraction evaluation (Priority 1): scores a lease extraction against
 * hand-written gold values for a synthetic document, and checks grounding —
 * every cited excerpt must appear verbatim in the source, and a money value
 * must appear in its own excerpt (catches weekly→monthly conversions).
 * Used for recorded fixtures today and for real model runs once the gateway
 * and an authorised evaluation budget exist.
 */

export type GoldValue = string | number | string[] | { amount_minor: number; currency: string } | null;

export type TermOutcome =
  | "correct"
  | "correctly_absent"
  | "flagged_unclear"
  | "missed"
  | "wrong_value"
  | "hallucinated"
  | "ungrounded"
  | "value_not_in_evidence";

export const CONSEQUENTIAL_TERMS = [
  "tenant_names",
  "premises_address",
  "term_type",
  "lease_start",
  "lease_end",
  "rent_amount",
  "rent_frequency",
  "rent_due_day",
  "security_deposit",
] as const;

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function valuesEqual(a: GoldValue, b: GoldValue): boolean {
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) && Array.isArray(b)) return [...a].map(norm).sort().join("|") === [...b].map(norm).sort().join("|");
  if (typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    return a.amount_minor === b.amount_minor && a.currency === b.currency;
  }
  if (typeof a === "string" && typeof b === "string") return norm(a) === norm(b);
  return a === b;
}

function moneyInExcerpt(value: { amount_minor: number }, excerpts: string[]): boolean {
  const major = value.amount_minor / 100;
  const forms = [major.toFixed(2), String(major), major.toLocaleString("en-AU", { minimumFractionDigits: 2 }), major.toLocaleString("en-AU")];
  const text = excerpts.join(" ").replace(/\s+/g, "");
  return forms.some((f) => text.includes(f.replace(/\s+/g, "")));
}

export interface TermEvaluation {
  key: string;
  outcome: TermOutcome;
  consequential: boolean;
  detail: string | null;
}

export interface EvaluationReport {
  terms: TermEvaluation[];
  counts: Record<TermOutcome, number>;
  /** Consequential terms the extractor got right, as a share of those the document states. */
  consequentialRecall: number;
  /** Zero tolerance: no wrong, invented, ungrounded or unsupported values anywhere. */
  passed: boolean;
}

export function evaluateExtraction(input: { sourceText: string; extracted: ExtractedTermLike[]; gold: Record<string, GoldValue> }): EvaluationReport {
  const source = norm(input.sourceText);
  const byKey = new Map(input.extracted.map((t) => [t.key, t]));
  const terms: TermEvaluation[] = Object.entries(input.gold).map(([key, gold]) => {
    const consequential = (CONSEQUENTIAL_TERMS as readonly string[]).includes(key);
    const t = byKey.get(key);
    const found = t?.status === "found" ? t : null;
    const outcome = ((): [TermOutcome, string | null] => {
      if (found) {
        const missing = found.evidence.find((e) => !source.includes(norm(e.excerpt)));
        if (missing) return ["ungrounded", `excerpt not in source: "${missing.excerpt.slice(0, 60)}"`];
        if (gold === null) return ["hallucinated", "the document does not state this term"];
        if (typeof found.value === "object" && found.value !== null && !Array.isArray(found.value) && !moneyInExcerpt(found.value, found.evidence.map((e) => e.excerpt))) {
          return ["value_not_in_evidence", "the amount does not appear in its cited excerpt"];
        }
        return valuesEqual(found.value as GoldValue, gold) ? ["correct", null] : ["wrong_value", `expected ${JSON.stringify(gold)}, got ${JSON.stringify(found.value)}`];
      }
      if (gold === null) return ["correctly_absent", null];
      if (t?.status === "unclear") return ["flagged_unclear", t.note];
      return ["missed", null];
    })();
    return { key, outcome: outcome[0], consequential, detail: outcome[1] };
  });

  const counts = { correct: 0, correctly_absent: 0, flagged_unclear: 0, missed: 0, wrong_value: 0, hallucinated: 0, ungrounded: 0, value_not_in_evidence: 0 } as Record<TermOutcome, number>;
  for (const t of terms) counts[t.outcome] += 1;
  const stated = terms.filter((t) => t.consequential && input.gold[t.key] !== null);
  const recall = stated.length === 0 ? 1 : stated.filter((t) => t.outcome === "correct").length / stated.length;
  const passed = counts.wrong_value + counts.hallucinated + counts.ungrounded + counts.value_not_in_evidence === 0;
  return { terms, counts, consequentialRecall: Math.round(recall * 1000) / 1000, passed };
}
