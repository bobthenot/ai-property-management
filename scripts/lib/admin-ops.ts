import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../../src/lib/supabase/database.types";

/**
 * Named admin operations (ADR-0013 C/D). Uses the Supabase secret key, which
 * exists only in the operator's shell for the duration of the operation and
 * never in the web runtime. Each operation calls a single database function
 * that only service_role may execute and that writes its own audit event.
 */

export type AdminClient = SupabaseClient<Database>;

export function createAdminClient(url: string, secretKey: string): AdminClient {
  return createClient<Database>(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function findUserByEmail(admin: AdminClient, email: string): Promise<string | null> {
  const target = email.trim().toLowerCase();
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`listUsers failed: ${error.message}`);
    const match = data.users.find((u) => u.email?.toLowerCase() === target);
    if (match) return match.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

/**
 * Creates (or reuses) an auth account for an invited person. The account
 * has no password: the person signs in with an email one-time code. No
 * workspace membership is created here.
 */
export async function ensureUser(admin: AdminClient, email: string): Promise<{ id: string; created: boolean }> {
  const existing = await findUserByEmail(admin, email);
  if (existing) return { id: existing, created: false };
  const { data, error } = await admin.auth.admin.createUser({ email: email.trim().toLowerCase(), email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message ?? "no user returned"}`);
  return { id: data.user.id, created: true };
}

export function requireWorkspaceId(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("Pass the workspace UUID printed by create-workspace.");
  }
  return value;
}

export async function createWorkspace(admin: AdminClient, name: string, slug: string) {
  const { data, error } = await admin.rpc("admin_create_workspace", { p_name: name, p_slug: slug });
  if (error) throw new Error(`admin_create_workspace failed: ${error.message}`);
  return data;
}

export async function grantMembership(
  admin: AdminClient,
  workspaceId: string,
  userId: string,
  role: "owner" | "admin" | "editor" | "viewer",
  displayName: string,
) {
  const { data, error } = await admin.rpc("admin_grant_membership", {
    p_workspace_id: workspaceId,
    p_user_id: userId,
    p_role: role,
    p_display_name: displayName,
  });
  if (error) throw new Error(`admin_grant_membership failed: ${error.message}`);
  return data;
}

export async function revokeMembership(admin: AdminClient, workspaceId: string, userId: string) {
  const { data, error } = await admin.rpc("admin_revoke_membership", { p_workspace_id: workspaceId, p_user_id: userId });
  if (error) throw new Error(`admin_revoke_membership failed: ${error.message}`);
  return data;
}
