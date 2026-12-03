import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getAppConfig } from "@/lib/env";

/**
 * Runs before every page request:
 *  1. Generates a per-request CSP nonce (strict CSP, no inline scripts
 *     except Next's own nonce-tagged ones).
 *  2. Refreshes the Supabase session cookie and forwards the no-cache
 *     headers the SSR library requires on any response that sets auth
 *     cookies.
 *  3. Optimistically redirects signed-out visitors away from app routes.
 *
 * This is not the authorization boundary. Pages, route handlers and the
 * database (RLS + commands) verify identity and membership on every request.
 */

const PROTECTED_PREFIXES = ["/workspaces", "/w/"];

function buildCsp(nonce: string, supabaseUrl: string | null, https: boolean): string {
  const isDev = process.env.NODE_ENV === "development";
  const connect = ["'self'", supabaseUrl].filter(Boolean).join(" ");
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const config = getAppConfig();
  const supabaseUrl = config.status === "ready" ? config.supabaseUrl : null;
  const https = config.status === "ready" ? config.baseUrl.startsWith("https://") : request.nextUrl.protocol === "https:";
  const csp = buildCsp(nonce, supabaseUrl, https);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const pendingHeaders: Record<string, string> = {};

  let signedIn = false;
  if (config.status === "ready") {
    const supabase = createServerClient(config.supabaseUrl, config.supabasePublishableKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request: { headers: requestHeaders } });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          Object.assign(pendingHeaders, headers);
        },
      },
    });
    // Do not run code between client creation and getClaims(): it refreshes
    // an expiring session and verifies the token.
    const { data } = await supabase.auth.getClaims();
    signedIn = Boolean(data?.claims?.sub);
  }

  const path = request.nextUrl.pathname;
  if (config.status !== "ready" && (path === "/login" || PROTECTED_PREFIXES.some((p) => path.startsWith(p.replace(/\/$/, ""))))) {
    // Fixture-only preview: there is nothing to sign in to. Explain instead.
    const home = request.nextUrl.clone();
    home.pathname = "/";
    home.search = "";
    const redirect = NextResponse.redirect(home);
    redirect.headers.set("Content-Security-Policy", csp);
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  }
  if (!signedIn && PROTECTED_PREFIXES.some((p) => path === p.replace(/\/$/, "") || path.startsWith(p))) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    const redirect = NextResponse.redirect(loginUrl);
    for (const cookie of response.cookies.getAll()) {
      redirect.cookies.set(cookie);
    }
    redirect.headers.set("Content-Security-Policy", csp);
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  }

  response.headers.set("Content-Security-Policy", csp);
  for (const [key, value] of Object.entries(pendingHeaders)) {
    response.headers.set(key, value);
  }
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: API routes authenticate themselves and return JSON.
      source: "/((?!api|_next/static|_next/image|favicon.ico|robots.txt).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
