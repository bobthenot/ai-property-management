import type { SendPurpose } from "../channels/types.js";

/**
 * SMS consent per tenant per platform number. History is append-only; the
 * latest event decides the status. Proof of consent must outlive the tenancy.
 */

export type ConsentStatus = "pending" | "opted_in" | "opted_out";

export type ConsentMethod =
  | "first_reply" // tenant texted the number
  | "keyword" // STOP or START
  | "landlord_recorded"; // landlord recorded written consent at onboarding

export interface ConsentEvent {
  phone: string;
  status: Exclude<ConsentStatus, "pending">;
  method: ConsentMethod;
  sourceMessageId?: string;
  at: Date;
}

export function currentStatus(history: readonly ConsentEvent[]): ConsentStatus {
  const last = [...history].sort((a, b) => a.at.getTime() - b.at.getTime()).at(-1);
  return last ? last.status : "pending";
}

export type SendDecision = { allowed: true } | { allowed: false; reason: string };

/**
 * Whether a message with this purpose may go to this number by SMS.
 * Landlord texts are covered by the landlord's own sign-up and are not
 * checked here.
 */
export function canSendSms(status: ConsentStatus, purpose: SendPurpose): SendDecision {
  if (purpose === "landlord") return { allowed: true };
  // The owner's maintenance contacts are business contacts the owner put on
  // file; they never text in first. A STOP from them still stops jobs by SMS.
  if (purpose === "vendor") {
    return status === "opted_out" ? { allowed: false, reason: "contact opted out of SMS" } : { allowed: true };
  }
  if (status === "opted_out") {
    // One confirmation after STOP is allowed; nothing else goes by SMS.
    // Safety follow-ups after STOP go by email and a phone call instead
    // (rule key messaging.safety_after_opt_out, default false).
    if (purpose === "keyword_confirmation") return { allowed: true };
    return { allowed: false, reason: "tenant opted out of SMS" };
  }
  if (status === "pending") {
    // Before consent: only keyword confirmations and one-time codes the
    // person requested. Everything else goes by email.
    if (purpose === "keyword_confirmation" || purpose === "one_time_code") {
      return { allowed: true };
    }
    return { allowed: false, reason: "no SMS consent yet" };
  }
  return { allowed: true };
}

/**
 * The consent event, if any, implied by an inbound text. A tenant who texts
 * the number has opted in, unless the text is STOP.
 */
export function consentFromInbound(
  status: ConsentStatus,
  keyword: "stop" | "start" | "help" | null,
  phone: string,
  messageId: string,
  at: Date,
): ConsentEvent | null {
  if (keyword === "stop") {
    return status === "opted_out"
      ? null
      : { phone, status: "opted_out", method: "keyword", sourceMessageId: messageId, at };
  }
  if (keyword === "start") {
    return status === "opted_in"
      ? null
      : { phone, status: "opted_in", method: "keyword", sourceMessageId: messageId, at };
  }
  if (keyword === "help") return null;
  if (status === "pending") {
    return { phone, status: "opted_in", method: "first_reply", sourceMessageId: messageId, at };
  }
  // An opted-out tenant who texts again without START stays opted out:
  // reply by email, and the landlord sees the message.
  return null;
}
