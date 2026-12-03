import { z } from "zod";

/**
 * Delivery event, version 1 (contract §6 `POST .../delivery-events`).
 * Reports what a provider says happened to an outbound message. It updates
 * delivery state only: "delivered" never means the underlying repair or
 * request is resolved. "unknown" is reconciled with the provider before any
 * retry (ADR-0004).
 */
export const deliveryEventV1 = z
  .object({
    schemaVersion: z.literal(1),
    provider: z.string().regex(/^[a-z][a-z0-9_-]{1,40}$/),
    providerAccountId: z.string().min(1).max(200),
    providerMessageId: z.string().min(1).max(300),
    outboundIntentId: z.uuid(),
    attempt: z.number().int().min(1).max(20),
    status: z.enum(["queued", "sent", "delivered", "failed", "unknown"]),
    errorCode: z.string().regex(/^[a-z0-9_.-]{1,64}$/).nullable(),
    occurredAt: z.iso.datetime({ offset: true }),
    correlationId: z.uuid(),
  })
  .strict();

export type DeliveryEventV1 = z.infer<typeof deliveryEventV1>;
