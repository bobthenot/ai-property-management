import "server-only";

import { notFound, redirect } from "next/navigation";

import { getAppConfig } from "@/lib/env";
import { createRequestClient, getSessionUser, type AppSupabaseClient, type SessionUser } from "@/lib/supabase/server";
import { DomainError } from "@/modules/governance";

export interface PageSession {
  supabase: AppSupabaseClient;
  user: SessionUser;
}

/** Verified session for a page, or a redirect to sign-in. */
export async function requirePageSession(): Promise<PageSession> {
  const config = getAppConfig();
  if (config.status !== "ready") redirect("/");
  const supabase = await createRequestClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");
  return { supabase, user };
}

/**
 * Runs a page data loader. Not-found and forbidden both render the same 404
 * page, so URL guessing reveals nothing about records in other workspaces.
 */
export async function loadOrNotFound<T>(loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch (error) {
    if (error instanceof DomainError && (error.status === 404 || error.status === 403)) notFound();
    throw error;
  }
}

export function canEdit(role: string): boolean {
  return role === "owner" || role === "admin" || role === "editor";
}

export function canManageMembers(role: string): boolean {
  return role === "owner" || role === "admin";
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Route IDs must be UUIDs; anything else is simply not found. */
export function requireUuid(value: string): string {
  if (!UUID_PATTERN.test(value)) notFound();
  return value;
}
