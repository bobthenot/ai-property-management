import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { createAdminClient, grantMembership, type AdminClient } from "../../scripts/lib/admin-ops";
import { readLocalStack, type LocalStack } from "../../scripts/lib/local-stack";
import type { Database } from "../../src/lib/supabase/database.types";

/**
 * Test support for the LOCAL stack only (readLocalStack refuses any
 * non-loopback API). Every run creates its own users and workspaces with
 * random, synthetic identities, so runs never share state or credentials.
 */

export type UserClient = SupabaseClient<Database>;

export interface TestUser {
  key: string;
  email: string;
  id: string;
  password: string;
}

let stackCache: LocalStack | undefined;
export function stack(): LocalStack {
  stackCache ??= readLocalStack();
  return stackCache;
}

export function admin(): AdminClient {
  return createAdminClient(stack().apiUrl, stack().secretKey);
}

export const runId = randomUUID().slice(0, 8);

export async function createTestUser(key: string, withPassword = true): Promise<TestUser> {
  const email = `${key}-${runId}@example.test`;
  const password = withPassword ? `Aa1-${randomUUID()}` : "";
  const { data, error } = await admin().auth.admin.createUser({
    email,
    email_confirm: true,
    ...(withPassword ? { password } : {}),
  });
  if (error || !data.user) throw new Error(`createUser ${key}: ${error?.message}`);
  return { key, email, id: data.user.id, password };
}

export function anonClient(): UserClient {
  return createClient<Database>(stack().apiUrl, stack().publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function signIn(user: TestUser): Promise<UserClient> {
  const client = anonClient();
  const { error } = await client.auth.signInWithPassword({ email: user.email, password: user.password });
  if (error) throw new Error(`signIn ${user.key}: ${error.message}`);
  return client;
}

export async function createWorkspace(label: string) {
  const { data, error } = await admin().rpc("admin_create_workspace", {
    p_name: `${label} ${runId} (synthetic)`,
    p_slug: `${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${runId}`,
  });
  if (error || !data) throw new Error(`admin_create_workspace: ${error?.message}`);
  return data;
}

export async function grant(workspaceId: string, user: TestUser, role: "owner" | "admin" | "editor" | "viewer", name: string) {
  return grantMembership(admin(), workspaceId, user.id, role, name);
}

/** Latest one-time code emailed to an address (local Mailpit only). */
export async function latestOtpCode(email: string, since: Date, timeoutMs = 20_000): Promise<string> {
  const mailpit = stack().mailpitUrl;
  if (!mailpit) throw new Error("Mailpit is not running in the local stack.");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const search = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const body = (await search.json()) as { messages?: { ID: string; Created: string }[] };
    const latest = body.messages?.find((m) => new Date(m.Created).getTime() >= since.getTime() - 1000);
    if (latest) {
      const message = (await (await fetch(`${mailpit}/api/v1/message/${latest.ID}`)).json()) as { Text: string };
      const code = /\b(\d{6})\b/.exec(message.Text)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No sign-in code for ${email}`);
}
