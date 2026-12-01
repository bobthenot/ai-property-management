import type { DeliveryUpdate, InboundMessage, MediaRef } from "../channels/types.js";

/** What the SMS adapter needs from a carrier API. Telnyx is the default; Plivo is the backup. */
export interface SmsProvider {
  readonly name: string;
  /** True only for providers that reach real phones. */
  readonly live: boolean;
  send(req: ProviderSendRequest): Promise<ProviderSendResult>;
}

export interface ProviderSendRequest {
  from: string;
  to: string;
  text: string;
  media?: MediaRef[];
  /** Platform message id + attempt; used by providers that support idempotency. */
  idempotencyKey: string;
}

export interface ProviderSendResult {
  providerMessageId: string;
  segments?: number;
}

/** A provider webhook, already verified and parsed. */
export type ProviderEvent =
  | { type: "inbound"; message: InboundMessage; raw: unknown }
  | { type: "status"; update: DeliveryUpdate; raw: unknown }
  | { type: "ignored"; eventType: string };
