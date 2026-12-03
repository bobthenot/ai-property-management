import { randomUUID } from "node:crypto";

import { providerEnvelopeV1, type Channel, type ProviderEnvelopeV1 } from "../contracts/inbound-envelope";
import { requireOutboundAdapter } from "../policy";

/**
 * Fake channel adapter for local development and contract tests. Produces
 * valid v1 envelopes from synthetic input and can never send anything.
 */
export function fakeInboundEnvelope(input: {
  channel: Channel;
  providerMessageId?: string;
  receivedAt?: string;
  senderKey: string;
  recipientKey: string;
}): ProviderEnvelopeV1 {
  const id = input.providerMessageId ?? `fake-${randomUUID()}`;
  return providerEnvelopeV1.parse({
    schemaVersion: 1,
    provider: "fake",
    providerAccountId: "fake-account",
    channel: input.channel,
    providerMessageId: id,
    receivedAt: input.receivedAt ?? new Date().toISOString(),
    rawEvidenceRef: `evidence:${input.channel}/${id}`,
    bodyRef: `evidence:${input.channel}/${id}-body`,
    mediaRefs: [],
    senderHandleRef: `handle:${input.channel === "email" ? "email" : "phone"}/${input.senderKey}`,
    recipientHandleRef: `handle:${input.channel === "email" ? "email" : "phone"}/${input.recipientKey}`,
    signatureResult: "not_applicable_fake_provider",
    redactions: [],
    correlationId: randomUUID(),
  });
}

export const fakeOutbound = {
  send(): never {
    return requireOutboundAdapter("send_sms");
  },
};
