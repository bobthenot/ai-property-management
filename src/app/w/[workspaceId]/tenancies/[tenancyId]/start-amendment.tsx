"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage, newIdempotencyKey } from "@/ui/api-client";

/** Starts an amendment or renewal intake, then goes to its upload and review page. */
export function StartAmendment({ workspaceId, propertyId, tenancyId }: { workspaceId: string; propertyId: string; tenancyId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  async function start() {
    setBusy(true);
    const r = await apiRequest<{ intake: { id: string } }>(`/api/v1/workspaces/${workspaceId}/lease-intakes`, {
      method: "POST",
      body: { propertyId, amendsTenancyId: tenancyId },
      idempotencyKey: key,
    });
    setBusy(false);
    if (!r.ok) return setError(errorMessage(r.code, r.correlationId));
    router.push(`/w/${workspaceId}/tenancies/intake/${r.data.intake.id}`);
  }
  return (
    <div className="stack">
      <p className="muted">Upload the new or amended agreement next. The current one stays in force until you accept the change.</p>
      <div className="row">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void start()}>
          {busy ? "Starting…" : "Start an amendment or renewal"}
        </button>
        {error && <span role="alert" className="error-text">{error}</span>}
      </div>
    </div>
  );
}
