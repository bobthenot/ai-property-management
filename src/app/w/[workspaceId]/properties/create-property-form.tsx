"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage, fieldErrors, newIdempotencyKey } from "@/ui/api-client";
import { Field, Options } from "@/ui/field";
import { JURISDICTION_OPTIONS, MANAGEMENT_MODE_LABELS } from "@/ui/labels";
import { Notice } from "@/ui/primitives";

interface Created {
  property: { id: string };
}

export function CreatePropertyForm({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [jurisdiction, setJurisdiction] = useState("AU-NSW");
  const preset = JURISDICTION_OPTIONS.find((j) => j.code === jurisdiction);
  const [currency, setCurrency] = useState(preset?.currency ?? "AUD");
  const [timezone, setTimezone] = useState(preset?.timezone ?? "Australia/Sydney");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        Add a property
      </button>
    );
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setErrors({});
    setFormError(null);
    const result = await apiRequest<Created>(`/api/v1/workspaces/${workspaceId}/properties`, {
      method: "POST",
      idempotencyKey,
      body: {
        label: data.get("label"),
        jurisdictionCode: jurisdiction,
        currency,
        timezone,
        managementMode: data.get("managementMode"),
        addressLine1: data.get("addressLine1"),
        locality: data.get("locality"),
        postalCode: data.get("postalCode"),
      },
    });
    setBusy(false);
    if (result.ok) {
      setIdempotencyKey(newIdempotencyKey());
      router.push(`/w/${workspaceId}/properties/${result.data.property.id}`);
      router.refresh();
      return;
    }
    setErrors(fieldErrors(result));
    setFormError(errorMessage(result.code, result.correlationId));
  }

  return (
    <form className="form card" onSubmit={onSubmit} aria-labelledby="new-property-title" noValidate>
      <h2 id="new-property-title">New property</h2>
      {formError && <Notice tone="danger" role="alert">{formError}</Notice>}
      <div className="form-grid">
        <Field label="Name" hint="A short name you recognise, e.g. a nickname or street." error={errors.label} full>
          {(p) => <input {...p} className="input" name="label" required maxLength={120} autoFocus />}
        </Field>
        <Field label="Jurisdiction" hint="Set before any rule is applied. Fixed after creation." error={errors.jurisdictionCode}>
          {(p) => (
            <select
              {...p}
              className="select"
              value={jurisdiction}
              onChange={(e) => {
                const next = JURISDICTION_OPTIONS.find((j) => j.code === e.target.value);
                setJurisdiction(e.target.value);
                if (next) {
                  setCurrency(next.currency);
                  setTimezone(next.timezone);
                }
              }}
            >
              {JURISDICTION_OPTIONS.map((j) => (
                <option key={j.code} value={j.code}>
                  {j.label} ({j.code})
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Management" error={errors.managementMode}>
          {(p) => (
            <select {...p} className="select" name="managementMode" defaultValue="not_recorded">
              <Options map={MANAGEMENT_MODE_LABELS} />
            </select>
          )}
        </Field>
        <Field label="Currency" hint="ISO code. Fixed after creation." error={errors.currency}>
          {(p) => <input {...p} className="input" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} />}
        </Field>
        <Field label="Time zone" hint="IANA name, used for local dates." error={errors.timezone}>
          {(p) => <input {...p} className="input" value={timezone} onChange={(e) => setTimezone(e.target.value)} />}
        </Field>
        <Field label="Street address (optional)" hint="Leave blank for synthetic or learning properties." error={errors.addressLine1} full>
          {(p) => <input {...p} className="input" name="addressLine1" maxLength={200} autoComplete="off" />}
        </Field>
        <Field label="Suburb / locality (optional)" error={errors.locality}>
          {(p) => <input {...p} className="input" name="locality" maxLength={120} autoComplete="off" />}
        </Field>
        <Field label="Postcode (optional)" error={errors.postalCode}>
          {(p) => <input {...p} className="input" name="postalCode" maxLength={12} autoComplete="off" />}
        </Field>
      </div>
      {jurisdiction !== "AU-NSW" && (
        <Notice tone="warning">
          Properties outside NSW are learning-only: no jurisdiction rules, legal guidance or external actions apply.
        </Notice>
      )}
      <div className="form-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Creating…" : "Create property"}
        </button>
        <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
