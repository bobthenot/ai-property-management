"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { parseMoneyInput } from "@/modules/money";

import { apiRequest, errorMessage, newIdempotencyKey } from "./api-client";
import { Notice } from "./primitives";

export interface SimpleField {
  name: string;
  label: string;
  type?: "text" | "date" | "money" | "select" | "number" | "textarea" | "checkbox";
  options?: { value: string; label: string }[];
  hint?: string;
  required?: boolean;
  defaultValue?: string;
}

/**
 * A small form that posts one command. Money fields are typed as decimals
 * (650.00, 650,00, 1.234,56 or 1,234.56) and sent as integer minor units
 * (65000) under `<name>`; an amount that reads two ways ("1.234") is refused,
 * and nothing is converted between currencies.
 */
export function SimpleForm({
  url,
  method = "POST",
  fields,
  submitLabel,
  extra,
  onDone,
  note,
}: {
  url: string;
  method?: "POST" | "PATCH";
  fields: SimpleField[];
  submitLabel: string;
  extra?: Record<string, unknown>;
  onDone?: () => void;
  note?: ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [key, setKey] = useState(newIdempotencyKey);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const body: Record<string, unknown> = { ...(extra ?? {}) };
    for (const f of fields) {
      if (f.type === "checkbox") {
        body[f.name] = form.get(f.name) === "on";
        continue;
      }
      const raw = String(form.get(f.name) ?? "").trim();
      if (!raw) continue;
      if (f.type === "money") {
        const money = parseMoneyInput(raw);
        if (!money.ok) {
          return setError(
            money.reason === "ambiguous"
              ? `${f.label}: "${raw}" could be read two ways. Write it with its cents, such as 1234.00 or 1.234,00.`
              : `${f.label}: enter an amount such as 650.00 or 650,00`,
          );
        }
        body[f.name] = money.minor;
      } else if (f.type === "number") body[f.name] = Number(raw);
      else body[f.name] = raw;
    }
    setBusy(true);
    setError(null);
    const r = await apiRequest(url, { method, body, idempotencyKey: key });
    setBusy(false);
    if (!r.ok) {
      const fields = (r.details as { fields?: Record<string, string> }).fields;
      return setError(fields ? Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join("; ") : errorMessage(r.code, r.correlationId));
    }
    setDone(true);
    setKey(newIdempotencyKey());
    (e.target as HTMLFormElement).reset();
    onDone?.();
    router.refresh();
  }

  return (
    <form className="stack" onSubmit={(e) => void submit(e)} onChange={() => setDone(false)}>
      {note}
      <div className="form-grid">
        {fields.map((f) => (
          <div className="field" key={f.name}>
            <label htmlFor={`f-${f.name}`}>{f.label}</label>
            {f.type === "select" ? (
              <select id={`f-${f.name}`} name={f.name} className="select" defaultValue={f.defaultValue} required={f.required}>
                {f.options!.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : f.type === "textarea" ? (
              <textarea id={`f-${f.name}`} name={f.name} className="input" rows={3} defaultValue={f.defaultValue} required={f.required} />
            ) : f.type === "checkbox" ? (
              <input id={`f-${f.name}`} name={f.name} type="checkbox" />
            ) : (
              <input
                id={`f-${f.name}`}
                name={f.name}
                className="input"
                type={f.type === "date" ? "date" : "text"}
                inputMode={f.type === "money" || f.type === "number" ? "decimal" : undefined}
                defaultValue={f.defaultValue}
                required={f.required}
              />
            )}
            {f.hint && <span className="hint">{f.hint}</span>}
          </div>
        ))}
      </div>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      {done && (
        <Notice tone="success" role="status">
          Saved.
        </Notice>
      )}
      <div className="row">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}
