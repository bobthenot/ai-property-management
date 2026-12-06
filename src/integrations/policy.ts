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

/**
 * Live channels release gate (consolidation, 3 December 2026). The agent
 * runtime can talk to real providers (Telnyx SMS, Resend email) and contact
 * real people: tenants, owners and contractors. That is not released:
 *   - founder_test (real founder messages and leases) is NOT approved for
 *     shared staging, and every workspace is synthetic or de-identified;
 *   - contractor dispatch has no recorded owner approval step yet;
 *   - the runtime holds a secret key with cross-workspace reach.
 * Until the founders release live channels (a reviewed code change to this
 * constant, not an environment variable), the runtime refuses to start with
 * a live provider, live sends, or a real inbound webhook. Fake providers and
 * the dry-run playground keep working.
 */
export const LIVE_CHANNELS_RELEASED = false as boolean;

export class LiveChannelsNotReleasedError extends Error {
  override name = "LiveChannelsNotReleasedError";
  constructor(readonly reasons: string[]) {
    super(
      `Live channels are not released in this build (${reasons.join("; ")}). ` +
        "Unset these settings to run with fake providers. See docs/platform/consolidation.md, release restrictions.",
    );
  }
}

/** What in this environment would connect the agent runtime to a real provider. */
export function liveChannelSettings(env: Record<string, string | undefined>): string[] {
  const on = (k: string) => (env[k] ?? "").trim() !== "";
  const reasons: string[] = [];
  if (env.SMS_LIVE_SENDS === "true") reasons.push("SMS_LIVE_SENDS=true");
  if (env.EMAIL_LIVE_SENDS === "true") reasons.push("EMAIL_LIVE_SENDS=true");
  if (on("TELNYX_API_KEY")) reasons.push("TELNYX_API_KEY is set");
  if (on("TELNYX_PUBLIC_KEY")) reasons.push("TELNYX_PUBLIC_KEY is set (real inbound webhook)");
  if (on("RESEND_API_KEY")) reasons.push("RESEND_API_KEY is set");
  return reasons;
}

/** Fails closed unless live channels are released. Call before building any provider. */
export function assertLiveChannelsAllowed(env: Record<string, string | undefined>, released: boolean = LIVE_CHANNELS_RELEASED): void {
  const reasons = liveChannelSettings(env);
  if (reasons.length && !released) throw new LiveChannelsNotReleasedError(reasons);
}
