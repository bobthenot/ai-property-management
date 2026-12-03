"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { Property } from "@/modules/records";
import { apiRequest, errorMessage, fieldErrors } from "@/ui/api-client";
import { ConflictPanel, type ConflictField } from "@/ui/conflict";
import { Field, Options } from "@/ui/field";
import { MANAGEMENT_MODE_LABELS, label } from "@/ui/labels";
import { Notice } from "@/ui/primitives";

type Draft = Pick<Property, "label" | "managementMode" | "timezone" | "addressLine1" | "addressLine2" | "locality" | "region" | "postalCode" | "countryCode">;

const FIELDS: { key: keyof Draft; label: string }[] = [
  { key: "label", label: "Name" },
  { key: "managementMode", label: "Management" },
  { key: "timezone", label: "Time zone" },
  { key: "addressLine1", label: "Address line 1" },
  { key: "addressLine2", label: "Address line 2" },
  { key: "locality", label: "Locality" },
  { key: "region", label: "Region" },
  { key: "postalCode", label: "Postcode" },
  { key: "countryCode", label: "Country" },
];

function toDraft(p: Property): Draft {
  return {
    label: p.label,
    managementMode: p.managementMode,
    timezone: p.timezone,
    addressLine1: p.addressLine1,
    addressLine2: p.addressLine2,
    locality: p.locality,
    region: p.region,
    postalCode: p.postalCode,
    countryCode: p.countryCode,
  };
}

export function PropertyDetailsForm({ property }: { property: Property }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [base, setBase] = useState(property);
  const [draft, setDraft] = useState<Draft>(() => toDraft(property));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ latest: Property; fields: ConflictField[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/v1/workspaces/${property.workspaceId}/properties/${property.id}`;

  if (!editing) {
    return (
      <button
        type="button"
        className="btn btn-secondary btn-small"
        onClick={() => {
          setBase(property);
          setDraft(toDraft(property));
          setEditing(true);
        }}
      >
        Edit details
      </button>
    );
  }

  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }));
  const changedUnderneath = property.version !== base.version && !conflict;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setFormError(null);
    const result = await apiRequest<{ property: Property }>(url, {
      method: "PATCH",
      body: { expectedVersion: base.version, ...draft },
    });
    setBusy(false);
    if (result.ok) {
      setEditing(false);
      setConflict(null);
      router.refresh();
      return;
    }
    if (result.code === "version_conflict") {
      const latest = await apiRequest<{ property: Property }>(url);
      if (latest.ok) {
        const theirs = toDraft(latest.data.property);
        setConflict({
          latest: latest.data.property,
          fields: FIELDS.filter((f) => (draft[f.key] ?? "") !== (theirs[f.key] ?? "")).map((f) => ({
            key: f.key,
            label: f.label,
            mine: String(f.key === "managementMode" ? label(MANAGEMENT_MODE_LABELS, draft[f.key]) : draft[f.key] ?? ""),
            theirs: String(f.key === "managementMode" ? label(MANAGEMENT_MODE_LABELS, theirs[f.key]) : theirs[f.key] ?? ""),
          })),
        });
        return;
      }
    }
    setErrors(fieldErrors(result));
    setFormError(errorMessage(result.code, result.correlationId));
  }

  return (
    <form className="form" onSubmit={save} aria-label="Edit property details" noValidate>
      {conflict && (
        <ConflictPanel
          entity="property"
          currentVersion={conflict.latest.version}
          fields={conflict.fields}
          onDiscard={() => {
            setBase(conflict.latest);
            setDraft(toDraft(conflict.latest));
            setConflict(null);
          }}
          onKeepMine={() => {
            setBase(conflict.latest);
            setConflict(null);
          }}
        />
      )}
      {changedUnderneath && (
        <Notice tone="warning">Someone else saved changes to this property while you were editing. Saving will check for conflicts.</Notice>
      )}
      {formError && !conflict && <Notice tone="danger" role="alert">{formError}</Notice>}
      <div className="form-grid">
        <Field label="Name" error={errors.label} full>
          {(p) => <input {...p} className="input" value={draft.label} onChange={set("label")} maxLength={120} />}
        </Field>
        <Field label="Management" error={errors.managementMode}>
          {(p) => (
            <select {...p} className="select" value={draft.managementMode} onChange={set("managementMode")}>
              <Options map={MANAGEMENT_MODE_LABELS} />
            </select>
          )}
        </Field>
        <Field label="Time zone" error={errors.timezone}>
          {(p) => <input {...p} className="input" value={draft.timezone} onChange={set("timezone")} />}
        </Field>
        <Field label="Address line 1" error={errors.addressLine1} full>
          {(p) => <input {...p} className="input" value={draft.addressLine1 ?? ""} onChange={set("addressLine1")} maxLength={200} />}
        </Field>
        <Field label="Address line 2" error={errors.addressLine2} full>
          {(p) => <input {...p} className="input" value={draft.addressLine2 ?? ""} onChange={set("addressLine2")} maxLength={200} />}
        </Field>
        <Field label="Locality" error={errors.locality}>
          {(p) => <input {...p} className="input" value={draft.locality ?? ""} onChange={set("locality")} maxLength={120} />}
        </Field>
        <Field label="Region" error={errors.region}>
          {(p) => <input {...p} className="input" value={draft.region ?? ""} onChange={set("region")} maxLength={120} />}
        </Field>
        <Field label="Postcode" error={errors.postalCode}>
          {(p) => <input {...p} className="input" value={draft.postalCode ?? ""} onChange={set("postalCode")} maxLength={12} />}
        </Field>
        <Field label="Country (2 letters)" error={errors.countryCode}>
          {(p) => <input {...p} className="input" value={draft.countryCode ?? ""} onChange={set("countryCode")} maxLength={2} />}
        </Field>
      </div>
      <p className="faint">Jurisdiction ({property.jurisdictionCode}) and currency ({property.currency}) are fixed after creation.</p>
      <div className="form-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button className="btn btn-ghost" type="button" onClick={() => setEditing(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
