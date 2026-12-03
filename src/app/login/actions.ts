"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { log } from "@/lib/log";
import { createRequestClient } from "@/lib/supabase/server";

export interface LoginState {
  step: "email" | "code";
  email: string;
  message: string | null;
  error: string | null;
}

const emailSchema = z.email().max(254);
const codeSchema = z.string().regex(/^\d{6}$/);

/**
 * Invite-only email one-time code (ADR-0013 C: temporary synthetic-staging
 * exception to passkeys). `shouldCreateUser: false` means unknown addresses
 * never get an account, and the response is identical either way so the
 * form cannot be used to discover who is invited.
 */
export async function requestCode(_: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = emailSchema.safeParse(String(formData.get("email") ?? "").trim().toLowerCase());
  if (!parsed.success) {
    return { step: "email", email: "", message: null, error: "Enter a valid email address." };
  }
  const supabase = await createRequestClient();
  const { error } = await supabase.auth.signInWithOtp({ email: parsed.data, options: { shouldCreateUser: false } });
  if (error && error.status === 429) {
    return { step: "email", email: parsed.data, message: null, error: "Too many attempts. Wait a minute and try again." };
  }
  if (error) log.info("auth.otp_request_not_sent", { code: error.code ?? "unknown" });
  return {
    step: "code",
    email: parsed.data,
    message: "If this address has been invited, a 6-digit code is on its way. It expires in 10 minutes.",
    error: null,
  };
}

export async function verifyCode(state: LoginState, formData: FormData): Promise<LoginState> {
  const email = emailSchema.safeParse(String(formData.get("email") ?? state.email).trim().toLowerCase());
  const code = codeSchema.safeParse(String(formData.get("code") ?? "").replace(/\s/g, ""));
  if (!email.success || !code.success) {
    return { ...state, step: "code", error: "Enter the 6-digit code from the email.", message: null };
  }
  const supabase = await createRequestClient();
  const { error } = await supabase.auth.verifyOtp({ email: email.data, token: code.data, type: "email" });
  if (error) {
    return { step: "code", email: email.data, message: null, error: "That code is not valid or has expired." };
  }
  redirect("/workspaces");
}
