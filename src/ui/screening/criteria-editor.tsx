"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage, newIdempotencyKey } from "@/ui/api-client";
import { Notice } from "@/ui/primitives";

/**
 * Edits the property's screening criteria as structured text. Criteria are
 * set up per landlord, so the editor is deliberately plain: the server
 * validates every field (including that no criterion reads a protected
 * attribute) and shows each problem.
 */
export function CriteriaEditor({
  baseUrl,
  draftId,
  initial,
  starter,
  editable,
}: {
  baseUrl: string;
  draftId: string | null;
  initial: unknown;
  starter: unknown;
  editable: boolean;
}) {
  const router = useRouter();
  const [text, setText] = useState(() => JSON.stringify(initial ?? starter, null, 2));
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(draftId);

  async function save(): Promise<string | null> {
    setError(null);
    setProblems([]);
    let criteria: unknown;
    try {
      criteria = JSON.parse(text);
    } catch {
      setError("That isn't valid JSON. Check commas and quotes.");
      return null;
    }
    setBusy(true);
    const r = await apiRequest<{ draft: { id: string } }>(`${baseUrl}/screening-criteria`, { method: "POST", body: { criteria }, idempotencyKey: newIdempotencyKey() });
    setBusy(false);
    if (!r.ok) {
      const list = (r.details as { problems?: { key: string | null; problem: string }[] }).problems;
      if (list?.length) setProblems(list.map((p) => (p.key ? `${p.key}: ${p.problem}` : p.problem)));
      else setError(errorMessage(r.code, r.correlationId));
      return null;
    }
    setSaved(r.data.draft.id);
    router.refresh();
    return r.data.draft.id;
  }

  async function publish() {
    const id = await save();
    if (!id) return;
    setBusy(true);
    const r = await apiRequest(`${baseUrl}/screening-criteria/publish`, { method: "POST", body: { setId: id }, idempotencyKey: newIdempotencyKey() });
    setBusy(false);
    if (!r.ok) return setError(errorMessage(r.code, r.correlationId));
    setSaved(null);
    router.refresh();
  }

  if (!editable) return <pre className="code-block">{text}</pre>;
  return (
    <div className="stack">
      <textarea className="input mono" rows={22} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Criteria" />
      {problems.length > 0 && (
        <Notice tone="danger" role="alert">
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Notice>
      )}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <div className="row">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void save()}>
          Save draft
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void publish()}>
          Publish
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setText(JSON.stringify(starter, null, 2))}>
          Start from the starter set
        </button>
        {saved && <span className="faint">Draft saved</span>}
      </div>
      <p className="faint">
        Kinds: income_multiple (multiple), rental_history_months (min), no_eviction_orders (withinYears), references (minPositive), max_occupants (max),
        fact_number (fact, op, value), fact_yes_no (fact, passIf). onFail: deny, conditions or review. Publishing freezes this version; open vacancies keep the version they were opened with.
      </p>
    </div>
  );
}
