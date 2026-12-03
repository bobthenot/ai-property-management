import { NextResponse } from "next/server";

import { getAppConfig } from "@/lib/env";
import { createRequestClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Hosted synthetic staging only. The SSR client exchanges the PKCE code
 * using the verifier cookie set when the link was requested. Never accept
 * a redirect target from the URL, and never expose or log auth errors. */
export async function GET(request: Request) {
  const config = getAppConfig();
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
  if (config.status !== "ready" || config.appEnv !== "staging") {
    return new Response(null, { status: 303, headers: { ...headers, Location: "/" } });
  }
  const finish = (path: string) => NextResponse.redirect(new URL(path, config.baseUrl), { status: 303, headers });
  const url = new URL(request.url);
  const params = url.searchParams;
  const codes = params.getAll("code");
  if (url.origin !== new URL(config.baseUrl).origin || codes.length !== 1 || !codes[0]?.trim() || codes[0].length > 2048 || params.has("error") || params.has("error_code")) {
    return finish("/login?error=link");
  }
  try {
    const supabase = await createRequestClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(codes[0]);
    if (!error && data.session) return finish("/workspaces");
  } catch {
    // No raw auth errors, credentials or codes in application logs.
  }
  return finish("/login?error=link");
}
