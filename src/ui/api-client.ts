"use client";

/**
 * Browser helper for the versioned API. Sends JSON with the session cookie
 * (same origin only) and returns a typed result instead of throwing.
 */

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      code: string;
      details: Record<string, unknown>;
      correlationId: string | null;
    };

export async function apiRequest<T>(
  url: string,
  init: { method?: "GET" | "POST" | "PATCH"; body?: unknown; idempotencyKey?: string } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 0, code: "network_error", details: {}, correlationId: null };
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (response.ok) return { ok: true, status: response.status, data: payload as T };
  const error = (payload as { error?: { code?: string; details?: Record<string, unknown>; correlationId?: string } })?.error;
  return {
    ok: false,
    status: response.status,
    code: error?.code ?? "request_failed",
    details: error?.details ?? {},
    correlationId: error?.correlationId ?? response.headers.get("x-correlation-id"),
  };
}

const MESSAGES: Record<string, string> = {
  unauthenticated: "Your session has ended. Sign in again to continue.",
  forbidden: "Your role in this workspace does not allow this change.",
  not_found: "This record no longer exists or you no longer have access to it.",
  version_conflict: "Someone else changed this record since you opened it.",
  duplicate: "A record with the same name already exists here.",
  invalid_reference: "One of the selected records is not part of this property.",
  invalid_field: "One of the values is not valid.",
  validation_failed: "Please correct the highlighted fields.",
  space_cycle: "A space cannot be placed inside itself or one of its own sub-spaces.",
  space_tree_too_deep: "Spaces can be nested at most 12 levels deep.",
  space_has_active_children: "Archive or move the spaces inside this one first.",
  space_has_active_assets: "Move or retire the assets recorded in this space first.",
  parent_archived: "The chosen parent space is archived.",
  space_archived: "The chosen space is archived.",
  property_archived: "This property is archived. Restore it before editing.",
  invalid_timezone: "Use an IANA time zone such as Australia/Sydney.",
  address_lookup_unavailable: "Address search is not set up here. Type the address and choose the country settings below.",
  address_lookup_failed: "Address search is not responding. Type the address and choose the country settings below.",
  idempotency_key_reused: "This request was already submitted with different values. Reload and try again.",
  request_in_progress: "The same request is still being processed. Try again in a moment.",
  cannot_change_own_membership: "You cannot change your own role or access.",
  owner_role_requires_owner: "Only an owner can grant or change the owner role.",
  last_owner: "A workspace must keep at least one active owner.",
  membership_not_active: "This membership is no longer active.",
  cross_origin_request: "The request was blocked because it did not come from this application.",
  backend_unavailable: "The data service is not available in this environment.",
  network_error: "Network error. Check your connection and try again.",
  internal_error: "Something went wrong. The error has been logged.",
  // Phase 2: tenancies, money, maintenance and approvals.
  activation_blocked: "This agreement cannot be activated yet. Resolve the items listed.",
  lease_not_under_review: "This agreement is already in force. Changes need an amendment.",
  reason_required: "Say why you are entering or changing this value (at least 10 characters).",
  amendment_pending: "An amendment for this tenancy is already under review.",
  lease_already_recorded: "This file is already recorded for this property.",
  intake_activated: "This agreement has already been activated.",
  tenancy_not_active: "This tenancy is not active.",
  space_exclusively_held: "Another agreement already has this space (exclusively, or you chose exclusive use of a shared space).",
  right_not_active: "This room or space is no longer on the agreement.",
  notice_already_active: "There is already an active notice for this tenancy.",
  possible_duplicate_payment: "A payment with the same date, amount and reference is already recorded. Confirm it is a separate payment.",
  duplicate_transaction: "This bank transaction is already recorded.",
  duplicates_unresolved: "Some rows look like payments already recorded. Choose keep or skip for each.",
  payment_reversed: "This payment has already been reversed.",
  expense_void: "This expense is void.",
  invalid_transition: "That step is not possible from the current status.",
  case_closed: "This case is closed.",
  quote_not_open: "This quote has already been decided.",
  quote_expired: "This quote has expired. Ask for a new one.",
  request_already_on_case: "This request is already on a case.",
  action_open: "There is already a message waiting for approval for this.",
  action_not_awaiting_approval: "This action is no longer waiting for approval.",
  action_subject_closed: "What this action was for has closed, so it cannot be approved.",
  payload_changed: "The message changed after you opened it. Reload and review it again.",
  action_not_unknown: "This outcome is already settled.",
};

export function errorMessage(code: string, correlationId?: string | null): string {
  const base = MESSAGES[code] ?? "The request could not be completed.";
  return correlationId && (code === "internal_error" || !MESSAGES[code]) ? `${base} Reference: ${correlationId}` : base;
}

/** Field-level errors from a 422 response, keyed by API field name. */
export function fieldErrors(result: ApiResult<unknown>): Record<string, string> {
  if (result.ok) return {};
  const fields = result.details.fields;
  if (fields && typeof fields === "object") return fields as Record<string, string>;
  const field = result.details.field;
  if (typeof field === "string") {
    const camel = field.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    return { [camel]: errorMessage(result.code) };
  }
  return {};
}

export function newIdempotencyKey(): string {
  return `ui-${crypto.randomUUID()}`;
}
