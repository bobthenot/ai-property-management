/**
 * Channel adapter contract shared by SMS, email and voicemail.
 *
 * Provisional: the shared inbound pipeline (workflows.md W8) and outbound
 * executor (architecture.md §6) will own the final shape. Keep this file
 * small so the three channel threads can converge on it.
 */

export type Channel = "sms" | "email" | "voicemail";

export interface MediaRef {
  url: string;
  contentType: string;
}

/** A message received on any channel, normalized for the inbound pipeline. */
export interface InboundMessage {
  channel: Channel;
  providerMessageId: string;
  from: string;
  to: string;
  /** Body after redaction of sensitive numbers. The raw payload is stored separately. */
  body: string;
  media: MediaRef[];
  receivedAt: Date;
  /** Kinds of sensitive data removed from the body before storage. */
  redacted: string[];
}

/**
 * Why a message is being sent. The shared scheduler uses this for tiers and
 * quiet hours; the SMS adapter uses it for consent rules.
 */
export type SendPurpose =
  | "reply" // reply to a message the person sent (tier 1)
  | "safety" // fixed safety script (tier 1)
  | "keyword_confirmation" // STOP / START / HELP confirmations
  | "one_time_code"
  | "transactional" // status updates (tier 2)
  | "proactive" // reminders and notices (tier 3)
  | "landlord" // approvals, pages and digests to the landlord
  | "vendor"; // repair jobs to the owner's own maintenance contacts

export interface OutboundMessage {
  channel: Channel;
  /** Platform-side id; used as the idempotency key together with the attempt number. */
  id: string;
  to: string;
  from: string;
  body: string;
  media?: MediaRef[];
  purpose: SendPurpose;
}

export type DeliveryStatus = "queued" | "sent" | "delivered" | "failed" | "unknown";

export interface DeliveryUpdate {
  providerMessageId: string;
  status: DeliveryStatus;
  errorCode?: string;
  at: Date;
}
