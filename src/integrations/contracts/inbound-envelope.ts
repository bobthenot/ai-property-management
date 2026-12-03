import { z } from "zod";

/**
 * Provider envelope, version 1 (contract §6; channels/reconciliation.md).
 *
 * What a channel adapter (SMS, email, voicemail, later voice and web) hands
 * to the platform after verifying the provider signature. It carries
 * REFERENCES, not content: the raw payload, body, media and sender/recipient
 * handles live in private evidence storage and are referenced opaquely. The
 * adapter never chooses a workspace, property, party or tenancy; the
 * platform's identity resolver does (see identity-resolution.ts).
 *
 * Mapping from the provisional InboundMessage in PR #4
 * (src/integrations/channels/types.ts):
 *   channel            -> channel
 *   providerMessageId  -> providerMessageId
 *   receivedAt         -> receivedAt (ISO 8601 with offset)
 *   from / to          -> senderHandleRef / recipientHandleRef (opaque refs)
 *   body, media        -> bodyRef, mediaRefs (stored privately first)
 *   redacted           -> redactions
 */

export const CHANNELS = ["sms", "email", "voicemail", "voice", "web"] as const;
export type Channel = (typeof CHANNELS)[number];

/** Opaque reference into private evidence storage, e.g. "evidence:sms/2f6c…". Never a public URL or raw value. */
export const evidenceRef = z
  .string()
  .regex(/^evidence:[a-z0-9_-]+\/[A-Za-z0-9._-]{8,200}$/, "Use an opaque evidence reference");

/** Opaque handle reference, e.g. "handle:phone/9c1e…" (keyed hash), never the raw number or address. */
export const handleRef = z
  .string()
  .regex(/^handle:(phone|email|sip|web)\/[A-Za-z0-9._-]{8,200}$/, "Use an opaque handle reference");

export const providerEnvelopeV1 = z
  .object({
    schemaVersion: z.literal(1),
    provider: z.string().regex(/^[a-z][a-z0-9_-]{1,40}$/),
    providerAccountId: z.string().min(1).max(200),
    channel: z.enum(CHANNELS),
    providerMessageId: z.string().min(1).max(300),
    receivedAt: z.iso.datetime({ offset: true }),
    rawEvidenceRef: evidenceRef,
    bodyRef: evidenceRef.nullable(),
    mediaRefs: z.array(evidenceRef).max(20),
    senderHandleRef: handleRef,
    recipientHandleRef: handleRef,
    /** Result of the adapter's provider-signature check. Only "valid" may proceed past quarantine. */
    signatureResult: z.enum(["valid", "invalid", "not_applicable_fake_provider"]),
    /** Kinds of sensitive data removed before anything was stored. */
    redactions: z.array(z.string().regex(/^[a-z_]{2,40}$/)).max(20),
    correlationId: z.uuid(),
  })
  .strict();

export type ProviderEnvelopeV1 = z.infer<typeof providerEnvelopeV1>;

/** Dedupe key for retried webhooks: unique per provider account and message. */
export function inboundIdempotencyKey(e: Pick<ProviderEnvelopeV1, "provider" | "providerAccountId" | "providerMessageId">): string {
  return `inbound:${e.provider}:${e.providerAccountId}:${e.providerMessageId}`;
}

/**
 * Whether an envelope may leave quarantine for identity resolution. Invalid
 * signatures never proceed; fake-provider envelopes are allowed only outside
 * staging/production (tests and local development).
 */
export function mayProceed(e: ProviderEnvelopeV1, environment: "local" | "ci" | "preview" | "staging"): boolean {
  if (e.signatureResult === "valid") return true;
  if (e.signatureResult === "not_applicable_fake_provider") return environment === "local" || environment === "ci";
  return false;
}
