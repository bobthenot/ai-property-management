"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { countryDefaults, formatDate, formatMoney, isSupportedLocale } from "@/modules/locale";
import { AddressSearch, type PickedAddress } from "@/ui/address-search";
import { apiRequest, errorMessage, fieldErrors, newIdempotencyKey } from "@/ui/api-client";
import { Field, Options } from "@/ui/field";
import { JURISDICTION_OPTIONS, MANAGEMENT_MODE_LABELS } from "@/ui/labels";
import { Notice } from "@/ui/primitives";

const OTHER = "__other__";

interface Created {
  property: { id: string };
}

/** How the chosen locale writes money and dates, shown next to the field. */
function localePreview(locale: string, currency: string): string | null {
  if (!isSupportedLocale(locale) || !/^[A-Z]{3}$/.test(currency)) return null;
  try {
    return `${formatMoney(123450, currency, locale)} · ${formatDate("2026-11-22", locale, { style: "short" })} · ${formatDate("2026-11-22", locale)}`;
  } catch {
    return null;
  }
}

export function CreatePropertyForm({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [jurisdiction, setJurisdiction] = useState("AU-NSW");
  const preset = JURISDICTION_OPTIONS.find((j) => j.code === jurisdiction);
  const [currency, setCurrency] = useState(preset?.currency ?? "AUD");
  const [timezone, setTimezone] = useState(preset?.timezone ?? "Australia/Sydney");
  const [locale, setLocale] = useState("en-AU");
  const [address, setAddress] = useState({ addressLine1: "", locality: "", region: "", postalCode: "", countryCode: "AU" });
  const [fromAddress, setFromAddress] = useState<string | null>(null);
  const [other, setOther] = useState(false);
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

  function applyAddress({ address: a, suggested: s }: PickedAddress) {
    setAddress({
      addressLine1: a.addressLine1 ?? "",
      locality: a.locality ?? "",
      region: a.region ?? "",
      postalCode: a.postalCode ?? "",
      countryCode: s.countryCode,
    });
    if (s.currency) setCurrency(s.currency);
    if (s.timezone) setTimezone(s.timezone);
    setLocale(s.locale);
    setJurisdiction(s.jurisdictionCode ?? "");
    setOther(!s.jurisdictionCode);
    setFromAddress(a.countryName ?? s.countryCode);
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
        locale,
        managementMode: data.get("managementMode"),
        ...address,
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

  const preview = localePreview(locale, currency);
  const known = JURISDICTION_OPTIONS.some((j) => j.code === jurisdiction);
  // The address can name a region outside the presets; it is offered too.
  const jurisdictionOptions =
    known || other || !jurisdiction ? JURISDICTION_OPTIONS : [{ code: jurisdiction, label: fromAddress ? `From the address` : jurisdiction }, ...JURISDICTION_OPTIONS];
  const jurisdictionChoice = other || !jurisdiction ? OTHER : jurisdiction;
  const setField = (k: keyof typeof address) => (e: React.ChangeEvent<HTMLInputElement>) => setAddress((a) => ({ ...a, [k]: e.target.value }));

  return (
    <form className="form card" onSubmit={onSubmit} aria-labelledby="new-property-title" noValidate>
      <h2 id="new-property-title">New property</h2>
      {formError && <Notice tone="danger" role="alert">{formError}</Notice>}
      <div className="form-grid">
        <Field label="Name" hint="A short name you recognise, e.g. a nickname or street." error={errors.label} full>
          {(p) => <input {...p} className="input" name="label" required maxLength={120} autoFocus />}
        </Field>
        <AddressSearch workspaceId={workspaceId} onPick={applyAddress} />
        <Field label="Street address" hint="Leave blank for synthetic or learning properties." error={errors.addressLine1} full>
          {(p) => <input {...p} className="input" value={address.addressLine1} onChange={setField("addressLine1")} maxLength={200} autoComplete="off" />}
        </Field>
        <Field label="Suburb / city" error={errors.locality}>
          {(p) => <input {...p} className="input" value={address.locality} onChange={setField("locality")} maxLength={120} autoComplete="off" />}
        </Field>
        <Field label="State / region" error={errors.region}>
          {(p) => <input {...p} className="input" value={address.region} onChange={setField("region")} maxLength={120} autoComplete="off" />}
        </Field>
        <Field label="Postcode" error={errors.postalCode}>
          {(p) => <input {...p} className="input" value={address.postalCode} onChange={setField("postalCode")} maxLength={12} autoComplete="off" />}
        </Field>
        <Field label="Country" hint="Two-letter code, e.g. ES." error={errors.countryCode}>
          {(p) => (
            <input
              {...p}
              className="input"
              value={address.countryCode}
              onChange={(e) => setAddress((a) => ({ ...a, countryCode: e.target.value.toUpperCase() }))}
              maxLength={2}
              autoComplete="off"
            />
          )}
        </Field>
      </div>

      <h3>Country settings</h3>
      {fromAddress && (
        <Notice tone="info">
          Filled in from the address ({fromAddress}). Check them: currency and jurisdiction cannot be changed after the property is created.
        </Notice>
      )}
      <div className="form-grid">
        <Field label="Jurisdiction" hint="The state or region (ISO code). Fixed after creation." error={errors.jurisdictionCode}>
          {(p) => (
            <select
              {...p}
              className="select"
              value={jurisdictionChoice}
              onChange={(e) => {
                const code = e.target.value;
                if (code === OTHER) {
                  setJurisdiction("");
                  setOther(true);
                  return;
                }
                setOther(false);
                setJurisdiction(code);
                const next = JURISDICTION_OPTIONS.find((j) => j.code === code);
                if (next && !fromAddress) {
                  setCurrency(next.currency);
                  setTimezone(next.timezone);
                  setLocale(countryDefaults(code.slice(0, 2))?.locale ?? locale);
                }
              }}
            >
              {jurisdictionOptions.map((j) => (
                <option key={j.code} value={j.code}>
                  {j.label} ({j.code})
                </option>
              ))}
              <option value={OTHER}>Somewhere else (type the code)</option>
            </select>
          )}
        </Field>
        {other && (
          <Field label="Region code" hint="ISO 3166-2, e.g. FR-IDF or US-NY." error={errors.jurisdictionCode}>
            {(p) => <input {...p} className="input" value={jurisdiction} maxLength={6} onChange={(e) => setJurisdiction(e.target.value.toUpperCase())} />}
          </Field>
        )}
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
        <Field
          label="Money and date format"
          hint={preview ? `Shows as ${preview}. You can change this later.` : "A locale such as es-ES or en-US. You can change this later."}
          error={errors.locale}
        >
          {(p) => <input {...p} className="input" value={locale} onChange={(e) => setLocale(e.target.value.trim())} maxLength={16} />}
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
