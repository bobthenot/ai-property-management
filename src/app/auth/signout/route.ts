import { NextResponse, type NextRequest } from "next/server";

import { getAppConfig } from "@/lib/env";
import { createRequestClient } from "@/lib/supabase/server";

/** Sign out (POST only, same origin). Clears the session cookies. */
export async function POST(request: NextRequest) {
  const config = getAppConfig();
  const target = new URL("/login", request.url);
  if (config.status !== "ready") return NextResponse.redirect(target, 303);
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(config.baseUrl).origin) {
    return NextResponse.json({ error: { code: "cross_origin_request" } }, { status: 403 });
  }
  const supabase = await createRequestClient();
  await supabase.auth.signOut({ scope: "local" });
  return NextResponse.redirect(target, { status: 303, headers: { "Cache-Control": "private, no-store" } });
}
