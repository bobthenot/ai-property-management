/**
 * Applicant screening criteria (plan 13, slice 1).
 *
 * A general screener: no market's rules are built in. Each landlord's criteria
 * set is configured per property (by the owner, or by us when we set a
 * landlord up), published, and then frozen. The rules engine (engine.ts)
 * applies a published set to an application's confirmed facts.
 *
 * What stays fixed for every landlord, in code:
 *  - no criterion may read a protected attribute or a proxy for one;
 *  - every application is scored by the same published version;
 *  - the engine only recommends; the owner decides every application.
 */

/** What happens when a criterion fails. */
export const ON_FAIL = ["deny", "conditions", "review"] as const;
export type OnFail = (typeof ON_FAIL)[number];

/** Conditions an owner may offer instead of a denial (the "conditions menu"). */
export const CONDITION_KINDS = ["guarantor", "extra_deposit", "rent_in_advance", "other"] as const;
export type ConditionKind = (typeof CONDITION_KINDS)[number];

export interface Condition {
  kind: ConditionKind;
  /** Plain words shown to the owner and in the applicant's notice. */
  label: string;
}

/**
 * Criterion kinds. Built-in kinds cover the common checks; `fact_number` and
 * `fact_yes_no` let a landlord's set use any other (non-protected) fact.
 */
export type Criterion =
  | { key: string; label: string; kind: "income_multiple"; multiple: number; onFail: OnFail }
  | { key: string; label: string; kind: "rental_history_months"; min: number; onFail: OnFail }
  | { key: string; label: string; kind: "no_eviction_orders"; withinYears: number; onFail: OnFail }
  | { key: string; label: string; kind: "references"; minPositive: number; onFail: OnFail }
  | { key: string; label: string; kind: "max_occupants"; max: number; onFail: OnFail }
  | { key: string; label: string; kind: "fact_number"; fact: string; op: ">=" | "<=" | "=="; value: number; onFail: OnFail }
  | { key: string; label: string; kind: "fact_yes_no"; fact: string; passIf: boolean; onFail: OnFail };

export type CriterionKind = Criterion["kind"];

export interface CriteriaSet {
  /** Required documents per adult applicant (completeness check only). */
  requiredDocuments: string[];
  criteria: Criterion[];
  /** Offered when a criterion with onFail "conditions" fails. */
  conditions: Condition[];
  /** Free text shown on the published criteria page. */
  notes?: string;
}

/** Facts the built-in kinds read. */
export const BUILT_IN_FACTS = {
  income_multiple: ["household_monthly_income", "monthly_rent"],
  rental_history_months: ["rental_history_months"],
  no_eviction_orders: ["eviction_order_dates"],
  references: ["positive_references"],
  max_occupants: ["occupants"],
} as const;

/**
 * Words that may never appear in a fact name a criterion reads: protected
 * attributes and common proxies. Checked on every custom fact name, so a
 * landlord's set (or a set we write for them) can't score on them.
 */
const PROTECTED_FACT_WORDS = [
  "age", "birth", "dob", "race", "ethnic", "colour", "color", "religio", "faith", "nation", "citizen", "immigra", "visa",
  "sex", "gender", "pregnan", "marital", "married", "family", "child", "kids", "disab", "health", "medical", "illness",
  "orientation", "lgbt", "language", "accent", "name", "surname", "zip", "postcode", "postal", "photo", "voucher",
  "benefit", "welfare", "source_of_income", "income_source", "union", "politic", "criminal", "arrest", "conviction",
] as const;

export function isProtectedFactName(fact: string): boolean {
  const f = fact.toLowerCase();
  return PROTECTED_FACT_WORDS.some((w) => f.split(/[^a-z]+/).some((part) => part.startsWith(w)) || f.includes(w + "_") || f.endsWith("_" + w));
}

export type CriteriaProblem = { key: string | null; problem: string };

const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
const FACT_RE = /^[a-z][a-z0-9_]{0,59}$/;

