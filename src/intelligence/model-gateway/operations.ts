import { z } from "zod";

import { LEASE_TERM_KEYS, leaseTerm } from "../../integrations/contracts/lease-terms";

import { excerptInSources } from "./evidence";
import type { OperationDefinition } from "./types";
import { UNTRUSTED_SYSTEM_RULE, fenceUntrusted } from "./untrusted";

/**
 * Operation registry. Each operation has a versioned prompt and output
 * schema; changing either bumps the version, which is recorded in
 * provenance and in evaluation reports.
 */

// ---------------------------------------------------------------- extractLeaseTerms

// One lease-term contract: the canonical leaseTermsV1 terms
// (src/integrations/contracts/lease-terms.ts). The gateway does not keep its own copy.
export { LEASE_TERM_KEYS };
export const extractedLeaseTerm = leaseTerm;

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
