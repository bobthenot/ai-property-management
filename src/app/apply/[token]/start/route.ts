import { NextResponse, type NextRequest } from "next/server";

import { createAnonClient } from "@/lib/supabase/anon";
import { startApplication } from "@/modules/screening";

/** Starts an application from the vacancy link; plain form post, no script needed. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await request.formData();
  const fullName = String(form.get("fullName") ?? "").trim().slice(0, 120);
  const phone = String(form.get("phone") ?? "").replace(/[^\d+]/g, "");
  const email = String(form.get("email") ?? "").trim().slice(0, 254);
  const language = form.get("language") === "es" ? "es" : "en";
  const back = (e: string) => NextResponse.redirect(new URL(`/apply/${encodeURIComponent(token)}?e=${e}`, request.url), 303);
  if (!fullName || (!phone && !email) || (phone && !/^\+[1-9]\d{6,14}$/.test(phone))) return back("invalid");
  try {
    const appToken = await startApplication(createAnonClient(), token, { fullName, phone, email, language });
    return NextResponse.redirect(new URL(`/a/${appToken}`, request.url), 303);
  } catch (err) {
    const code = (err as { code?: string }).code ?? "error";
    return back(code === "vacancy_not_open" || code === "vacancy_full" ? code : "invalid");
  }
}
