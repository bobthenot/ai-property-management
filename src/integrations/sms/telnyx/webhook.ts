import { createPublicKey, verify } from "node:crypto";
import type { DeliveryStatus, MediaRef } from "../../channels/types.js";
import { redactSensitive } from "../format.js";
import type { ProviderEvent } from "../provider.js";

/**
 * Telnyx messaging webhooks (API v2).
 *
 * Signature: Ed25519 over `${telnyx-timestamp}|${raw body}`, sent in the
 * `telnyx-signature-ed25519` header (base64). The public key is the base64
 * key shown in the Telnyx portal. Check these details against the current
 * Telnyx docs before going live.
 */

export const MAX_CLOCK_SKEW_SECONDS = 300;

// DER prefix for a raw 32-byte Ed25519 public key (SubjectPublicKeyInfo).
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function verifyTelnyxSignature(opts: {
  rawBody: string;
  signature: string | undefined;
  timestamp: string | undefined;
  publicKeyBase64: string;
  now?: Date;
}): { ok: true } | { ok: false; reason: string } {
  const { rawBody, signature, timestamp, publicKeyBase64 } = opts;
  if (!signature || !timestamp) return { ok: false, reason: "missing signature headers" };
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: "bad timestamp" };
  const nowSec = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSec - ts) > MAX_CLOCK_SKEW_SECONDS) return { ok: false, reason: "stale timestamp" };

  const rawKey = Buffer.from(publicKeyBase64, "base64");
  if (rawKey.length !== 32) return { ok: false, reason: "public key must be 32 bytes" };
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, rawKey]),
    format: "der",
    type: "spki",
  });
  const ok = verify(null, Buffer.from(`${timestamp}|${rawBody}`), key, Buffer.from(signature, "base64"));
  return ok ? { ok: true } : { ok: false, reason: "signature mismatch" };
}

interface TelnyxPhone {
  phone_number: string;
  status?: string;
}

interface TelnyxMessagePayload {
  id: string;
  direction?: string;
  from: TelnyxPhone;
  to: TelnyxPhone[];
  text?: string;
  media?: { url: string; content_type?: string }[];
  errors?: { code?: string; title?: string }[];
  received_at?: string;
  completed_at?: string;
}

interface TelnyxEnvelope {
  data?: {
    event_type?: string;
    occurred_at?: string;
    payload?: TelnyxMessagePayload;
  };
}

const STATUS_MAP: Record<string, DeliveryStatus> = {
  queued: "queued",
  sending: "queued",
  sent: "sent",
  delivered: "delivered",
  sending_failed: "failed",
  delivery_failed: "failed",
  delivery_unconfirmed: "unknown",
};

/** Parse a verified Telnyx webhook body into a provider event. */
export function parseTelnyxEvent(rawBody: string): ProviderEvent {
  const env = JSON.parse(rawBody) as TelnyxEnvelope;
  const eventType = env.data?.event_type ?? "unknown";
  const p = env.data?.payload;
  const at = new Date(env.data?.occurred_at ?? Date.now());
  if (!p) return { type: "ignored", eventType };

  if (eventType === "message.received") {
    const media: MediaRef[] = (p.media ?? []).map((m) => ({
      url: m.url,
      contentType: m.content_type ?? "application/octet-stream",
    }));
    const { text, redacted } = redactSensitive(p.text ?? "");
    return {
      type: "inbound",
      // The stored raw envelope carries the REDACTED text only, so a card or
      // bank number removed from the message is not kept in the raw payload.
      raw: { ...env, data: { ...env.data, payload: { ...p, text } } },
      message: {
        channel: "sms",
        providerMessageId: p.id,
        from: p.from.phone_number,
        to: p.to[0]?.phone_number ?? "",
        body: text,
        media,
        receivedAt: new Date(p.received_at ?? at),
        redacted,
      },
    };
  }

  if (eventType === "message.sent" || eventType === "message.finalized") {
    const raw = p.to[0]?.status ?? "unknown";
    const err = p.errors?.[0];
    return {
      type: "status",
      raw: env,
      update: {
        providerMessageId: p.id,
        status: STATUS_MAP[raw] ?? "unknown",
        ...(err?.code ? { errorCode: err.code } : {}),
        at,
      },
    };
  }

  return { type: "ignored", eventType };
}
