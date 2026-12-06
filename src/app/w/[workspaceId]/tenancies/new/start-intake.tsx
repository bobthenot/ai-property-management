"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage, newIdempotencyKey } from "@/ui/api-client";
import { Field } from "@/ui/field";
import { JURISDICTION_OPTIONS } from "@/ui/labels";
import { Notice } from "@/ui/primitives";

/**
 * Step 1 of document-first onboarding: which property the agreement is for.
 * An existing property, or a minimal new one whose jurisdiction, currency
 * and time zone the owner states (never inferred from the document; they
 * cannot be changed later). The upload follows on the intake page.
 */
export function StartIntake({ workspaceId, properties }: { workspaceId: string; properties: { id: string; label: string; address: string }[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<"existing" | "new">(properties.length ? "existing" : "new");
  const [propertyId, setPropertyId] = useState(properties[0]?.id ?? "");
  const [jurisdiction, setJurisdiction] = useState("AU-NSW");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  const preset = JURISDICTION_OPTIONS.find((j) => j.code === jurisdiction)!;

  async function start() {
    setBusy(true);
    setError(null);
    const body =
      mode === "existing"
        ? { propertyId }
        : { propertyId: null, label: label.trim() || undefined, jurisdictionCode: preset.code, currency: preset.currency, timezone: preset.timezone };
    const r = await apiRequest<{ intake: { id: string } }>(`/api/v1/workspaces/${workspaceId}/lease-intakes`, { method: "POST", body, idempotencyKey: key });
    setBusy(false);
    if (!r.ok) return setError(errorMessage(r.code, r.correlationId));
    router.push(`/w/${workspaceId}/tenancies/intake/${r.data.intake.id}`);
  }

  return (
    <div className="stack">
      <fieldset className="stack">
        <legend>Which property is the agreement for?</legend>
        {properties.length > 0 && (
          <label className="row">
            <input type="radio" name="mode" checked={mode === "existing"} onChange={() => setMode("existing")} /> A property already recorded
          </label>
        )}
        {mode === "existing" && properties.length > 0 && (
          <Field label="Property">
            {(p) => (
              <select {...p} className="select" value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
                {properties.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                    {x.address ? ` — ${x.address}` : ""}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <label className="row">
          <input type="radio" name="mode" checked={mode === "new"} onChange={() => setMode("new")} /> A new property (set up from the agreement)
        </label>
        {mode === "new" && (
          <div className="form-grid">
            <Field label="Where is it?" hint="Sets the rules, currency and time zone. It cannot be changed later.">
              {(p) => (
                <select {...p} className="select" value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)}>
                  {JURISDICTION_OPTIONS.map((j) => (
                    <option key={j.code} value={j.code}>
                      {j.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Name (optional)" hint="You can use the address from the agreement once it is read.">
              {(p) => <input {...p} className="input" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} placeholder="New property" />}
            </Field>
            <p className="muted">
              Currency {preset.currency} · time zone {preset.timezone}
            </p>
          </div>
        )}
      </fieldset>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy || (mode === "existing" && !propertyId)} onClick={() => void start()}>
          {busy ? "Starting…" : "Continue to upload"}
        </button>
      </div>
    </div>
  );
}
