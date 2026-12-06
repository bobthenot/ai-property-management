import { z } from "zod";

import { LEASE_TOPICS } from "./lease-rules.js";

/**
 * Lease sections, version 1: the lease split into its own sections (a clause,
 * an addendum item, a house-rules block), each tagged with the topics it is
 * about and holding its verbatim text. The SMS lease agent gets only the
 * sections for the topic the director picked, never the whole lease.
 * Text is what the citations returned from the lease itself, not model text.
 */

export const leaseSection = z
  .object({
    key: z.string().regex(/^S\d{1,4}$/),
    /** The lease's own reference ("Clause 7", "Addendum A, item 3"); null if none. */
    clause: z.string().min(1).max(60).nullable(),
    heading: z.string().min(1).max(120),
    topics: z.array(z.enum(LEASE_TOPICS)).min(1).max(4),
    /** Verbatim lease text of the section. */
    text: z.string().min(1).max(20000),
    /** "p. 4" / "pp. 4-5" for a PDF, "chars 120-260" for text. */
    locators: z.array(z.string().min(1).max(40)).min(1).max(20),
  })
  .strict();

export type LeaseSection = z.infer<typeof leaseSection>;
