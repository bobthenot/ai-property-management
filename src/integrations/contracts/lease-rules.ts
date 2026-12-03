import { z } from "zod";

/**
 * Lease rules, version 1. The rules pulled out of one lease version, sorted by
 * topic, each with the clause and page it came from. Shaped to load into M2
 * (tenancy, lease version) and M3 (document, evidence, extracted fact) once
 * those tables exist: every rule is an extracted fact with evidence, and stays
 * "proposed" until the owner verifies it. Until then the file lives in
 * local-data/ on the builder's machine, because it holds real lease terms.
 */

export const LEASE_TOPICS = [
  "pets",
  "guests_and_occupants",
  "subletting_and_assignment",
  "alterations_and_decor",
  "parking_and_storage",
  "noise_and_conduct",
  "smoking",
  "rent_and_payments",
  "deposit",
  "utilities_and_services",
  "repairs_and_maintenance",
  "entry_and_access",
  "move_out_and_notice",
  "insurance_and_liability",
  "shared_spaces",
  "other",
] as const;
export type LeaseTopic = (typeof LEASE_TOPICS)[number];

export const RULE_EFFECTS = ["allowed", "not_allowed", "needs_consent", "required", "info"] as const;

export const leaseEvidence = z
  .object({
    /** "p. 4" for a PDF, "chars 120-260" for text. */
    locator: z.string().min(1).max(40),
    /** Verbatim text from the lease. */
    excerpt: z.string().min(1).max(2000),
  })
  .strict();

export const leaseRule = z
  .object({
    id: z.string().regex(/^R\d{1,4}$/),
    topic: z.enum(LEASE_TOPICS),
    /** The lease's own reference, such as "Clause 7" or "§12(b)"; null if it has none. */
    clause: z.string().max(60).nullable(),
    effect: z.enum(RULE_EFFECTS),
    /** One plain-English sentence saying what the lease says. Not advice. */
    statement: z.string().min(1).max(500),
    evidence: z.array(leaseEvidence).min(1).max(5),
    verificationStatus: z.enum(["proposed", "verified", "rejected"]),
  })
  .strict();

export const leaseRulesV1 = z
  .object({
    schemaVersion: z.literal(1),
    /** Property context v1 (M1) the lease belongs to. */
    propertyId: z.uuid(),
    leaseVersion: z
      .object({
        id: z.uuid(),
        title: z.string().min(1).max(200),
        /** SHA-256 of the source file, so a changed lease is a new version. */
        sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
        verificationStatus: z.enum(["proposed", "verified"]),
      })
      .strict(),
    extractedBy: z
      .object({ agentId: z.string().max(60), agentVersion: z.string().max(40), model: z.string().max(80) })
      .strict(),
    extractedAt: z.iso.datetime(),
    rules: z.array(leaseRule).max(500),
  })
  .strict();

export type LeaseRule = z.infer<typeof leaseRule>;
export type LeaseRulesV1 = z.infer<typeof leaseRulesV1>;
