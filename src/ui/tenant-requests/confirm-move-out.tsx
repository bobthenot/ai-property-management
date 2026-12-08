"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage, newIdempotencyKey } from "@/ui/api-client";
import { Notice } from "@/ui/primitives";

/**
 * Confirms a tenant's notice: records the tenancy notice (given by the
 * tenant) and lets the agent tell them it's confirmed. Only once the owner has
 * the tenant's notice in writing.
 */
export function ConfirmMoveOut({
  url,
  tenancies,
  tenancyId,
  endsOn,
  today,
}: {
  url: string;
  tenancies: { id: string; label: string }[];
  tenancyId: string | null;
  endsOn: string | null;
  today: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const r = await apiRequest(url, {
      method: "POST",
      idempotencyKey: newIdempotencyKey(),
      body: { action: "confirm", tenancyId: String(f.get("tenancyId") ?? ""), givenOn: String(f.get("givenOn") ?? ""), endsOn: String(f.get("endsOn") ?? "") },
    });
    setBusy(false);
    if (!r.ok) {
      return setError(
        r.code === "notice_already_active" ? "This tenancy already has an active notice." : r.code === "tenancy_mismatch" ? "This request belongs to a different tenancy." : errorMessage(r.code, r.correlationId),
      );
    }
    router.refresh();
  }

  if (tenancies.length === 0) return <p className="faint">Add the tenancy first, then confirm the notice here.</p>;
  return (
    <form className="form-grid" onSubmit={(e) => void submit(e)}>
      <div className="field">
        <label>Tenancy</label>
        <select name="tenancyId" className="select" defaultValue={tenancyId ?? tenancies[0]!.id} disabled={!!tenancyId}>
          {tenancies.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        {tenancyId && <input type="hidden" name="tenancyId" value={tenancyId} />}
      </div>
      <div className="field">
        <label>Written notice received on</label>
        <input type="date" name="givenOn" className="input" defaultValue={today} required />
      </div>
      <div className="field">
        <label>Last day</label>
        <input type="date" name="endsOn" className="input" defaultValue={endsOn ?? ""} required />
      </div>
      <div className="field">
        <button className="btn btn-primary btn-small" disabled={busy}>
          {busy ? "Working…" : "Confirm notice"}
        </button>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
    </form>
  );
}
