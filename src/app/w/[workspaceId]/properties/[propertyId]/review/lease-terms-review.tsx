"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { LEASE_TERMS, formatTermValue, type LeaseTermKey, type TermDefinition } from "@/integrations/contracts/lease-terms";
import type { TermReview } from "@/modules/records";
import { apiRequest, errorMessage } from "@/ui/api-client";
import { Badge } from "@/ui/primitives";

import { SourceLink } from "./source-link";

type Decision = "verify" | "correct" | "reject" | "confirm_absent";

function draftOf(key: LeaseTermKey, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join("; ");
  if (typeof value === "object" && "amount_minor" in (value as object)) return ((value as { amount_minor: number }).amount_minor / 100).toFixed(2);
  void key;
  return String(value);
}

function TermEditor({ def, value, onChange }: { def: TermDefinition; value: string; onChange: (v: string) => void }) {
  if (def.kind === "enum") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={def.label}>
        <option value="">Choose…</option>
        {def.options?.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  const type = def.kind === "date" ? "date" : def.kind === "money" || def.kind === "integer" ? "number" : "text";
  return <input aria-label={def.label} type={type} step={def.kind === "money" ? "0.01" : undefined} value={value} onChange={(e) => onChange(e.target.value)} placeholder={def.kind === "names" ? "Separate names with ;" : undefined} />;
}

function TermRow({ term, workspaceId, propertyId, documentId, canEdit }: { term: TermReview; workspaceId: string; propertyId: string; documentId: string | null; canEdit: boolean }) {
  const router = useRouter();
  const def: TermDefinition = LEASE_TERMS[term.key];
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(draftOf(term.key, term.proposal?.value ?? term.fact?.value));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = term.proposal;

  async function decide(decision: Decision) {
    if (!p) return;
    setBusy(true);
    setError(null);
    const raw = def.kind === "integer" ? draft.trim() : def.kind === "names" ? draft.split(";") : draft;
    const res = await apiRequest(`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/facts/${p.id}/review`, {
      method: "POST",
      body: { expectedVersion: p.version, decision, ...(decision === "correct" ? { value: raw } : {}) },
    });
    setBusy(false);
    if (!res.ok) {
      const fields = (res.details as { fields?: Record<string, string> }).fields;
      setError(fields ? Object.values(fields).join(" ") : errorMessage(res.code, res.correlationId));
      return;
    }
    setEditing(false);
    router.refresh();
  }

  const status = term.fact && !p ? (
    <Badge tone="success">Confirmed</Badge>
  ) : p?.conflictsWithFact ? (
    <Badge tone="warning">New reading differs</Badge>
  ) : p?.extractionStatus === "found" ? (
    <Badge tone="info">To check</Badge>
  ) : p?.extractionStatus === "not_stated" ? (
    <Badge>Not in the lease</Badge>
  ) : p ? (
    <Badge tone="warning">Unclear</Badge>
  ) : term.decided === "confirmed_absent" ? (
    <Badge>Confirmed not in the lease</Badge>
  ) : term.decided === "rejected" ? (
    <Badge tone="danger">Marked wrong</Badge>
  ) : (
    <Badge>Not read yet</Badge>
  );

  return (
    <tr>
      <th scope="row">{def.label}</th>
      <td>
        {term.fact && <div>{formatTermValue(term.key, term.fact.value)}</div>}
        {p && p.value !== null && (!term.fact || p.conflictsWithFact) && (
          <div className={term.fact ? "faint" : undefined}>
            {term.fact ? "New reading: " : ""}
            {formatTermValue(term.key, p.value)}
          </div>
        )}
        {p && p.value === null && !term.fact && <div className="faint">Left blank</div>}
        {p?.note && <div className="faint">{p.note}</div>}
        {editing && (
          <div className="row">
            <TermEditor def={def} value={draft} onChange={setDraft} />
          </div>
        )}
        {error && <div className="error" role="alert">{error}</div>}
      </td>
      <td>
        {(p?.evidence.length ? p.evidence : term.factEvidence).length ? (
          (p?.evidence.length ? p.evidence : term.factEvidence).map((e, i) => (
            <blockquote key={i} className="faint">
              “{e.excerpt.length > 300 ? `${e.excerpt.slice(0, 300)}…` : e.excerpt}”{" "}
              <SourceLink workspaceId={workspaceId} propertyId={propertyId} documentId={documentId} page={e.page}>
                {e.locator}
              </SourceLink>
            </blockquote>
          ))
        ) : (
          <span className="faint">{p ? "No passage found" : ""}</span>
        )}
      </td>
      <td>
        {status}
        {canEdit && p && (
          <div className="row">
            {editing ? (
              <>
                <button className="btn btn-primary btn-small" disabled={busy || !draft.trim()} onClick={() => decide("correct")} type="button">
                  Save and confirm
                </button>
                <button className="btn btn-ghost btn-small" disabled={busy} onClick={() => setEditing(false)} type="button">
                  Cancel
                </button>
              </>
            ) : (
              <>
                {p.value !== null && (
                  <button className="btn btn-primary btn-small" disabled={busy} onClick={() => decide("verify")} type="button">
                    Confirm
                  </button>
                )}
                {p.evidence.length > 0 && (
                  <button className="btn btn-secondary btn-small" disabled={busy} onClick={() => setEditing(true)} type="button">
                    {p.value !== null ? "Correct" : "Enter value"}
                  </button>
                )}
                {p.value !== null ? (
                  <button className="btn btn-ghost btn-small" disabled={busy} onClick={() => decide("reject")} type="button">
                    Wrong
                  </button>
                ) : (
                  <button className="btn btn-ghost btn-small" disabled={busy} onClick={() => decide("confirm_absent")} type="button">
                    Not in the lease
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

export function LeaseTermsReview(props: { workspaceId: string; propertyId: string; documentId: string | null; currency: string; terms: TermReview[]; canEdit: boolean }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Term</th>
            <th scope="col">Value ({props.currency})</th>
            <th scope="col">Where the lease says it</th>
            <th scope="col">Your review</th>
          </tr>
        </thead>
        <tbody>
          {props.terms.map((t) => (
            <TermRow key={t.key} term={t} workspaceId={props.workspaceId} propertyId={props.propertyId} documentId={props.documentId} canEdit={props.canEdit} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
