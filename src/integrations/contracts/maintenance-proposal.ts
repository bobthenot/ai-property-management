import { z } from "zod";

import { evidenceRef } from "./inbound-envelope";

/**
 * Maintenance proposal, version 1 (contract §6 `POST .../maintenance-proposals`).
 * A typed PROPOSAL from an agent or adapter. It is not a case, does not
 * dispatch anyone, does not assess fault and does not create a charge. The
 * cases module (M5) validates it deterministically and a person reviews it.
 */

export const maintenanceProposalV1 = z
  .object({
    schemaVersion: z.literal(1),
    workspaceId: z.uuid(),
    propertyId: z.uuid(),
    source: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("inbound_event"), inboundEventId: z.uuid() }).strict(),
      z.object({ kind: z.literal("owner_entry") }).strict(),
    ]),
    proposedBy: z
      .object({
        actorKind: z.enum(["agent", "adapter", "user"]),
        agentId: z.string().max(60).nullable(),
        agentVersion: z.string().max(40).nullable(),
      })
      .strict(),
    /** Short neutral summary. No personal data, no blame, no promises. */
    summary: z.string().trim().min(1).max(500),
    category: z.enum(["appliance", "plumbing", "electrical", "heating_cooling", "structure", "pest", "safety", "other"]),
    /** Spaces and assets as reported; the platform confirms they belong to the property. */
    reportedSpaceIds: z.array(z.uuid()).max(20),
    reportedAssetIds: z.array(z.uuid()).max(20),
    /** Output of the deterministic safety screen (code, not a model). */
    safetySignals: z.array(z.string().regex(/^[a-z_]{2,40}$/)).max(20),
    evidenceRefs: z.array(evidenceRef).max(20),
    /** Explicitly unassessed: impact and responsibility are separate workflows. */
    responsibility: z.literal("not_assessed"),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/),
    correlationId: z.uuid(),
  })
  .strict();

export type MaintenanceProposalV1 = z.infer<typeof maintenanceProposalV1>;
