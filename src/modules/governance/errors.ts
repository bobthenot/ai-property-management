/**
 * Stable error contract shared by the database commands, the HTTP API and
 * integration clients (contract §6): 401 unauthenticated, 403/404
 * unauthorized without existence leakage, 409 stale or duplicate, 422
 * invalid. Messages are machine codes; details never carry sensitive text.
 */

export type ApiErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 500 | 503;

export class DomainError extends Error {
  override name = "DomainError";
  constructor(
    readonly status: ApiErrorStatus,
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

/** Keys of the database error detail that may be shown to clients. */
const SAFE_DETAIL_KEYS = new Set(["field", "entity", "current_version", "required_role", "max_depth", "state", "row"]);

function safeDetails(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2000) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([key, value]) =>
          SAFE_DETAIL_KEYS.has(key) && (typeof value === "string" || typeof value === "number" || value === null),
      ),
    );
  } catch {
    return {};
  }
}

const CODE_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

export interface PostgrestLikeError {
  code?: string | null;
  message?: string | null;
  details?: string | null;
}

/** Maps a PostgREST/Postgres error onto the API contract. */
export function fromDatabaseError(error: PostgrestLikeError): DomainError {
  const code = error.code ?? "";
  const message = error.message ?? "";

  const pt = /^PT(\d{3})$/.exec(code);
  if (pt) {
    const status = Number(pt[1]);
    const allowed: ApiErrorStatus[] = [400, 401, 403, 404, 409, 422];
    const safeStatus = (allowed as number[]).includes(status) ? (status as ApiErrorStatus) : 500;
    const safeCode = CODE_PATTERN.test(message) ? message : "request_failed";
    return new DomainError(safeStatus, safeCode, safeDetails(error.details));
  }

  switch (code) {
    case "PGRST116":
      return new DomainError(404, "not_found");
    case "PGRST301":
    case "PGRST302":
    case "PGRST303":
      return new DomainError(401, "unauthenticated");
    case "42501":
      return new DomainError(403, "forbidden");
    case "23505":
      return new DomainError(409, "duplicate");
    case "23503":
      return new DomainError(422, "invalid_reference");
    case "23502":
    case "23514":
    case "22P02":
    case "22007":
    case "22008":
    case "22001":
      return new DomainError(422, "invalid_field");
    default:
      return new DomainError(500, "internal_error");
  }
}

export function isVersionConflict(error: unknown): error is DomainError {
  return error instanceof DomainError && error.code === "version_conflict";
}
