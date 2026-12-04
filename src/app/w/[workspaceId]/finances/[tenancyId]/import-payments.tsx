"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { importLedgerCsv, type LedgerImportResult } from "@/modules/money";
import { apiRequest, errorMessage } from "@/ui/api-client";
import { LedgerImportPreview } from "@/ui/finance/finance-panels";
import { Notice } from "@/ui/primitives";

const fmt = (minor: number, currency: string) => new Intl.NumberFormat("en-AU", { style: "currency", currency }).format(minor / 100);

/**
 * Bank or ledger export (CSV) -> preview -> decisions -> record. The file is
 * read in the browser; only the parsed rows, the file's SHA-256 and the
 * owner's keep/skip decisions are sent. Nothing is recorded until confirmed,
 * and the database records the whole file or nothing.
 */
export function ImportPayments({ workspaceId, tenancyId, currency, knownKeys, knownTxns }: { workspaceId: string; tenancyId: string; currency: string; knownKeys: string[]; knownTxns: string[] }) {
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; sha: string } | null>(null);
  const [preview, setPreview] = useState<LedgerImportResult | null>(null);
  const [decisions, setDecisions] = useState<Record<number, "keep" | "skip">>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  async function choose(f: File | undefined) {
    setError(null);
    setResult(null);
    setPreview(null);
    setDecisions({});
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) return setError("Use a CSV file under 2 MB.");
    const bytes = await f.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const sha = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const text = new TextDecoder().decode(bytes);
    setFile({ name: f.name, sha });
    setPreview(importLedgerCsv({ csv: text, currency, tenancyId, source: "bank_import", newId: () => crypto.randomUUID(), knownSimilarityKeys: new Set(knownKeys), knownTransactionIds: new Set(knownTxns) }));
  }

  const undecided = preview ? preview.rows.filter((r) => r.similarity !== "none" && !decisions[r.row]) : [];

  async function record() {
    if (!preview || !file) return;
    setBusy(true);
    setError(null);
    const r = await apiRequest<{ recorded: number; skipped: number; alreadyImported: boolean }>(
      `/api/v1/workspaces/${workspaceId}/tenancies/${tenancyId}/payments/import`,
      {
        method: "POST",
        body: {
          fileName: file.name.slice(0, 255),
          fileSha256: file.sha,
          rowCount: preview.totals.rows,
          rows: preview.rows,
          decisions: Object.entries(decisions).map(([row, resolution]) => ({ row: Number(row), resolution })),
        },
      },
    );
    setBusy(false);
    if (!r.ok) return setError(errorMessage(r.code, r.correlationId));
    setResult(r.data.alreadyImported ? "This file was already imported; nothing changed." : `Recorded ${r.data.recorded} payments; skipped ${r.data.skipped}.`);
    setPreview(null);
    router.refresh();
  }

  return (
    <div className="stack">
      <div className="field">
        <label htmlFor="csv-file">Bank or ledger export (CSV)</label>
        <input id="csv-file" type="file" accept=".csv,text/csv" onChange={(e) => void choose(e.target.files?.[0])} />
        <span className="hint">Needs a date column and an amount (or credit) column. Debits are ignored.</span>
      </div>
      {preview && (
        <>
          <LedgerImportPreview result={preview} currency={currency} />
          {preview.rows.some((r) => r.similarity !== "none") && (
            <fieldset className="stack">
              <legend>These rows look like payments already recorded or earlier rows. Two real payments can look alike: decide each one.</legend>
              {preview.rows
                .filter((r) => r.similarity !== "none")
                .map((r) => (
                  <div key={r.row} className="row">
                    <span>
                      Row {r.row}: {r.receivedOn} · {fmt(r.amountMinor, currency)} · {r.reference || "no reference"}
                    </span>
                    <label className="row">
                      <input type="radio" name={`row-${r.row}`} checked={decisions[r.row] === "keep"} onChange={() => setDecisions({ ...decisions, [r.row]: "keep" })} /> Keep (a separate payment)
                    </label>
                    <label className="row">
                      <input type="radio" name={`row-${r.row}`} checked={decisions[r.row] === "skip"} onChange={() => setDecisions({ ...decisions, [r.row]: "skip" })} /> Skip (already recorded)
                    </label>
                  </div>
                ))}
            </fieldset>
          )}
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={busy || undecided.length > 0 || preview.rows.length === 0} onClick={() => void record()}>
              {busy ? "Recording…" : `Record ${preview.rows.length - Object.values(decisions).filter((d) => d === "skip").length} payments`}
            </button>
            {undecided.length > 0 && <span className="muted">Decide {undecided.length} more row(s) first.</span>}
          </div>
        </>
      )}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      {result && (
        <Notice tone="success" role="status">
          {result}
        </Notice>
      )}
    </div>
  );
}
