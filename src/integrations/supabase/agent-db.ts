import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../../lib/supabase/database.types.js";

/**
 * The agent runtime's connection to Supabase.
 *
 * The agents (SMS test line, lease and legal CLIs) are a server process, not
 * a signed-in member, so they use the secret key. With it they can call only
 * the `agent_*` commands (supabase/migrations/20261203220100_agent_commands.sql):
 * service_role has no table privileges, and every command checks scope,
 * writes the audit trail and the event outbox, and returns stable error codes.
 *
 * Server-side only. Never ship the secret key to a browser or to Vercel.
 */

export type AgentClient = SupabaseClient<Database>;
type Functions = Database["public"]["Functions"];
export type AgentFunction = Extract<keyof Functions, `agent_${string}`>;

export class AgentDbError extends Error {
  constructor(
    readonly fn: string,
    readonly code: string,
    readonly status: number | null,
    readonly detail: string | null,
  ) {
    super(`${fn}: ${code}${detail ? ` ${detail}` : ""}`);
    this.name = "AgentDbError";
  }
}

export interface AgentDbConfig {
  url: string;
  secretKey: string;
}

/** Reads SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SECRET_KEY. */
export function agentDbConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AgentDbConfig {
  const url = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = env.SUPABASE_SECRET_KEY;
  if (!url) throw new Error("Set SUPABASE_URL to the Supabase project URL (local: http://127.0.0.1:54321)");
  if (!secretKey) throw new Error("Set SUPABASE_SECRET_KEY (sb_secret_...); it stays in .env.sms on this machine only");
  return { url, secretKey };
}

export function createAgentClient(config: AgentDbConfig = agentDbConfigFromEnv()): AgentClient {
  return createClient<Database>(config.url, config.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Calls an agent command and returns its result, or throws AgentDbError. */
export async function call<F extends AgentFunction>(
  db: AgentClient,
  fn: F,
  args: Functions[F]["Args"],
): Promise<Functions[F]["Returns"]> {
  // The generated overloads don't narrow well across a union of names.
  const { data, error, status } = await (db.rpc as unknown as (
    f: string,
    a: unknown,
  ) => Promise<{ data: unknown; error: { message: string; details?: string | null } | null; status: number }>)(fn, args);
  if (error) throw new AgentDbError(fn, error.message, status ?? null, error.details ?? null);
  return data as Functions[F]["Returns"];
}

/** Is this a 409 version conflict from a command? */
export function isVersionConflict(err: unknown): boolean {
  return err instanceof AgentDbError && err.code === "version_conflict";
}
