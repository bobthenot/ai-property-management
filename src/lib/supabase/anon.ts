import "server-only";

import { createClient } from "@supabase/supabase-js";

import { requireReadyConfig } from "@/lib/env";

import type { Database } from "./database.types";

/**
 * A Supabase client with no user: the publishable key only, no cookies, no
 * session. For people who are not signed in (applicants), whose access is a
 * random link token checked by the database's applicant functions.
 */
export function createAnonClient() {
  const config = requireReadyConfig();
  return createClient<Database>(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
