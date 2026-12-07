import type { LedgerImportResult, StatementFinding, TenancyBalance } from "@/modules/money";

import { FALLBACK_LOCALE, formatDate, formatMoney } from "@/modules/locale";

import { Badge, Card, Notice, Stat } from "../primitives";

/**
 * Server-safe presentational panels for the money module. They render what
 * the deterministic functions computed and add nothing: expected charges and
 * observed payments stay visibly separate, and "paid" appears only where a
 * recorded payment was allocated.
 */


const STATUS: Record<TenancyBalance["charges"][number]["status"], { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  paid: { label: "Paid", tone: "success" },
  part_paid: { label: "Part paid", tone: "warning" },
  unpaid: { label: "Unpaid", tone: "danger" },
  not_yet_due: { label: "Not yet due", tone: "neutral" },
};

export function RentBalancePanel({ balance, recentPeriods = 8, locale = FALLBACK_LOCALE }: { balance: TenancyBalance; recentPeriods?: number; locale?: string }) {
  const fmt = (minor: number, currency: string) => formatMoney(minor, currency, locale);
  const c = balance.currency;
  const due = balance.charges.filter((x) => x.charge.dueOn <= balance.asOf);
  const shown = [...due.slice(-recentPeriods), ...balance.charges.filter((x) => x.charge.dueOn > balance.asOf).slice(0, 2)];
  return (
    <Card title="Rent: expected and received" id="rent-balance">
      <div className="grid grid-4">
        <Stat value={fmt(balance.expectedToDateMinor, c)} label="Expected to date" />
        <Stat value={fmt(balance.receivedMinor, c)} label="Received (recorded)" />
        <Stat value={fmt(balance.arrearsMinor, c)} label="Outstanding" />
        <Stat value={balance.paidTo ?? "Nothing recorded"} label="Paid to" />
      </div>
      {balance.creditMinor > 0 && <Notice tone="info">{fmt(balance.creditMinor, c)} received in advance is held as credit against future rent.</Notice>}
      {balance.unallocatedPayments.length > 0 && (
        <Notice tone="warning" title="Payments not applied">
          {balance.unallocatedPayments.length} payment(s) belong to another tenancy or currency and were not counted.
        </Notice>
      )}
      <div className="table-wrap">
        <table className="table">
          <caption className="visually-hidden">Rent periods as of {balance.asOf}</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">Due</th>
              <th scope="col">Expected</th>
              <th scope="col">Applied</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((x) => (
              <tr key={x.charge.id}>
                <td>
                  {x.charge.periodStart} – {x.charge.periodEnd}
                  {x.charge.prorated && <span title={x.charge.basis}> (part period)</span>}
                </td>
                <td>{formatDate(x.charge.dueOn, locale)}</td>
                <td>{fmt(x.charge.amount.amountMinor, c)}</td>
                <td>{fmt(x.allocatedMinor, c)}</td>
                <td>
                  <Badge tone={STATUS[x.status].tone}>{x.overdue && x.status !== "paid" ? `${STATUS[x.status].label}, overdue` : STATUS[x.status].label}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function LedgerImportPreview({ result, currency, locale = FALLBACK_LOCALE }: { result: LedgerImportResult; currency: string; locale?: string }) {
  const fmt = (minor: number, cur: string) => formatMoney(minor, cur, locale);
  return (
    <Card title="Ledger import preview" id="ledger-import">
      <p>
        {result.totals.accepted} of {result.totals.rows} rows would be recorded as payments received ({fmt(result.totals.amountMinor, currency)}).{" "}
        {result.totals.needsDecision > 0 && `${result.totals.needsDecision} need your decision. `}
        {result.totals.ignored > 0 && `${result.totals.ignored} rows would be skipped.`} Nothing is saved until you confirm.
      </p>
      {result.issues.length > 0 && (
        <ul>
          {result.issues.map((i) => (
            <li key={`${i.row}-${i.code}`}>
              <Badge tone={i.code === "debit_ignored" || i.code === "duplicate_transaction" ? "neutral" : "warning"}>{i.code.replaceAll("_", " ")}</Badge> {i.message}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function StatementFindings({ findings, currency, locale = FALLBACK_LOCALE }: { findings: StatementFinding[]; currency: string; locale?: string }) {
  const fmt = (minor: number, cur: string) => formatMoney(minor, cur, locale);
  if (findings.length === 0) {
    return <Notice tone="success" title="Statement checked">The statement agrees with the rent schedule and the agreed management fee.</Notice>;
  }
  return (
    <Card title="Questions for the agency" id="statement-findings">
      <ul>
        {findings.map((f) => (
          <li key={f.code}>
            <Badge tone={f.severity === "question" ? "warning" : "info"}>{f.severity === "question" ? "Ask" : "Note"}</Badge> {f.message}
            {f.amountMinor !== null && ` (${fmt(f.amountMinor, currency)})`}
          </li>
        ))}
      </ul>
    </Card>
  );
}
