import type { DeliveryUpdate, InboundMessage, OutboundMessage } from "../channels/types.js";
import type { ConsentEvent } from "./consent.js";

/**
 * Storage the SMS adapter needs. The real implementation sits on the shared
 * records (architecture.md §5) and outbox (§7); the in-memory one is for
 * tests and the local test line.
 */
export interface SmsStore {
  /** Returns false if this provider message id was already recorded (webhook retry). */
  markInboundSeen(providerMessageId: string): Promise<boolean>;
  saveInbound(msg: InboundMessage, raw: unknown): Promise<void>;
  saveOutbound(
    msg: OutboundMessage,
    parts: { text: string; providerMessageId: string | null; error?: string }[],
  ): Promise<void>;
  saveDelivery(update: DeliveryUpdate): Promise<void>;
  consentHistory(phone: string): Promise<ConsentEvent[]>;
  appendConsent(event: ConsentEvent): Promise<void>;
  /** Adds a note for a person to review (possible opt-out, failed delivery, and so on). */
  flagForReview(phone: string, reason: string, providerMessageId?: string): Promise<void>;
}

export class InMemorySmsStore implements SmsStore {
  readonly seen = new Set<string>();
  readonly inbound: { msg: InboundMessage; raw: unknown }[] = [];
  readonly outbound: { msg: OutboundMessage; parts: { text: string; providerMessageId: string | null; error?: string }[] }[] = [];
  readonly deliveries: DeliveryUpdate[] = [];
  readonly consent: ConsentEvent[] = [];
  readonly reviews: { phone: string; reason: string; providerMessageId?: string }[] = [];

  async markInboundSeen(id: string) {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    return true;
  }
  async saveInbound(msg: InboundMessage, raw: unknown) {
    this.inbound.push({ msg, raw });
  }
  async saveOutbound(msg: OutboundMessage, parts: { text: string; providerMessageId: string | null; error?: string }[]) {
    this.outbound.push({ msg, parts });
  }
  async saveDelivery(update: DeliveryUpdate) {
    this.deliveries.push(update);
  }
  async consentHistory(phone: string) {
    return this.consent.filter((c) => c.phone === phone);
  }
  async appendConsent(event: ConsentEvent) {
    this.consent.push(event);
  }
  async flagForReview(phone: string, reason: string, providerMessageId?: string) {
    this.reviews.push({ phone, reason, ...(providerMessageId ? { providerMessageId } : {}) });
  }
}
