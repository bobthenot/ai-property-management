import { createHash } from "node:crypto";

import type { LlmClient, Segment } from "../../src/intelligence/llm";

/** A synthetic lease and a fake model that answers the lease prompts with citations into it. */
export const LEASE = [
  "RESIDENTIAL LEASE (SYNTHETIC TEST DOCUMENT)",
  "Landlord: Pat Landlord. Tenants: Alex Example and Sam Sample.",
  "Premises: 12 Test Street, Unit 3.",
  "Term: twelve months commencing 1 January 2026 and ending 31 December 2026.",
  "Rent: $2,400 per month, due on the first day of each month.",
  "If rent is not received by the 5th day, a late charge of $75 applies.",
  "Security deposit: $2,400.",
].join("\n");
export const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

const cite = (excerpt: string): Segment["evidence"] => [{ document: "Lease", locator: `chars ${LEASE.indexOf(excerpt)}-${LEASE.indexOf(excerpt) + excerpt.length}`, excerpt }];
const term = (key: string, value: string, excerpt?: string): Segment[] => [
  { text: `TERM | ${key} | `, evidence: [] },
  { text: value, evidence: excerpt ? cite(excerpt) : [] },
  { text: "\n", evidence: [] },
];

/** Answers the terms prompt with cited terms and every rules pass with one rule. */
export function fakeLlm(rent = "2400.00"): LlmClient {
  return {
    async complete(req) {
      if (req.system.startsWith("You read a residential lease and report its key terms")) {
        return {
          refused: false,
          text: "",
          segments: [
            ...term("tenant_names", "Alex Example; Sam Sample", "Tenants: Alex Example and Sam Sample."),
            ...term("landlord_names", "Pat Landlord", "Landlord: Pat Landlord."),
            { text: "TERM | managing_agent | NOT_STATED\n", evidence: [] },
            ...term("lease_start", "2026-01-01", "commencing 1 January 2026"),
            ...term("lease_end", "2026-12-31", "ending 31 December 2026"),
            ...term("rent_amount", rent, "Rent: $2,400 per month"),
            ...term("rent_frequency", "monthly", "Rent: $2,400 per month"),
            ...term("rent_due_day", "1", "due on the first day of each month"),
            ...term("grace_period_days", "5", "If rent is not received by the 5th day"),
            ...term("late_fee_amount", "75", "a late charge of $75 applies"),
            ...term("security_deposit", "2400", "Security deposit: $2,400."),
          ],
        };
      }
      if (req.system.startsWith("You split a residential lease into its sections")) {
        return {
          refused: false,
          text: "",
          segments: [
            { text: "SECTION | none | Rent | rent_and_payments, deposit | ", evidence: [] },
            { text: "Rent and late fees.", evidence: cite("Rent: $2,400 per month, due on the first day of each month.") },
            { text: " ", evidence: cite("If rent is not received by the 5th day, a late charge of $75 applies.") },
            { text: "\n", evidence: [] },
          ],
        };
      }
      const segments: Segment[] = req.system.includes("rent_and_payments")
        ? [{ text: "RULE | rent_and_payments | none | info | ", evidence: [] }, { text: "Rent is $2,400 a month.", evidence: cite("Rent: $2,400 per month") }]
        : [];
      return { refused: false, text: "", segments };
    },
  };
}

