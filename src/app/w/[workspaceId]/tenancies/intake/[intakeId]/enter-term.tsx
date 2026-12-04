"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage } from "@/ui/api-client";
import { Field } from "@/ui/field";
import { Notice } from "@/ui/primitives";

const TERMS: { key: string; label: string; kind: "names" | "text" | "date" | "money" | "term_type" | "frequency" | "due_day" | "integer"; hint: string }[] = [
  { key: "tenant_names", label: "Tenants", kind: "names", hint: "Full names, separated by ;" },
  { key: "premises_address", label: "Premises", kind: "text", hint: "The address of the rented premises" },
  { key: "term_type", label: "Lease type", kind: "term_type", hint: "" },
  { key: "lease_start", label: "Start date", kind: "date", hint: "" },
  { key: "lease_end", label: "End date (fixed term)", kind: "date", hint: "" },
  { key: "rent_amount", label: "Rent per period", kind: "money", hint: "For example 650.00" },
  { key: "rent_frequency", label: "Rent period", kind: "frequency", hint: "" },
  { key: "rent_due_day", label: "Rent due", kind: "due_day", hint: "A weekday for weekly or fortnightly rent; a day of the month (1-31) for monthly" },
  { key: "security_deposit", label: "Bond or deposit", kind: "money", hint: "For example 2600.00" },
  { key: "landlord_names", label: "Landlord", kind: "names", hint: "Separated by ;" },
  { key: "payment_methods", label: "How rent is paid", kind: "text", hint: "No account numbers" },
  { key: "grace_period_days", label: "Grace period (days)", kind: "integer", hint: "" },
];

/**
 * For a term the agreement does not state clearly: the owner enters the value
 * with a reason. It is stored as owner-entered (no passage from the document)
 * and shown that way everywhere.
 */
export function EnterTerm({ workspaceId, leaseVersionId, currency, suggest }: { workspaceId: string; leaseVersionId: string; currency: string; suggest: string[] }) {
  const router = useRouter();
  const [key, setKey] = useState(suggest[0] ?? "term_type");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const spec = TERMS.find((t) => t.key === key)!;

  function parse(): unknown {
    const v = value.trim();
    switch (spec.kind) {
      case "names":
        return v.split(";").map((s) => s.trim()).filter(Boolean);
      case "money": {
        const n = Number(v.replace(/[$,\s]/g, ""));
        return Number.isFinite(n) && n > 0 ? { amount_minor: Math.round(n * 100), currency } : null;
      }
      case "integer":
        return Number(v);
      case "due_day":
        return v.toLowerCase();
      default:
        return v;
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    const r = await apiRequest(`/api/v1/workspaces/${workspaceId}/lease-versions/${leaseVersionId}/terms`, {
      method: "POST",
      body: { fieldKey: key, value: parse(), reason },
    });
    setBusy(false);
    if (!r.ok) return setError(errorMessage(r.code, r.correlationId));
    setValue("");
    setReason("");
    router.refresh();
  }

  return (
    <div className="stack">
      <div className="form-grid">
        <Field label="Term">
          {(p) => (
            <select {...p} className="select" value={key} onChange={(e) => { setKey(e.target.value); setValue(""); }}>
              {TERMS.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                  {suggest.includes(t.key) ? " (needed)" : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Value" hint={spec.hint || undefined}>
          {(p) =>
            spec.kind === "term_type" ? (
              <select {...p} className="select" value={value} onChange={(e) => setValue(e.target.value)}>
                <option value="">Choose</option>
                <option value="fixed">Fixed term</option>
                <option value="periodic">Periodic (no end date)</option>
              </select>
            ) : spec.kind === "frequency" ? (
              <select {...p} className="select" value={value} onChange={(e) => setValue(e.target.value)}>
                <option value="">Choose</option>
                <option value="weekly">Weekly</option>
                <option value="fortnightly">Fortnightly</option>
                <option value="monthly">Monthly</option>
              </select>
            ) : (
              <input {...p} className="input" type={spec.kind === "date" ? "date" : "text"} value={value} onChange={(e) => setValue(e.target.value)} />
            )
          }
        </Field>
        <Field label="Why you are entering it" hint="For example: not stated in the agreement; agreed in writing on 3 Feb.">
          {(p) => <input {...p} className="input" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </div>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <div className="row">
        <button type="button" className="btn btn-secondary" disabled={busy || !value.trim() || reason.trim().length < 10} onClick={() => void save()}>
          {busy ? "Saving…" : "Save as entered by me"}
        </button>
      </div>
    </div>
  );
}
