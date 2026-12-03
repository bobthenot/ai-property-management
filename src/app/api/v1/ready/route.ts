import { NextResponse } from "next/server";

import { checkReadiness } from "@/lib/readiness";

/**
 * Readiness: can this deployment serve requests right now? Unlike
 * /api/v1/health (liveness and configuration only), this contacts Supabase
 * Auth and the database through the public probe. 200 when ready, 503
 * otherwise. Public, cheap, and free of record data or error detail.
 */
export async function GET() {
  const result = await checkReadiness();
  const revision = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.APP_REVISION ?? "local").slice(0, 12);
  return NextResponse.json(
    { ...result, revision },
    { status: result.status === "ready" ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
