import { missingTerms, settledValue, type MissingTerm, type OnboardingReview, type ReviewItem } from "./review";
import { tenancyTermsSchema, type Provenance, type TenancyTerms } from "./terms";

/**
 * Turns an owner-reviewed extraction into confirmed TenancyTerms. Fails with
 * the list of missing essentials until every essential term is settled.
 */
export type CompileResult =
  | { ok: true; terms: TenancyTerms; missingRecommended: MissingTerm[] }
  | { ok: false; missing: MissingTerm[]; invalid: string[] };

export function compileTerms(review: OnboardingReview, confirmedAt: string): CompileResult {
  const missing = missingTerms(review);
  if (missing.some((m) => m.need === "essential")) return { ok: false, missing, invalid: [] };

  const item = (key: string) => review.items.find((i) => i.key === key) as ReviewItem;
  const prov = (i: ReviewItem): Provenance => ({
    source: i.decision.kind === "confirmed" ? "extracted_confirmed" : i.decision.kind === "edited" ? "extracted_edited" : "owner_entered",
    evidence: i.decision.kind === "entered" ? [] : i.extracted.evidence,
    confirmedAt,
    editReason: i.decision.kind === "edited" ? i.decision.reason : null,
  });
  const termOf = <T>(key: string, map: (v: NonNullable<ReturnType<typeof settledValue>>) => T) => {
    const i = item(key);
    const v = settledValue(i);
    return v === undefined || v === null ? null : { value: map(v), provenance: prov(i) };
  };
  const toMoney = (v: unknown) => {
    const m = v as { amount_minor: number; currency: string };
    return { amountMinor: m.amount_minor, currency: m.currency };
  };

  const rentItems = ["rent_amount", "rent_frequency", "rent_due_day"].map(item);
  const rent = {
    value: {
      amount: toMoney(settledValue(rentItems[0]!)),
      frequency: settledValue(rentItems[1]!) as "weekly" | "fortnightly" | "monthly",
      dueDay: settledValue(rentItems[2]!) as number | "monday",
    },
    provenance: {
      ...prov(rentItems[0]!),
      evidence: rentItems.flatMap((i) => (i.decision.kind === "entered" ? [] : i.extracted.evidence)).slice(0, 5),
      source: rentItems.every((i) => i.decision.kind === "confirmed")
        ? ("extracted_confirmed" as const)
        : rentItems.some((i) => i.decision.kind === "entered")
          ? ("owner_entered" as const)
          : ("extracted_edited" as const),
      editReason: rentItems.map((i) => (i.decision.kind === "edited" ? i.decision.reason : null)).find((r) => r) ?? null,
    },
  };

  const candidate = {
    termType: termOf("term_type", (v) => v as "fixed" | "periodic"),
    startOn: termOf("lease_start", (v) => v as string),
    endOn: termOf("lease_end", (v) => v as string),
    rent,
    bond: termOf("security_deposit", toMoney),
    tenantNames: termOf("tenant_names", (v) => (Array.isArray(v) ? v : String(v).split(";").map((s) => s.trim()).filter(Boolean))),
    landlordNames: termOf("landlord_names", (v) => (Array.isArray(v) ? v : String(v).split(";").map((s) => s.trim()).filter(Boolean))),
    managingAgent: termOf("managing_agent", (v) => String(v)),
    premisesAddress: termOf("premises_address", (v) => String(v)),
    paymentMethods: termOf("payment_methods", (v) => String(v)),
    gracePeriodDays: termOf("grace_period_days", (v) => Number(v)),
    lateFee: termOf("late_fee", (v) => String(v)),
  };
  // A periodic agreement has no end date even if one was confirmed by mistake.
  if (candidate.termType?.value === "periodic") candidate.endOn = null;

  const parsed = tenancyTermsSchema.safeParse(candidate);
  if (!parsed.success) {
    return { ok: false, missing, invalid: parsed.error.issues.map((i) => `${i.path.join(".") || "terms"}: ${i.message}`) };
  }
  return { ok: true, terms: parsed.data, missingRecommended: missing.filter((m) => m.need === "recommended") };
}
