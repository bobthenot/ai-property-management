"use client";

import { useMemo, useState } from "react";

import { tenancy } from "@/modules/records";

import { Badge, Card, Notice } from "../primitives";
import { displayTermValue } from "./format";

/**
 * Priority 1 review screen: each extracted term beside its quoted evidence.
 * The owner confirms, changes (with a reason), enters, or marks optional
 * terms not applicable. "Confirm all found terms" is an explicit action.
 * Nothing is confirmed automatically. Data-source agnostic: the parent
 * supplies the review and receives confirmed terms.
 */
export function OnboardingReviewPanel({
  initial,
  onComplete,
}: {
  initial: tenancy.OnboardingReview;
  onComplete: (terms: tenancy.TenancyTerms) => void;
}) {
  const [review, setReview] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const missing = useMemo(() => tenancy.missingTerms(review), [review]);
  const essentialsMissing = missing.filter((m) => m.need === "essential");

  function apply(key: string, decision: tenancy.Decision) {
    const r = tenancy.decide(review, key, decision);
    if (!r.ok) {
      setError(
        {
          unknown_term: "Unknown term.",
          nothing_to_confirm: "The document does not state this term. Enter it instead.",
          reason_required: "Say why you are changing the extracted value.",
          essential_cannot_be_not_applicable: "This term is needed to manage the tenancy.",
          invalid_value: "That value is not valid for this term.",
        }[r.error],
      );
      return;
    }
    setError(null);
    setEditing(null);
    setReview(r.review);
  }

  function finish() {
    const compiled = tenancy.compileTerms(review, new Date().toISOString());
    if (!compiled.ok) {
      setError(compiled.invalid.length ? `Some values do not fit together: ${compiled.invalid.join("; ")}` : "Settle every essential term first.");
      return;
    }
    onComplete(compiled.terms);
  }

  return (
    <Card
      title="Check what we found in the agreement"
      actions={
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setReview(tenancy.confirmAllFound(review))}>
          Confirm all found terms
        </button>
      }
    >
      <p className="faint">Each value is shown with the words it came from. Nothing is used until you confirm it.</p>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <div className="table-wrap">
        <table className="table" aria-label="Extracted agreement terms">
          <thead>
            <tr>
              <th scope="col">Term</th>
              <th scope="col">Found in the document</th>
              <th scope="col">Decision</th>
            </tr>
          </thead>
          <tbody>
            {review.items.map((item) => (
              <tr key={item.key}>
                <th scope="row">
                  {item.label}
                  {item.need === "essential" && <div><Badge tone="accent">Needed</Badge></div>}
                </th>
                <td>
                  {item.extracted.status === "found" ? (
                    <>
                      <strong>{displayTermValue(item.extracted.value)}</strong>
                      {item.extracted.evidence[0] && (
                        <blockquote className="faint">“{item.extracted.evidence[0].excerpt}” ({item.extracted.evidence[0].locator})</blockquote>
                      )}
                    </>
                  ) : (
                    <span className="muted">{item.extracted.status === "unclear" ? `Unclear: ${item.extracted.note ?? "check the document"}` : "Not stated"}</span>
                  )}
                </td>
                <td>
                  <DecisionCell item={item} editing={editing === item.key} onEdit={() => setEditing(item.key)} onDecide={(d) => apply(item.key, d)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {missing.length > 0 && (
        <Notice tone={essentialsMissing.length ? "warning" : "info"} title={essentialsMissing.length ? "Still needed before the tenancy can start" : "Recommended"}>
          <ul>
            {missing.map((m) => (
              <li key={m.key}>
                <strong>{m.label}</strong>: {m.reason.replaceAll("_", " ")}. {m.whyItMatters}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-primary" disabled={essentialsMissing.length > 0} onClick={finish}>
          Use these confirmed terms
        </button>
      </div>
    </Card>
  );
}

function DecisionCell({
  item,
  editing,
  onEdit,
  onDecide,
}: {
  item: tenancy.ReviewItem;
  editing: boolean;
  onEdit: () => void;
  onDecide: (d: tenancy.Decision) => void;
}) {
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState("");
  const settled = tenancy.settledValue(item);
  if (item.decision.kind !== "pending" && !editing) {
    const labels = { confirmed: "Confirmed", edited: "Changed", entered: "Entered", not_applicable: "Not applicable" } as const;
    return (
      <span>
        <Badge tone="success">{labels[item.decision.kind]}</Badge> {settled !== null && settled !== undefined ? displayTermValue(settled) : ""}{" "}
        <button type="button" className="btn btn-ghost btn-small" onClick={() => onDecide({ kind: "pending" })}>
          Undo
        </button>
      </span>
    );
  }
  if (editing) {
    const parse = (): tenancy.ExtractedTermLike["value"] => {
      const spec = tenancy.ONBOARDING_TERMS[item.key]!;
      if (spec.kind === "money") {
        const currency = (item.extracted.value as { currency?: string } | null)?.currency ?? "AUD";
        return { amount_minor: Math.round(Number(draft) * 100), currency };
      }
      if (spec.kind === "names") return draft.split(";").map((s) => s.trim()).filter(Boolean);
      if (spec.kind === "integer" || (spec.kind === "due_day" && /^\d+$/.test(draft))) return Number(draft);
      // Enumerated terms (lease type, rent period, weekday) are lower case; free text is kept as written.
      return spec.kind === "text" || spec.kind === "date" ? draft.trim() : draft.trim().toLowerCase();
    };
    const fromExtraction = item.extracted.status === "found";
    return (
      <div className="stack">
        <input className="input" aria-label={`New value for ${item.label}`} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={tenancy.ONBOARDING_TERMS[item.key]?.kind === "money" ? "e.g. 650.00" : ""} />
        {fromExtraction && <input className="input" aria-label="Reason for the change" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is the document value wrong?" />}
        <button
          type="button"
          className="btn btn-primary btn-small"
          onClick={() => onDecide(fromExtraction ? { kind: "edited", value: parse(), reason } : { kind: "entered", value: parse() })}
        >
          Save
        </button>
      </div>
    );
  }
  return (
    <div className="row">
      {item.extracted.status === "found" && (
        <button type="button" className="btn btn-secondary btn-small" onClick={() => onDecide({ kind: "confirmed" })}>
          Confirm
        </button>
      )}
      <button type="button" className="btn btn-ghost btn-small" onClick={onEdit}>
        {item.extracted.status === "found" ? "Change" : "Enter"}
      </button>
      {item.need !== "essential" && (
        <button type="button" className="btn btn-ghost btn-small" onClick={() => onDecide({ kind: "not_applicable" })}>
          Not applicable
        </button>
      )}
    </div>
  );
}

/** Shows the onboarding plan with honest availability labels. */
export function OnboardingPlanList({ plan }: { plan: tenancy.OnboardingPlan }) {
  const describe = (s: tenancy.PlanStep): string => {
    switch (s.op) {
      case "use_existing_property":
        return `Use your existing property “${s.label}”`;
      case "create_property":
        return `Create the property “${s.label}” (${s.jurisdictionCode || "jurisdiction needed"})`;
      case "create_party":
        return `Add ${s.displayName}`;
      case "link_property_party":
        return `Link as ${s.role}`;
      case "create_tenancy":
        return `Start the tenancy “${s.label}” from ${s.startOn}${s.endOn ? ` to ${s.endOn}` : " (periodic)"}`;
      case "add_tenancy_participant":
        return `Add to the tenancy as ${s.role.replace("_", "-")}`;
      case "record_lease_version":
        return "Record the confirmed agreement terms (version 1)";
    }
  };
  return (
    <ol className="checklist" aria-label="Onboarding steps">
      {plan.steps.map((s, i) => (
        <li key={i}>
          <span>{describe(s)}</span>{" "}
          <Badge tone={s.availability === "m1" ? "success" : "warning"}>{s.availability === "m1" ? "Available now" : "After consolidation"}</Badge>
        </li>
      ))}
    </ol>
  );
}
