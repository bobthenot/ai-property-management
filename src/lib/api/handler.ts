import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { ConfigurationError, getAppConfig } from "@/lib/env";
import { log } from "@/lib/log";
import { createRequestClient, getSessionUser, type AppSupabaseClient, type SessionUser } from "@/lib/supabase/server";
import { DomainError, type ApiErrorStatus } from "@/modules/governance";
import { idempotencyKey as idempotencyKeySchema } from "@/modules/records";

/**
 * Shared wrapper for /api/v1 route handlers (contract §6):
 *  - correlation ID on every response;
 *  - same-origin and JSON-only checks on state-changing requests (cookie
 *    sessions must not be usable cross-site);
 *  - verified identity (401 otherwise); membership is enforced by RLS and
 *    the database commands;
 *  - UUID route params (a malformed ID is a 404, not a 500);
 *  - stable error bodies with no internal detail; private, no-store caching.
 */

export interface ApiContext<P extends string> {
  request: NextRequest;
  correlationId: string;
  supabase: AppSupabaseClient;
  user: SessionUser;
  params: Record<P, string>;
  idempotencyKey: string | null;
}

type RouteParams = { params: Promise<Record<string, string | string[] | undefined>> };

const MAX_BODY_BYTES = 64 * 1024;
const uuid = z.uuid();

function noStoreHeaders(correlationId: string): HeadersInit {
  return {
    "Cache-Control": "private, no-store, max-age=0",
    "X-Correlation-Id": correlationId,
  };
}

export function apiError(
  status: ApiErrorStatus,
  code: string,
  correlationId: string,
  details: Record<string, unknown> = {},
): NextResponse {
  return NextResponse.json(
    { error: { code, correlationId, ...(Object.keys(details).length ? { details } : {}) } },
    { status, headers: noStoreHeaders(correlationId) },
  );
}

function isSameOrigin(request: NextRequest, baseUrl: string): boolean {
  const expected = new URL(baseUrl).origin;
  const origin = request.headers.get("origin");
  if (origin) return origin === expected;
  // Browsers always send Origin on cross-site POST/PATCH/DELETE; non-browser
  // clients without cookies cannot authenticate anyway. Fall back to the
  // Fetch Metadata header when present.
  const site = request.headers.get("sec-fetch-site");
  return site === null || site === "same-origin" || site === "none";
}

export async function readJson<T extends z.ZodType>(request: NextRequest, schema: T, opts: { maxBytes?: number } = {}): Promise<z.infer<T>> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new DomainError(415, "unsupported_media_type");
  }
  const text = await request.text();
  if (text.length > (opts.maxBytes ?? MAX_BODY_BYTES)) throw new DomainError(413, "payload_too_large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new DomainError(400, "invalid_json");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const fields = Object.fromEntries(
      parsed.error.issues.map((issue) => [issue.path.join(".") || "_", issue.message]),
    );
    throw new DomainError(422, "validation_failed", { fields });
  }
  return parsed.data;
}

export function apiRoute<P extends string>(
  options: { params: readonly P[]; mutation?: boolean },
  handler: (ctx: ApiContext<P>) => Promise<{ status?: number; body: unknown }>,
) {
  return async (request: NextRequest, route: RouteParams): Promise<NextResponse> => {
    const correlationId = crypto.randomUUID();
    try {
      const config = getAppConfig();
      if (config.status !== "ready") return apiError(503, "backend_unavailable", correlationId);

      if (options.mutation && !isSameOrigin(request, config.baseUrl)) {
        return apiError(403, "cross_origin_request", correlationId);
      }

      const raw = await route.params;
      const params = {} as Record<P, string>;
      for (const name of options.params) {
        const value = raw[name];
        if (typeof value !== "string" || !uuid.safeParse(value).success) {
          return apiError(404, "not_found", correlationId);
        }
        params[name] = value;
      }

      const supabase = await createRequestClient();
      const user = await getSessionUser(supabase);
      if (!user) return apiError(401, "unauthenticated", correlationId);

      const headerKey = request.headers.get("idempotency-key");
      let idempotencyKey: string | null = null;
      if (headerKey !== null) {
        const parsedKey = idempotencyKeySchema.safeParse(headerKey);
        if (!parsedKey.success) return apiError(422, "invalid_idempotency_key", correlationId);
        idempotencyKey = parsedKey.data;
      }

      const result = await handler({ request, correlationId, supabase, user, params, idempotencyKey });
      return NextResponse.json(result.body, { status: result.status ?? 200, headers: noStoreHeaders(correlationId) });
    } catch (error) {
      if (error instanceof DomainError) {
        if (error.status >= 500) log.error("api.domain_error", { correlationId, code: error.code });
        return apiError(error.status, error.code, correlationId, error.details);
      }
      if (error instanceof ConfigurationError) {
        log.error("api.configuration_error", { correlationId });
        return apiError(503, "backend_unavailable", correlationId);
      }
      log.error("api.unhandled_error", {
        correlationId,
        errorName: error instanceof Error ? error.name : typeof error,
      });
      return apiError(500, "internal_error", correlationId);
    }
  };
}
