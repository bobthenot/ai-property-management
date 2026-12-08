import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getAppConfig } from "@/lib/env";
import { createRequestClient, getSessionUser } from "@/lib/supabase/server";
import { agreementPdf, getConsentView } from "@/modules/paperwork";

/**
 * The owner's copy of a signed request as a PDF, built from the locked
 * records (published form, append-only signatures). Members only (RLS).
 */
export async function GET(_request: NextRequest, route: { params: Promise<{ workspaceId: string; requestId: string }> }) {
  const headers = { "Cache-Control": "private, no-store, max-age=0" };
  if (getAppConfig().status !== "ready") return NextResponse.json({ error: { code: "backend_unavailable" } }, { status: 503, headers });
  const { workspaceId, requestId } = await route.params;
  if (!z.uuid().safeParse(workspaceId).success || !z.uuid().safeParse(requestId).success) {
    return NextResponse.json({ error: { code: "not_found" } }, { status: 404, headers });
  }
  const supabase = await createRequestClient();
  if (!(await getSessionUser(supabase))) return NextResponse.json({ error: { code: "unauthenticated" } }, { status: 401, headers });
  const view = await getConsentView(supabase, workspaceId, requestId).catch(() => null);
  if (!view || !view.signatures.length) return NextResponse.json({ error: { code: "not_found" } }, { status: 404, headers });
  return new NextResponse(new Uint8Array(agreementPdf(view)), {
    headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="signed-${view.requestType}-agreement.pdf"` },
  });
}
