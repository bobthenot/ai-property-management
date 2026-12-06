"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { importLedgerCsv, type LedgerImportResult } from "@/modules/money";
import { apiRequest, errorMessage } from "@/ui/api-client";
import { LedgerImportPreview } from "@/ui/finance/finance-panels";
import { Notice } from "@/ui/primitives";

const fmt = (minor: number, currency: string) => new Intl.NumberFormat("en-AU", { style: "currency", currency }).format(minor / 100);

/**
 * Bank or ledger export (CSV) -> preview -> decisions -> record. The browser
 * previews the file; on confirmation the file itself and the owner's
 * keep/skip decisions are sent, and the server parses and hashes it again.
 * Nothing is recorded until confirmed, and the database records the whole
 * file or nothing.
 */
export function ImportPayments({ workspaceId, tenancyId, currency, knownKeys, knownTxns }: { workspaceId: string; tenancyId: string; currency: string; knownKeys: string[]; knownTxns: string[] }) {
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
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
    if (f.size > 1_400_000) return setError("Use a CSV file under 1.4 MB (split a longer export by date).");
    // Most exports are UTF-8; older Spanish bank exports are Windows-1252
    // ("Operación"). The server re-parses exactly this text.
    const bytes = await f.arrayBuffer();
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder("windows-1252").decode(bytes);
    }
    setFile({ name: f.name, text });
    setPreview(importLedgerCsv({ csv: text, currency, tenancyId, source: "bank_import", newId: () => crypto.randomUUID(), knownSimilarityKeys: new Set(knownKeys), knownTransactionIds: new Set(knownTxns) }));
  }

  const undecided = preview ? preview.rows.filter((r) => r.similarity !== "none" && !decisions[r.row]) : [];
  // The database refuses the whole file for these; say which rows before sending.
  const today = new Date().toISOString().slice(0, 10);
  const futureRows = preview ? preview.rows.filter((r) => r.receivedOn > today).map((r) => r.row) : [];
  const tooMany = preview ? preview.rows.length > 5000 : false;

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
          csv: file.text,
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
        <span className="hint">
          Needs a date column and an amount (or credit) column, in English or Spanish (Fecha, Importe). Amounts such as 1,234.56 or 1.234,56 are both read; one that could be read two ways is flagged, never guessed. Debits are ignored.
        </span>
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
            <button type="button" className="btn btn-primary" disabled={busy || undecided.length > 0 || preview.rows.length === 0 || futureRows.length > 0 || tooMany} onClick={() => void record()}>
              {busy ? "Recording…" : `Record ${preview.rows.length - Object.values(decisions).filter((d) => d === "skip").length} payments`}
            </button>
            {undecided.length > 0 && <span className="muted">Decide {undecided.length} more row(s) first.</span>}
            {futureRows.length > 0 && <span className="error-text">Row(s) {futureRows.slice(0, 10).join(", ")} are dated in the future. Fix the file first.</span>}
            {tooMany && <span className="error-text">More than 5,000 payments: split the file by date.</span>}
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
