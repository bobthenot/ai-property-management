"use client";

import { useActionState } from "react";
import { useRouter } from "next/navigation";

import { Field } from "@/ui/field";
import { Notice } from "@/ui/primitives";

import { requestCode, verifyCode, type LoginState } from "./actions";

const initial: LoginState = { step: "email", email: "", message: null, error: null };

export function LoginForm({ hostedLink = false }: { hostedLink?: boolean }) {
  const router = useRouter();
  const [requestState, request, requesting] = useActionState(requestCode, initial);
  const [verifyState, verify, verifying] = useActionState(verifyCode, initial);
  const onCodeStep = requestState.step === "code";
  const error = (onCodeStep ? verifyState.error : null) ?? requestState.error;

  if (requestState.step === "link") {
    return (
      <div className="form">
        {requestState.message && <Notice tone="info">{requestState.message}</Notice>}
        <button type="button" className="btn" onClick={() => router.push("/login")}>
          Request a new link
        </button>
      </div>
    );
  }

  if (!onCodeStep) {
    return (
      <form action={request} className="form" noValidate>
        <Field label="Email address" error={requestState.error ?? undefined}>
          {(p) => <input {...p} className="input" type="email" name="email" autoComplete="email" required defaultValue={requestState.email} />}
        </Field>
        <div className="form-actions">
          <button className="btn btn-primary" type="submit" disabled={requesting}>
            {requesting ? "Sending…" : hostedLink ? "Email me a sign-in link" : "Email me a sign-in code"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form action={verify} className="form" noValidate>
      {requestState.message && <Notice tone="info">{requestState.message}</Notice>}
      <input type="hidden" name="email" value={requestState.email} />
      <Field label="6-digit code" hint={`Sent to ${requestState.email}`} error={error ?? undefined}>
        {(p) => (
          <input
            {...p}
            className="input"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
          />
        )}
      </Field>
      <div className="form-actions">
        <button className="btn btn-primary" type="submit" disabled={verifying}>
          {verifying ? "Checking…" : "Sign in"}
        </button>
      </div>
    </form>
  );
}
