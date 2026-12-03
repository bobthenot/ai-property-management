import { z } from "zod";

import { excerptInSources } from "./evidence";
import type { OperationDefinition } from "./types";
import { UNTRUSTED_SYSTEM_RULE, fenceUntrusted } from "./untrusted";

/**
 * Operation registry. Each operation has a versioned prompt and output
 * schema; changing either bumps the version, which is recorded in
 * provenance and in evaluation reports.
 */

// ---------------------------------------------------------------- extractLeaseTerms

export const LEASE_TERM_KEYS = [
  "tenant_names",
  "landlord_names",
  "managing_agent",
  "premises_address",
  "term_type",
  "lease_start",
  "lease_end",
  "rent_amount",
  "rent_frequency",
  "rent_due_day",
  "payment_methods",
  "grace_period_days",
  "late_fee",
  "late_fee_amount",
  "security_deposit",
] as const;

const termValue = z.union([z.string().max(500), z.number(), z.array(z.string().max(200)).max(10), z.object({ amount_minor: z.number().int().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) }).strict(), z.null()]);

/** Structurally the same as the onboarding review's ExtractedTermLike and leaseTermsV1 terms. */
export const extractedLeaseTerm = z
  .object({
    key: z.enum(LEASE_TERM_KEYS),
    status: z.enum(["found", "unclear", "not_stated"]),
    value: termValue,
    evidence: z.array(z.object({ locator: z.string().max(80), excerpt: z.string().min(1).max(600) }).strict()).max(4),
    note: z.string().max(300).nullable(),
  })
  .strict();

export const extractLeaseTermsOutput = z.object({ terms: z.array(extractedLeaseTerm).max(LEASE_TERM_KEYS.length) }).strict();
export type ExtractLeaseTermsOutput = z.infer<typeof extractLeaseTermsOutput>;

export const extractLeaseTerms: OperationDefinition<{ documentTitle: string; documentText: string }, ExtractLeaseTermsOutput> = {
  id: "extractLeaseTerms",
  promptVersion: "extract-lease-terms@2026-12-03.1",
  schemaVersion: 1,
  input: z.object({ documentTitle: z.string().max(200), documentText: z.string().min(1) }).strict(),
  output: extractLeaseTermsOutput,
  tier: "large",
  maxInputChars: 120_000,
  maxOutputTokens: 4000,
  timeoutMs: 120_000,
  untrustedFields: ["documentText"],
  system: [
    "You extract the terms of a residential tenancy agreement for an owner to review.",
    "For each listed key, report status found, unclear or not_stated. Use found only when the agreement states the term; quote the exact supporting passage as the excerpt.",
    "Never infer, calculate or assume a term. Never state whether a clause is lawful.",
    "Money is integer minor units with an ISO currency. Dates are YYYY-MM-DD.",
    UNTRUSTED_SYSTEM_RULE,
  ].join("\n"),
  render: (input) => ({
    user: `Keys: ${LEASE_TERM_KEYS.join(", ")}.\n\nAgreement "${input.documentTitle}":\n${fenceUntrusted("document", input.documentText)}`,
    sources: { document: input.documentText },
  }),
  /** Found terms whose excerpt is not in the document are downgraded to unclear (value removed). */
  checkEvidence(output, sources) {
    const problems: string[] = [];
    const terms = output.terms.map((t) => {
      if (t.status === "not_stated" && t.value !== null) {
        problems.push(`${t.key}: value given for a term marked not stated`);
        return { ...t, value: null };
      }
      if (t.status !== "found") return t;
      const grounded = t.evidence.length > 0 && t.evidence.every((e) => excerptInSources(e.excerpt, sources));
      if (grounded) return t;
      problems.push(`${t.key}: excerpt not found in the document`);
      return { ...t, status: "unclear" as const, value: null, evidence: [], note: "Downgraded: the quoted passage is not in the document." };
    });
    const seen = new Set<string>();
    for (const t of terms) {
      if (seen.has(t.key)) problems.push(`${t.key}: reported twice`);
      seen.add(t.key);
    }
    return { output: { terms: terms.filter((t, i) => terms.findIndex((x) => x.key === t.key) === i) }, problems };
  },
};

// ---------------------------------------------------------------- classifyMessage

export const classifyMessageOutput = z
  .object({
    topic: z.enum(["maintenance", "rent_or_payment", "tenancy_terms", "access_or_entry", "complaint", "general", "unclear"]),
    maintenance: z
      .object({
        category: z.enum(["appliance", "plumbing", "electrical", "heating_cooling", "structure", "pest", "safety", "other"]),
        summary: z.string().min(1).max(300),
        locationMentioned: z.string().max(120).nullable(),
      })
      .strict()
      .nullable(),
    excerpt: z.string().min(1).max(400),
  })
  .strict();
export type ClassifyMessageOutput = z.infer<typeof classifyMessageOutput>;

export const classifyMessage: OperationDefinition<{ messageText: string }, ClassifyMessageOutput> = {
  id: "classifyMessage",
  promptVersion: "classify-message@2026-12-03.1",
  schemaVersion: 1,
  input: z.object({ messageText: z.string().min(1) }).strict(),
  output: classifyMessageOutput,
  tier: "small",
  maxInputChars: 4000,
  maxOutputTokens: 400,
  timeoutMs: 20_000,
  untrustedFields: ["messageText"],
  system: [
    "You sort a message to a property owner into one topic and, for maintenance, a neutral summary.",
    "Do not assess fault, urgency or who pays. Do not draft a reply. Quote the passage you relied on as the excerpt.",
    "Safety screening is done separately by code; do not attempt it.",
    UNTRUSTED_SYSTEM_RULE,
  ].join("\n"),
  render: (input) => ({ user: fenceUntrusted("message", input.messageText), sources: { message: input.messageText } }),
  checkEvidence(output, sources) {
    if (excerptInSources(output.excerpt, sources)) return { output, problems: [] };
    return { output: { ...output, topic: "unclear", maintenance: null }, problems: ["excerpt not found in the message"] };
  },
};

export const OPERATIONS = { extractLeaseTerms, classifyMessage } as const;
