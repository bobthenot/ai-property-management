"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage, newIdempotencyKey } from "@/ui/api-client";
import { Notice } from "@/ui/primitives";

/** Opens a vacancy and shows its application link once: only a hash is kept. */
export function OpenVacancy({ url, spaces }: { url: string; spaces: { id: string; label: string }[] }) {
  const router = useRouter();
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const rent = Number(String(f.get("rent") ?? "").replace(/[^\d.]/g, ""));
    if (!Number.isFinite(rent) || rent <= 0) return setError("Enter the monthly rent, such as 950.");
    setBusy(true);
    setError(null);
    const r = await apiRequest<{ link: string }>(url, {
      method: "POST",
      idempotencyKey: newIdempotencyKey(),
      body: {
        label: String(f.get("label") ?? ""),
        spaceId: f.get("spaceId") ? String(f.get("spaceId")) : null,
        monthlyRent: Math.round(rent * 100),
        availableFrom: String(f.get("availableFrom") ?? ""),
      },
    });
    setBusy(false);
    if (!r.ok) return setError(r.code === "no_published_criteria" ? "Publish the criteria first." : errorMessage(r.code, r.correlationId));
    setLink(`${window.location.origin}${r.data.link}`);
    router.refresh();
  }

  return (
    <div className="stack">
      <form className="form-grid" onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor="v-label">Name for the listing</label>
          <input id="v-label" name="label" className="input" required maxLength={120} placeholder="Room 2, sunny double" />
        </div>
        <div className="field">
          <label htmlFor="v-space">Room or unit (optional)</label>
          <select id="v-space" name="spaceId" className="select" defaultValue="">
            <option value="">Whole property</option>
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="v-rent">Monthly rent</label>
          <input id="v-rent" name="rent" className="input" inputMode="decimal" required />
        </div>
        <div className="field">
          <label htmlFor="v-date">Available from</label>
          <input id="v-date" name="availableFrom" className="input" type="date" required />
        </div>
        <div className="field">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Open applications
          </button>
        </div>
      </form>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      {link && (
        <Notice tone="success" role="status">
          <p>Share this application link in your listing. It is shown only now, so copy it:</p>
          <p className="mono">{link}</p>
        </Notice>
      )}
    </div>
  );
}
