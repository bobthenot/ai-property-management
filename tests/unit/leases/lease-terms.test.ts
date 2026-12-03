import { describe, expect, it } from "vitest";

import { LEASE_TERM_KEYS, formatTermValue, leaseTermsV1, normaliseTermValue } from "../../../src/integrations/contracts/lease-terms.js";
import { buildTerms, extractLeaseTerms, parseTermLines, termsPrompt } from "../../../src/intelligence/lease-terms.js";
import type { LlmClient, LlmRequest, Segment } from "../../../src/intelligence/llm.js";

const cite = (locator: string, excerpt: string) => [{ document: "Lease", locator, excerpt }];
const line = (key: string, value: string, locator?: string, excerpt?: string): Segment[] => [
  { text: `TERM | ${key} | `, evidence: [] },
  { text: value, evidence: locator ? cite(locator, excerpt ?? value) : [] },
  { text: "\n", evidence: [] },
];

// A synthetic lease's answer, shaped like the API's cited output.
const SEGMENTS: Segment[] = [
  ...line("tenant_names", "Alex Example; Sam Sample", "p. 1", "Tenants: Alex Example and Sam Sample"),
  ...line("landlord_names", "Pat Landlord", "p. 1", "Landlord: Pat Landlord"),
  { text: "TERM | managing_agent | NOT_STATED\n", evidence: [] },
  ...line("premises_address", "12 Test Street, Unit 3", "p. 1", "Premises: 12 Test Street, Unit 3"),
  ...line("term_type", "fixed", "p. 1", "for a fixed term of twelve months"),
  ...line("lease_start", "2026-01-01", "p. 1", "commencing 1 January 2026"),
  ...line("lease_end", "2026-12-31", "p. 1", "ending 31 December 2026"),
  ...line("rent_amount", "$2,400.00", "p. 2", "Rent is $2,400 per month"),
  ...line("rent_frequency", "monthly", "p. 2", "Rent is $2,400 per month"),
  ...line("rent_due_day", "1st", "p. 2", "due on the first day of each month"),
  // A value with no citation must not be used.
  ...line("payment_methods", "bank transfer"),
  ...line("grace_period_days", "5", "p. 2", "Rent not received by the 5th day"),
  ...line("late_fee", "A $75 late fee is charged if rent is not paid by the 5th.", "p. 2", "a late charge of $75"),
  ...line("late_fee_amount", "75", "p. 2", "a late charge of $75"),
  { text: "TERM | security_deposit | UNCLEAR | ", evidence: [] },
  { text: "two different amounts", evidence: cite("p. 3", "Deposit: $2,400 ... deposit of $3,000") },
  { text: "\n", evidence: [] },
];

describe("lease terms", () => {
  it("keeps cited, valid values and leaves the rest blank with a reason", () => {
    const { lines } = parseTermLines(SEGMENTS);
    const terms = buildTerms(lines, "USD");
    const byKey = Object.fromEntries(terms.map((t) => [t.key, t]));
    expect(terms.map((t) => t.key)).toEqual(LEASE_TERM_KEYS);
    expect(byKey.tenant_names).toMatchObject({ status: "found", value: ["Alex Example", "Sam Sample"], evidence: [{ locator: "p. 1" }] });
    expect(byKey.rent_amount).toMatchObject({ status: "found", value: { amount_minor: 240000, currency: "USD" } });
    expect(byKey.rent_due_day).toMatchObject({ status: "found", value: "1" });
    expect(byKey.grace_period_days).toMatchObject({ status: "found", value: 5 });
    expect(byKey.managing_agent).toMatchObject({ status: "not_stated", value: null });
    expect(byKey.payment_methods).toMatchObject({ status: "unclear", value: null });
    expect(byKey.payment_methods?.note).toMatch(/no passage/);
    expect(byKey.security_deposit).toMatchObject({ status: "unclear", value: null, evidence: [{ locator: "p. 3" }] });
  });

  it("rejects values that do not validate and flags contradictions", () => {
    const { lines } = parseTermLines([
      ...line("lease_start", "2026-03-01", "p. 1", "from 1 March 2026"),
      ...line("lease_end", "2026-02-01", "p. 1", "to 1 February 2026"),
      ...line("rent_amount", "about two thousand", "p. 1", "about two thousand"),
      ...line("rent_frequency", "monthly", "p. 1", "monthly"),
      ...line("rent_due_day", "friday", "p. 1", "every Friday"),
      ...line("grace_period_days", "3", "p. 1", "three days"),
      ...line("grace_period_days", "5", "p. 4", "five days"),
    ]);
    const byKey = Object.fromEntries(buildTerms(lines, "USD").map((t) => [t.key, t]));
    expect(byKey.lease_end).toMatchObject({ status: "unclear", value: null });
    expect(byKey.rent_amount).toMatchObject({ status: "unclear" });
    expect(byKey.rent_due_day).toMatchObject({ status: "unclear" });
    expect(byKey.grace_period_days).toMatchObject({ status: "unclear", note: "The lease gives more than one value." });
    expect(byKey.tenant_names).toMatchObject({ status: "unclear", note: "The reader gave no answer for this term." });
  });

  it("normalises owner edits with the same rules", () => {
    expect(normaliseTermValue("security_deposit", "AUD 1,950", "AUD")).toEqual({ ok: true, value: { amount_minor: 195000, currency: "AUD" } });
    expect(normaliseTermValue("lease_start", "2026-02-30", "USD").ok).toBe(false);
    expect(normaliseTermValue("rent_due_day", "Monday", "USD")).toEqual({ ok: true, value: "monday" });
    expect(normaliseTermValue("grace_period_days", "90", "USD").ok).toBe(false);
    expect(normaliseTermValue("tenant_names", ["  A  B ", ""], "USD")).toEqual({ ok: true, value: ["A B"] });
    expect(formatTermValue("rent_due_day", "1")).toBe("1st of the month");
    expect(formatTermValue("rent_amount", { amount_minor: 240000, currency: "USD" })).toBe("USD 2,400.00");
  });

  it("reads the lease once with citations and returns a valid leaseTermsV1", async () => {
    const seen: LlmRequest[] = [];
    const llm: LlmClient = { complete: async (req) => (seen.push(req), { refused: false, text: "", segments: SEGMENTS }) };
    const { result } = await extractLeaseTerms(llm, "m", { title: "Lease", kind: "text", data: "..." }, { currency: "USD", now: new Date("2026-12-03T00:00:00Z") });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.documents).toHaveLength(1);
    expect(seen[0]?.jsonSchema).toBeUndefined();
    expect(seen[0]?.system).toBe(termsPrompt());
    expect(leaseTermsV1.safeParse(result).success).toBe(true);
  });
});
