import { z } from "zod";

import { WEEKDAYS, type TermEvidence } from "./terms";

/**
 * Onboarding review over an extracted lease (Priority 1).
 *
 * Input is the term list produced by the lease extractor (contract
 * `leaseTermsV1`, src/integrations/contracts/lease-terms.ts in the
 * consolidation stack, PR #18). It is declared here structurally, so this
 * branch does not copy that module; at integration the import switches to the
 * real contract (see docs/platform/tenancy-onboarding.md).
 */

export type ExtractionStatus = "found" | "unclear" | "not_stated";

/** Structural mirror of leaseTermsV1["terms"][number]. */
export interface ExtractedTermLike {
  key: string;
  status: ExtractionStatus;
  value: string | number | string[] | { amount_minor: number; currency: string } | null;
  evidence: { locator: string; excerpt: string }[];
  note: string | null;
}

export type TermNeed = "essential" | "essential_if_fixed" | "recommended" | "optional";

interface TermSpec {
  label: string;
  need: TermNeed;
  kind: "names" | "text" | "fixed_or_periodic" | "date" | "money" | "frequency" | "due_day" | "integer";
  /** Shown to the owner when the term is missing. */
  whyItMatters: string;
}

/** Keys follow leaseTermsV1. What is essential is our domain decision. */
export const ONBOARDING_TERMS: Record<string, TermSpec> = {
  tenant_names: { label: "Tenants", need: "essential", kind: "names", whyItMatters: "Needed to know who the agreement is with." },
  landlord_names: { label: "Landlord", need: "recommended", kind: "names", whyItMatters: "Confirms the agreement is for your property." },
  managing_agent: { label: "Managing agent", need: "optional", kind: "text", whyItMatters: "Only if an agency manages the tenancy." },
  premises_address: { label: "Premises", need: "essential", kind: "text", whyItMatters: "Identifies the property the tenancy belongs to." },
  term_type: { label: "Lease type", need: "essential", kind: "fixed_or_periodic", whyItMatters: "Fixed and periodic agreements end differently." },
  lease_start: { label: "Start date", need: "essential", kind: "date", whyItMatters: "Rent schedules and deadlines start from it." },
  lease_end: { label: "End date", need: "essential_if_fixed", kind: "date", whyItMatters: "Needed to track expiry and renewal of a fixed term." },
  rent_amount: { label: "Rent", need: "essential", kind: "money", whyItMatters: "Needed to generate the rent schedule." },
  rent_frequency: { label: "Rent period", need: "essential", kind: "frequency", whyItMatters: "Weekly, fortnightly or monthly rent is scheduled differently." },
  rent_due_day: { label: "Rent due", need: "essential", kind: "due_day", whyItMatters: "Sets the due date of each rent payment." },
  security_deposit: { label: "Bond", need: "recommended", kind: "money", whyItMatters: "Tracks the bond held and its lodgement." },
  payment_methods: { label: "How rent is paid", need: "optional", kind: "text", whyItMatters: "Helps match incoming payments." },
  grace_period_days: { label: "Grace period (days)", need: "optional", kind: "integer", whyItMatters: "As written; legal limits are checked separately." },
  late_fee: { label: "Late fee", need: "optional", kind: "text", whyItMatters: "As written; not assumed to be lawful." },
};

export type Decision =
  | { kind: "pending" }
  | { kind: "confirmed" }
  | { kind: "edited"; value: ExtractedTermLike["value"]; reason: string }
  | { kind: "entered"; value: ExtractedTermLike["value"] }
  | { kind: "not_applicable" };

export interface ReviewItem {
  key: string;
  label: string;
  need: TermNeed;
  whyItMatters: string;
  extracted: { status: ExtractionStatus; value: ExtractedTermLike["value"]; evidence: TermEvidence[]; note: string | null };
  decision: Decision;
}

export interface OnboardingReview {
  documentId: string;
  extractedAt: string;
  items: ReviewItem[];
}

/** Builds the review list. Every item starts pending: nothing is confirmed on the owner's behalf. */
export function buildReview(input: { documentId: string; extractedAt: string; terms: ExtractedTermLike[] }): OnboardingReview {
  const byKey = new Map(input.terms.map((t) => [t.key, t]));
  const items = Object.entries(ONBOARDING_TERMS).map(([key, spec]) => {
    const t = byKey.get(key);
    return {
      key,
      label: spec.label,
      need: spec.need,
      whyItMatters: spec.whyItMatters,
      extracted: {
        status: t?.status ?? "not_stated",
        value: t?.status === "found" ? t.value : null,
        evidence: (t?.evidence ?? []).map((e) => ({ documentId: input.documentId, locator: e.locator, excerpt: e.excerpt })),
        note: t?.note ?? null,
      },
      decision: { kind: "pending" } as Decision,
    };
  });
  return { documentId: input.documentId, extractedAt: input.extractedAt, items };
}

