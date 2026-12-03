import { call, type AgentClient } from "../supabase/agent-db.js";
import type { DeliveryUpdate, InboundMessage, OutboundMessage } from "../channels/types.js";
import type { ConsentEvent } from "./consent.js";
import type { SmsStore } from "./store.js";

/**
 * SmsStore on Supabase, bound to one platform number (a channel endpoint).
 * Messages, their parts and delivery status, consent history and review
 * flags all go through the agent commands; nothing is kept in memory.
 */
export class SupabaseSmsStore implements SmsStore {
  constructor(
    private readonly db: AgentClient,
    readonly endpointId: string,
  ) {}

  async markInboundSeen(providerMessageId: string): Promise<boolean> {
    return (await call(this.db, "agent_mark_inbound_seen", {
      p_endpoint_id: this.endpointId,
      p_provider_message_id: providerMessageId,
    })) as boolean;
  }

  async saveInbound(msg: InboundMessage, raw: unknown): Promise<void> {
    await call(this.db, "agent_record_inbound", {
      p_endpoint_id: this.endpointId,
      p_message: {
        providerMessageId: msg.providerMessageId,
        from: msg.from,
        to: msg.to,
        body: msg.body,
        media: msg.media.map((m) => ({ url: m.url, contentType: m.contentType })),
        redacted: msg.redacted,
        receivedAt: msg.receivedAt.toISOString(),
      },
      // The raw provider payload is kept privately (members can't read it).
      ...(raw === undefined ? {} : { p_raw: raw as never }),
    });
  }

  async saveOutbound(
    msg: OutboundMessage,
    parts: { text: string; providerMessageId: string | null; error?: string }[],
  ): Promise<void> {
    await call(this.db, "agent_record_outbound", {
      p_endpoint_id: this.endpointId,
      p_message: {
        id: msg.id,
        to: msg.to,
        from: msg.from,
        body: msg.body,
        media: (msg.media ?? []).map((m) => ({ url: m.url, contentType: m.contentType })),
        purpose: msg.purpose,
      },
      p_parts: parts.map((p) => ({ text: p.text, providerMessageId: p.providerMessageId, ...(p.error ? { error: p.error } : {}) })),
    });
  }

  async saveDelivery(update: DeliveryUpdate): Promise<void> {
    await call(this.db, "agent_record_delivery", {
      p_endpoint_id: this.endpointId,
      p_provider_message_id: update.providerMessageId,
      p_status: update.status,
      p_error_code: update.errorCode ?? (null as unknown as string),
      p_at: update.at.toISOString(),
    });
  }

  async consentHistory(phone: string): Promise<ConsentEvent[]> {
    const rows = (await call(this.db, "agent_consent_history", { p_endpoint_id: this.endpointId, p_address: phone })) as {
      phone: string;
      status: ConsentEvent["status"];
      method: ConsentEvent["method"];
      sourceMessageId: string | null;
      at: string;
    }[];
    return rows.map((r) => ({
      phone: r.phone,
      status: r.status,
      method: r.method,
      ...(r.sourceMessageId ? { sourceMessageId: r.sourceMessageId } : {}),
      at: new Date(r.at),
    }));
  }

  async appendConsent(event: ConsentEvent): Promise<void> {
    await call(this.db, "agent_append_consent", {
      p_endpoint_id: this.endpointId,
      p_address: event.phone,
      p_status: event.status,
      p_method: event.method,
      p_source_message_id: event.sourceMessageId ?? (null as unknown as string),
      p_at: event.at.toISOString(),
    });
  }

  async flagForReview(phone: string, reason: string, providerMessageId?: string): Promise<void> {
    await call(this.db, "agent_flag_for_review", {
      p_endpoint_id: this.endpointId,
      p_address: phone,
      p_reason: reason,
      ...(providerMessageId ? { p_provider_message_id: providerMessageId } : {}),
    });
  }
}
