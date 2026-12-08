import { formatMoney as formatMoneyIn } from "@/modules/locale";
import { z } from "zod";

/**
 * Confirmed contractual terms of one agreement version (tenancy-first MVP).
 *
 * Every term carries provenance: where it came from and who confirmed it.
 * Terms reach this shape ONLY through an owner's confirmation in onboarding
 * review (or explicit owner entry). Unreviewed model output never does.
 * Contractual terms are recorded as agreed; they are not assumed lawful or
 * enforceable (jurisdiction rules are reviewed separately).
 */

export const RENT_FREQUENCIES = ["weekly", "fortnightly", "monthly"] as const;
export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type RentFrequency = (typeof RENT_FREQUENCIES)[number];
export type Weekday = (typeof WEEKDAYS)[number];

export const money = z.object({
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export type Money = z.infer<typeof money>;

export const termEvidence = z.object({
  documentId: z.string().min(1).nullable(),
  /** "p. 4" or "chars 120-260", as produced by the lease extractor. */
  locator: z.string().min(1).max(40),
  excerpt: z.string().min(1).max(2000),
});
export type TermEvidence = z.infer<typeof termEvidence>;

export const provenance = z.object({
  source: z.enum(["extracted_confirmed", "extracted_edited", "owner_entered"]),
  evidence: z.array(termEvidence).max(5),
  confirmedAt: z.iso.datetime(),
  /** Why an owner changed an extracted value (required for extracted_edited). */
  editReason: z.string().trim().max(300).nullable(),
});
export type Provenance = z.infer<typeof provenance>;

const term = <T extends z.ZodType>(value: T) => z.object({ value, provenance });

export const rentTerms = z
  .object({
    amount: money,
    frequency: z.enum(RENT_FREQUENCIES),
    /** Day of month (1–31) for monthly rent; weekday for weekly or fortnightly rent. */
    dueDay: z.union([z.number().int().min(1).max(31), z.enum(WEEKDAYS)]),
  })
  .refine((r) => (r.frequency === "monthly" ? typeof r.dueDay === "number" : typeof r.dueDay === "string"), {
    message: "Monthly rent needs a day of the month; weekly or fortnightly rent needs a weekday.",
  });
export type RentTerms = z.infer<typeof rentTerms>;

export const tenancyTermsSchema = z
  .object({
    termType: term(z.enum(["fixed", "periodic"])),
    startOn: term(z.iso.date()),
    /** Fixed-term end date. Null for periodic agreements. */
    endOn: term(z.iso.date()).nullable(),
    rent: term(rentTerms),
    bond: term(money).nullable(),
    tenantNames: term(z.array(z.string().trim().min(1).max(120)).min(1).max(12)),
    landlordNames: term(z.array(z.string().trim().min(1).max(120)).min(1).max(12)).nullable(),
    managingAgent: term(z.string().trim().min(1).max(200)).nullable(),
    premisesAddress: term(z.string().trim().min(1).max(300)),
    paymentMethods: term(z.string().trim().min(1).max(500)).nullable(),
    /** As written in the agreement; may not reflect what the law permits. */
    gracePeriodDays: term(z.number().int().min(0).max(60)).nullable(),
    lateFee: term(z.string().trim().min(1).max(500)).nullable(),
  })
  .refine((t) => (t.termType.value === "fixed" ? t.endOn !== null : t.endOn === null), {
    message: "A fixed-term agreement needs an end date; a periodic one has none.",
    path: ["endOn"],
  })
  .refine((t) => t.endOn === null || t.endOn.value > t.startOn.value, {
    message: "The end date must be after the start date.",
    path: ["endOn"],
  });
export type TenancyTerms = z.infer<typeof tenancyTermsSchema>;

/** Rent per year in minor units, for summaries only (never used to bill). */
export function annualRentMinor(rent: RentTerms): number {
  const perYear = { weekly: 52, fortnightly: 26, monthly: 12 }[rent.frequency];
  return rent.amount.amountMinor * perYear;
}

export function formatMoney(m: Money, locale?: string): string {
  return formatMoneyIn(m.amountMinor, m.currency, locale);
}
