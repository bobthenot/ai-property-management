import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { requireReadyConfig } from "@/lib/env";

import type { Database } from "./database.types";

export type AppSupabaseClient = Awaited<ReturnType<typeof createRequestClient>>;

/**
 * Request-scoped Supabase client carrying the signed-in user's JWT, so RLS
 * and the database commands see the real actor. Create one per request;
 * never share or cache it across users. Uses the publishable key only.
 */
export async function createRequestClient() {
  const config = requireReadyConfig();
  const cookieStore = await cookies();
  return createServerClient<Database>(config.supabaseUrl, config.supabasePublishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot set cookies; the proxy refreshes the
          // session on the next request.
        }
      },
    },
  });
}

export interface SessionUser {
  id: string;
  email: string | null;
}

/**
 * Verified identity for this request. getClaims() validates the JWT
 * signature (locally for asymmetric keys, otherwise with the Auth server);
 * the unverified session object from cookies is never trusted.
 */
export async function getSessionUser(client: AppSupabaseClient): Promise<SessionUser | null> {
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims?.sub || data.claims.role !== "authenticated") {
    return null;
  }
  const email = typeof data.claims.email === "string" ? data.claims.email : null;
  return { id: data.claims.sub, email };
}
