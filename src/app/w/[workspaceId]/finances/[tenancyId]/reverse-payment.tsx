"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage } from "@/ui/api-client";

/** Reversal keeps the record and needs a reason; the amount never changes. */
export function ReversePayment({ url, version }: { url: string; version: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <button type="button" className="btn btn-ghost btn-small" onClick={() => setOpen(true)}>
        Reverse
      </button>
    );
  }
  return (
    <span className="command">
      <input className="input" aria-label="Reason for reversing" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      <button
        type="button"
        className="btn btn-danger btn-small"
        disabled={!reason.trim()}
        onClick={async () => {
          const r = await apiRequest(url, { method: "POST", body: { expectedVersion: version, reason } });
          if (!r.ok) return setError(errorMessage(r.code, r.correlationId));
          router.refresh();
        }}
      >
        Reverse payment
      </button>
      {error && <span className="error-text">{error}</span>}
    </span>
  );
}