/** Validates a draft set before it can be published. Empty list = OK. */
export function validateCriteria(set: CriteriaSet): CriteriaProblem[] {
  const out: CriteriaProblem[] = [];
  if (!set.criteria.length) out.push({ key: null, problem: "A criteria set needs at least one criterion." });
  if (set.criteria.length > 30) out.push({ key: null, problem: "At most 30 criteria." });
  const seen = new Set<string>();
  for (const c of set.criteria) {
    if (!KEY_RE.test(c.key)) out.push({ key: c.key, problem: "Key must be lower-case letters, digits or _." });
    if (seen.has(c.key)) out.push({ key: c.key, problem: "Duplicate key." });
    seen.add(c.key);
    if (!c.label.trim() || c.label.length > 200) out.push({ key: c.key, problem: "Label is required (max 200 characters)." });
    if (!ON_FAIL.includes(c.onFail)) out.push({ key: c.key, problem: "Unknown onFail." });
    if (c.onFail === "conditions" && !set.conditions.length) out.push({ key: c.key, problem: "Fails with conditions, but the set offers no conditions." });
    switch (c.kind) {
      case "income_multiple":
        if (!(c.multiple > 0 && c.multiple <= 10)) out.push({ key: c.key, problem: "Income multiple must be between 0 and 10." });
        break;
      case "rental_history_months":
        if (!(Number.isInteger(c.min) && c.min >= 0 && c.min <= 240)) out.push({ key: c.key, problem: "Months must be 0 to 240." });
        break;
      case "no_eviction_orders":
        if (!(Number.isInteger(c.withinYears) && c.withinYears >= 1 && c.withinYears <= 10)) out.push({ key: c.key, problem: "Lookback must be 1 to 10 years." });
        break;
      case "references":
        if (!(Number.isInteger(c.minPositive) && c.minPositive >= 0 && c.minPositive <= 5)) out.push({ key: c.key, problem: "References must be 0 to 5." });
        break;
      case "max_occupants":
        if (!(Number.isInteger(c.max) && c.max >= 1 && c.max <= 30)) out.push({ key: c.key, problem: "Occupants must be 1 to 30." });
        break;
      case "fact_number":
      case "fact_yes_no":
        if (!FACT_RE.test(c.fact)) out.push({ key: c.key, problem: "Fact name must be lower-case letters, digits or _." });
        else if (isProtectedFactName(c.fact)) out.push({ key: c.key, problem: `"${c.fact}" looks like a protected attribute or a proxy for one, so it can't be scored.` });
        if (c.kind === "fact_number" && !Number.isFinite(c.value)) out.push({ key: c.key, problem: "Value must be a number." });
        break;
      default:
        out.push({ key: (c as { key?: string }).key ?? null, problem: "Unknown criterion kind." });
    }
  }
  for (const d of set.requiredDocuments) if (!FACT_RE.test(d)) out.push({ key: null, problem: `Document type "${d}" must be lower-case letters, digits or _.` });
  for (const k of set.conditions) {
    if (!CONDITION_KINDS.includes(k.kind)) out.push({ key: null, problem: "Unknown condition kind." });
    if (!k.label.trim() || k.label.length > 200) out.push({ key: null, problem: "Condition label is required (max 200 characters)." });
  }
  return out;
}

/** Every fact name the set reads. Only these may reach the engine. */
export function factsRead(set: CriteriaSet): string[] {
  const names = new Set<string>();
  for (const c of set.criteria) {
    if (c.kind === "fact_number" || c.kind === "fact_yes_no") names.add(c.fact);
    else for (const f of BUILT_IN_FACTS[c.kind]) names.add(f);
  }
  return [...names].sort();
}

/** A neutral starting set a landlord adjusts; not tied to any market. */
export function starterCriteria(): CriteriaSet {
  return {
    requiredDocuments: ["photo_id", "proof_of_income"],
    criteria: [
      { key: "income", label: "Household income is at least 3 times the rent", kind: "income_multiple", multiple: 3, onFail: "conditions" },
      { key: "references", label: "At least one good reference from a previous landlord or employer", kind: "references", minPositive: 1, onFail: "review" },
      { key: "evictions", label: "No eviction orders in the last 5 years", kind: "no_eviction_orders", withinYears: 5, onFail: "review" },
      { key: "occupants", label: "No more than 2 people living in the home", kind: "max_occupants", max: 2, onFail: "deny" },
    ],
    conditions: [{ kind: "guarantor", label: "A guarantor who meets the income rule" }],
  };
}
