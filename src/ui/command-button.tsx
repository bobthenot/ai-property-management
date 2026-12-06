"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { apiRequest, errorMessage, newIdempotencyKey } from "./api-client";

/**
 * One button that sends one command to the API, then refreshes the page from
 * the server. Errors are shown in plain language. For confirmations that
 * matter (approvals, activation), pass `confirm` to show a second step.
 */
export function CommandButton({
  url,
  method = "POST",
  body,
  label,
  confirm,
  tone = "secondary",
  onDone,
}: {
  url: string;
  method?: "POST" | "PATCH";
  body: unknown;
  label: ReactNode;
  confirm?: ReactNode;
  tone?: "primary" | "secondary" | "ghost" | "danger";
  onDone?: (data: unknown) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);

  async function run() {
    setBusy(true);
    setError(null);
    const r = await apiRequest(url, { method, body, idempotencyKey: key });
    setBusy(false);
    setAsking(false);
    if (!r.ok) {
      setError(errorMessage(r.code, r.correlationId));
      return;
    }
    onDone?.(r.data);
    router.refresh();
  }

  return (
    <span className="command">
      {asking ? (
        <span className="row">
          <span>{confirm}</span>
          <button type="button" className={`btn btn-${tone === "danger" ? "danger" : "primary"} btn-small`} disabled={busy} onClick={() => void run()}>
            {busy ? "Working…" : "Confirm"}
          </button>
          <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => setAsking(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button type="button" className={`btn btn-${tone} btn-small`} disabled={busy} onClick={() => (confirm ? setAsking(true) : void run())}>
          {busy ? "Working…" : label}
        </button>
      )}
      {error && (
        <span role="alert" className="error-text">
          {" "}
          {error}
        </span>
      )}
    </span>
  );
}
