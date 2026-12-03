/**
 * External action gate (brief §37, ADR-0013 G). Enforced in backend code,
 * not by hiding buttons: there is no outbound adapter registered, and asking
 * for one fails closed. Mirrors the database gates (properties cannot enable
 * external actions; no consumer with external effects can be enabled).
 */

export type ExternalActionKind =
  | "send_sms"
  | "send_email"
  | "place_call"
  | "dispatch_contractor"
  | "take_payment"
  | "create_charge"
  | "serve_notice"
  | "decide_applicant";

export class ExternalActionsDisabledError extends Error {
  override name = "ExternalActionsDisabledError";
  constructor(readonly action: ExternalActionKind) {
    super(`external_actions_disabled:${action}`);
  }
}

/** Registered outbound adapters. Intentionally empty in this release. */
const OUTBOUND_ADAPTERS: Partial<Record<ExternalActionKind, never>> = Object.freeze({});

export function externalActionsEnabled(): false {
  return false;
}

export function requireOutboundAdapter(action: ExternalActionKind): never {
  void OUTBOUND_ADAPTERS[action];
  throw new ExternalActionsDisabledError(action);
}
