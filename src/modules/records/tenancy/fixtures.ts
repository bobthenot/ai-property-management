import type { GoldValue } from "./evaluation";
import type { ExtractedTermLike } from "./review";

/**
 * SYNTHETIC onboarding fixtures. Every name, address and amount is
 * fictional. The NSW text is an original document structured like a
 * standard residential tenancy agreement (parties, premises, term, rent,
 * bond); it is not a copy of the official form and contains no real record.
 */

export const FIXTURE_TODAY = "2026-12-03";

export const NSW_LEASE_TEXT = `RESIDENTIAL TENANCY AGREEMENT (SYNTHETIC SAMPLE — FICTIONAL PARTIES)

Date of this agreement: 20 January 2026

1. The parties
Landlord: Morgan Avery (fictional)
Tenant 1: Riley Chen (fictional)
Tenant 2: Sam Okafor (fictional)
Landlord's agent: none appointed.

2. The premises
The premises are 14 Example Lane, Sampleton NSW 2999, including the garage.

3. The term
This agreement is for a fixed term of 12 months, starting on 2026-02-01 and ending on 2027-01-31.

4. Rent
The rent is $650.00 per week, payable in advance.
Rent is due every Monday.
The tenant must pay rent by bank transfer to the account the landlord nominates in writing.

5. Rental bond
The tenant must pay a rental bond of $2,600.00, which the landlord will lodge with the bond authority.

6. Other terms
The tenant must keep the premises reasonably clean.
`;

export const COLIVING_ROOM_TEXT = `ROOM AGREEMENT — CO-LIVING HOUSE (SYNTHETIC SAMPLE — FICTIONAL PARTIES)

Owner: Morgan Avery (fictional)
Resident: Alex Rivera (fictional)
Room: Bedroom 2 with ensuite, Calle Ejemplo 1, Madrid (fictional address)

Term: periodic, month to month, starting on 2026-03-01.
Monthly rent: EUR 720.00, due on the 1st day of each month.
Deposit: EUR 720.00.
Shared areas: kitchen and living room, shared with the other residents.
`;

/** Builds a found term whose evidence points at the exact text, with a "chars a-b" locator. */
function found(text: string, key: string, value: ExtractedTermLike["value"], excerpt: string): ExtractedTermLike {
  const at = text.indexOf(excerpt);
  if (at < 0) throw new Error(`fixture excerpt not in text: ${excerpt}`);
  return { key, status: "found", value, evidence: [{ locator: `chars ${at}-${at + excerpt.length}`, excerpt }], note: null };
}
const absent = (key: string): ExtractedTermLike => ({ key, status: "not_stated", value: null, evidence: [], note: null });

/** What a correct extractor returns for the NSW sample (leaseTermsV1 term shape). */
export function nswLeaseExtraction(): ExtractedTermLike[] {
  const t = NSW_LEASE_TEXT;
  return [
    found(t, "tenant_names", ["Riley Chen (fictional)", "Sam Okafor (fictional)"], "Tenant 1: Riley Chen (fictional)\nTenant 2: Sam Okafor (fictional)"),
    found(t, "landlord_names", ["Morgan Avery (fictional)"], "Landlord: Morgan Avery (fictional)"),
    absent("managing_agent"),
    found(t, "premises_address", "14 Example Lane, Sampleton NSW 2999", "The premises are 14 Example Lane, Sampleton NSW 2999"),
    found(t, "term_type", "fixed", "fixed term of 12 months"),
    found(t, "lease_start", "2026-02-01", "starting on 2026-02-01"),
    found(t, "lease_end", "2027-01-31", "ending on 2027-01-31"),
    found(t, "rent_amount", { amount_minor: 65000, currency: "AUD" }, "The rent is $650.00 per week"),
    found(t, "rent_frequency", "weekly", "The rent is $650.00 per week"),
    found(t, "rent_due_day", "monday", "Rent is due every Monday."),
    found(t, "payment_methods", "bank transfer to the account the landlord nominates in writing", "bank transfer to the account the landlord nominates in writing"),
    absent("grace_period_days"),
    absent("late_fee"),
    absent("late_fee_amount"),
    found(t, "security_deposit", { amount_minor: 260000, currency: "AUD" }, "a rental bond of $2,600.00"),
  ];
}

export const NSW_LEASE_GOLD: Record<string, GoldValue> = {
  tenant_names: ["Riley Chen (fictional)", "Sam Okafor (fictional)"],
  landlord_names: ["Morgan Avery (fictional)"],
  managing_agent: null,
  premises_address: "14 Example Lane, Sampleton NSW 2999",
  term_type: "fixed",
  lease_start: "2026-02-01",
  lease_end: "2027-01-31",
  rent_amount: { amount_minor: 65000, currency: "AUD" },
  rent_frequency: "weekly",
  rent_due_day: "monday",
  security_deposit: { amount_minor: 260000, currency: "AUD" },
  grace_period_days: null,
  late_fee: null,
};

export function coLivingRoomExtraction(): ExtractedTermLike[] {
  const t = COLIVING_ROOM_TEXT;
  return [
    found(t, "tenant_names", ["Alex Rivera (fictional)"], "Resident: Alex Rivera (fictional)"),
    found(t, "landlord_names", ["Morgan Avery (fictional)"], "Owner: Morgan Avery (fictional)"),
    absent("managing_agent"),
    found(t, "premises_address", "Bedroom 2 with ensuite, Calle Ejemplo 1, Madrid", "Room: Bedroom 2 with ensuite, Calle Ejemplo 1, Madrid"),
    found(t, "term_type", "periodic", "Term: periodic, month to month"),
    found(t, "lease_start", "2026-03-01", "starting on 2026-03-01"),
    absent("lease_end"),
    found(t, "rent_amount", { amount_minor: 72000, currency: "EUR" }, "Monthly rent: EUR 720.00"),
    found(t, "rent_frequency", "monthly", "Monthly rent: EUR 720.00"),
    found(t, "rent_due_day", 1, "due on the 1st day of each month"),
    absent("payment_methods"),
    absent("grace_period_days"),
    absent("late_fee"),
    found(t, "security_deposit", { amount_minor: 72000, currency: "EUR" }, "Deposit: EUR 720.00."),
  ];
}