export type DecisionError =
  | "unknown_term"
  | "nothing_to_confirm"
  | "reason_required"
  | "essential_cannot_be_not_applicable"
  | "invalid_value";

const isoDate = z.iso.date();
const moneyValue = z.object({ amount_minor: z.number().int().positive().max(1_000_000_000), currency: z.string().regex(/^[A-Z]{3}$/) });

/** Validates an owner-supplied value for a term. */
export function validateTermValue(key: string, value: unknown): boolean {
  const spec = ONBOARDING_TERMS[key];
  if (!spec) return false;
  switch (spec.kind) {
    case "names":
      return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string" && v.trim().length > 0 && v.length <= 120);
    case "text":
      return typeof value === "string" && value.trim().length > 0 && value.length <= 500;
    case "fixed_or_periodic":
      return value === "fixed" || value === "periodic";
    case "date":
      return isoDate.safeParse(value).success;
    case "money":
      return moneyValue.safeParse(value).success;
    case "frequency":
      return value === "weekly" || value === "fortnightly" || value === "monthly";
    case "due_day":
      return (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 31) || (WEEKDAYS as readonly unknown[]).includes(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 60;
  }
}

/** Applies one owner decision. Returns a new review or an error code. */
export function decide(review: OnboardingReview, key: string, decision: Decision): { ok: true; review: OnboardingReview } | { ok: false; error: DecisionError } {
  const item = review.items.find((i) => i.key === key);
  if (!item) return { ok: false, error: "unknown_term" };
  switch (decision.kind) {
    case "confirmed":
      if (item.extracted.status !== "found" || item.extracted.value === null) return { ok: false, error: "nothing_to_confirm" };
      if (!validateTermValue(key, item.extracted.value)) return { ok: false, error: "invalid_value" };
      break;
    case "edited":
      if (!decision.reason.trim()) return { ok: false, error: "reason_required" };
      if (!validateTermValue(key, decision.value)) return { ok: false, error: "invalid_value" };
      break;
    case "entered":
      if (!validateTermValue(key, decision.value)) return { ok: false, error: "invalid_value" };
      break;
    case "not_applicable":
      if (item.need === "essential") return { ok: false, error: "essential_cannot_be_not_applicable" };
      break;
  }
  return { ok: true, review: { ...review, items: review.items.map((i) => (i.key === key ? { ...i, decision } : i)) } };
}

/** The value an owner has settled for a term, or null when unsettled. Pending extracted values are NEVER returned. */
export function settledValue(item: ReviewItem): ExtractedTermLike["value"] | undefined {
  switch (item.decision.kind) {
    case "confirmed":
      return item.extracted.value;
    case "edited":
    case "entered":
      return item.decision.value;
    case "not_applicable":
      return null;
    case "pending":
      return undefined;
  }
}

export interface MissingTerm {
  key: string;
  label: string;
  need: "essential" | "recommended";
  reason: "not_stated_in_document" | "unclear_in_document" | "awaiting_confirmation";
  whyItMatters: string;
}

/** What still stands between this review and an operational tenancy. */
export function missingTerms(review: OnboardingReview): MissingTerm[] {
  const termType = settledValue(review.items.find((i) => i.key === "term_type")!);
  const out: MissingTerm[] = [];
  for (const item of review.items) {
    const v = settledValue(item);
    if (v !== undefined && v !== null) continue;
    if (item.decision.kind === "not_applicable") continue;
    const need =
      // An end date stays essential until the owner has confirmed the agreement is periodic.
      item.need === "essential" || (item.need === "essential_if_fixed" && termType !== "periodic")
        ? "essential"
        : item.need === "recommended"
          ? "recommended"
          : null;
    if (!need) continue;
    out.push({
      key: item.key,
      label: item.label,
      need,
      reason: item.extracted.status === "found" ? "awaiting_confirmation" : item.extracted.status === "unclear" ? "unclear_in_document" : "not_stated_in_document",
      whyItMatters: ONBOARDING_TERMS[item.key]!.whyItMatters,
    });
  }
  return out;
}

/** Confirms every found, valid term in one action (an explicit owner choice, never automatic). */
export function confirmAllFound(review: OnboardingReview): OnboardingReview {
  let current = review;
  for (const item of review.items) {
    if (item.decision.kind !== "pending" || item.extracted.status !== "found") continue;
    const r = decide(current, item.key, { kind: "confirmed" });
    if (r.ok) current = r.review;
  }
  return current;
}
