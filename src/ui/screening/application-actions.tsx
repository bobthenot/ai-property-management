"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage, newIdempotencyKey } from "@/ui/api-client";
import { Notice } from "@/ui/primitives";

const ERRORS: Record<string, string> = {
  reason_not_a_failed_criterion: "You can only give criteria that were not met as reasons.",
  denial_needs_failed_criterion: "A decline must give at least one criterion that was not met, or a reason that isn't about the applicant.",
  conditions_required: "Pick at least one condition.",
  condition_not_offered: "Only the conditions in your published criteria can be offered.",
  departure_reason_required: "This differs from the recommendation, so write why (at least 10 characters).",
  facts_need_review: "Some facts still need confirming. Confirm them and run the check again.",
  accommodation_request_open: "The applicant asked for an adjustment. Handle it first.",
  evaluation_out_of_date: "Facts changed since the last check. Run the check again.",
  not_evaluated: "Run the check first.",
};

function useCommand(url: string) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(body: unknown) {
    setBusy(true);
    setError(null);
    const r = await apiRequest(url, { method: "POST", body, idempotencyKey: newIdempotencyKey() });
    setBusy(false);
    if (!r.ok) {
      setError(ERRORS[r.code] ?? errorMessage(r.code, r.correlationId));
      return false;
    }
    router.refresh();
    return true;
  }
  return { run, error, busy };
}

function ErrorNote({ error }: { error: string | null }) {
  return error ? (
    <Notice tone="danger" role="alert">
      {error}
    </Notice>
  ) : null;
}

/** Confirm (or correct) one fact. Money is typed in whole units and stored in minor units. */
export function FactForm({ url, name, kind, current, confirmed }: { url: string; name: string; kind: "money" | "number" | "yes_no" | "dates"; current: string; confirmed: boolean }) {
  const { run, error, busy } = useCommand(url);
  const [value, setValue] = useState(current);
  function parsed(): number | boolean | string[] | null {
    const v = value.trim();
    if (kind === "yes_no") return v === "yes" ? true : v === "no" ? false : null;
    if (kind === "dates") return v ? v.split(/[,\s]+/).filter(Boolean) : [];
    const n = Number(v.replace(/[^\d.]/g, ""));
    if (!v || !Number.isFinite(n)) return null;
    return kind === "money" ? Math.round(n * 100) : n;
  }
  return (
    <span className="row">
      {kind === "yes_no" ? (
        <select className="select" value={value} onChange={(e) => setValue(e.target.value)} aria-label={name}>
          <option value="" />
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      ) : (
        <input className="input" value={value} onChange={(e) => setValue(e.target.value)} aria-label={name} size={14} />
      )}
      <button
        type="button"
        className={`btn ${confirmed ? "btn-ghost" : "btn-primary"} btn-small`}
        disabled={busy}
        onClick={() => {
          const v = parsed();
          if (v === null) return;
          void run({ action: "fact", name, value: v, confirm: true });
        }}
      >
        {confirmed ? "Update" : "Confirm"}
      </button>
      <ErrorNote error={error} />
    </span>
  );
}

export function EvaluateButton({ url, asOf }: { url: string; asOf: string }) {
  const { run, error, busy } = useCommand(url);
  return (
    <span className="stack">
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run({ action: "evaluate", asOf })}>
        Check against the criteria
      </button>
      <ErrorNote error={error} />
    </span>
  );
}

export function ResolveAccommodation({ url }: { url: string }) {
  const { run, error, busy } = useCommand(url);
  return (
    <span className="stack">
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run({ action: "resolve_accommodation" })}>
        I have handled this request
      </button>
      <ErrorNote error={error} />
    </span>
  );
}

export function DecisionForm({
  url,
  recommendation,
  failed,
  conditions,
}: {
  url: string;
  recommendation: string;
  failed: { key: string; label: string }[];
  conditions: { kind: string; label: string }[];
}) {
  const { run, error, busy } = useCommand(url);
  const initial = recommendation === "hold" ? "approve" : recommendation === "deny" ? "deny" : recommendation;
  const [outcome, setOutcome] = useState(initial);
  const [reasons, setReasons] = useState<string[]>(failed.map((f) => f.key));
  const [conds, setConds] = useState<string[]>([]);
  const [nonScreening, setNonScreening] = useState("");
  const [why, setWhy] = useState("");
  const toggle = (list: string[], set: (v: string[]) => void, k: string) => set(list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  return (
    <div className="stack">
      <div className="row" role="radiogroup" aria-label="Decision">
        {[
          ["approve", "Approve"],
          ["approve_with_conditions", "Approve with conditions"],
          ["deny", "Decline"],
        ].map(([v, l]) => (
          <label key={v}>
            <input type="radio" name="outcome" value={v} checked={outcome === v} onChange={() => setOutcome(v!)} /> {l}
          </label>
        ))}
      </div>
      {outcome !== "approve" && failed.length > 0 && (
        <fieldset>
          <legend>Criteria not met (the reasons)</legend>
          {failed.map((f) => (
            <label key={f.key} className="row">
              <input type="checkbox" checked={reasons.includes(f.key)} onChange={() => toggle(reasons, setReasons, f.key)} /> {f.label}
            </label>
          ))}
        </fieldset>
      )}
      {outcome === "approve_with_conditions" && (
        <fieldset>
          <legend>Conditions</legend>
          {conditions.map((c) => (
            <label key={c.kind} className="row">
              <input type="checkbox" checked={conds.includes(c.kind)} onChange={() => toggle(conds, setConds, c.kind)} /> {c.label}
            </label>
          ))}
        </fieldset>
      )}
      {outcome === "deny" && (
        <label className="field">
          Or a reason that isn&apos;t about the applicant
          <select className="select" value={nonScreening} onChange={(e) => setNonScreening(e.target.value)}>
            <option value="">None</option>
            <option value="home_no_longer_available">The home is no longer available</option>
            <option value="another_applicant_accepted_first">Another applicant was accepted first</option>
            <option value="applicant_withdrew">The applicant withdrew</option>
          </select>
        </label>
      )}
      <label className="field">
        Why (needed if you differ from the recommendation)
        <textarea className="input" rows={2} maxLength={1000} value={why} onChange={(e) => setWhy(e.target.value)} />
      </label>
      <ErrorNote error={error} />
      <div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            void run({
              action: "decide",
              outcome,
              reasonKeys: outcome === "approve" ? [] : reasons,
              ...(outcome === "deny" && nonScreening ? { nonScreeningReason: nonScreening } : {}),
              ...(outcome === "approve_with_conditions" ? { conditions: conds } : {}),
              ...(why.trim() ? { departureReason: why.trim() } : {}),
            })
          }
        >
          Record my decision
        </button>
      </div>
      <p className="faint">The applicant sees the decision on their application page. It can&apos;t be changed afterwards.</p>
    </div>
  );
}
