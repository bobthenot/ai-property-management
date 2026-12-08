import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, listExpenses, tenancyFinance } from "@/modules/money";
import { getWorkspace, workspaceFormatting } from "@/modules/records";
import { CommandButton } from "@/ui/command-button";
import { RentBalancePanel } from "@/ui/finance/finance-panels";
import { Badge, Card, EmptyState, Notice, PageHeader } from "@/ui/primitives";
import { SimpleForm } from "@/ui/simple-form";

import { ImportPayments } from "./import-payments";
import { ReversePayment } from "./reverse-payment";

export const metadata: Metadata = { title: "Rent and payments" };


export default async function TenancyFinancePage({ params }: { params: Promise<{ workspaceId: string; tenancyId: string }> }) {
  const { workspaceId, tenancyId } = await params;
  requireUuid(workspaceId);
  requireUuid(tenancyId);
  const { supabase, user } = await requirePageSession();
  const format = await workspaceFormatting(supabase, workspaceId);
  const fmt = format.money;
  const [{ role }, f] = await loadOrNotFound(() => Promise.all([getWorkspace(supabase, workspaceId, user.id), tenancyFinance(supabase, workspaceId, tenancyId)]));
  const expenses = await listExpenses(supabase, workspaceId, f.tenancy.row.propertyId);
  const editable = canEdit(role) && f.tenancy.row.status !== "draft";
  const currency = f.tenancy.currency;
  const api = `/api/v1/workspaces/${workspaceId}`;
  const recorded = f.payments.filter((p) => p.status === "recorded");

  return (
    <main id="main" className="page">
      <PageHeader
        breadcrumbs={
          <>
            <Link href={`/w/${workspaceId}/finances`}>Finances</Link>
            <span aria-hidden="true">›</span>
            <span>{f.tenancy.row.label}</span>
          </>
        }
        title="Rent and payments"
        subtitle={`${f.tenancy.row.label} · ${f.tenancy.row.propertyLabel} · as of ${f.asOf}`}
        actions={<Link className="btn btn-secondary" href={`/w/${workspaceId}/tenancies/${tenancyId}`}>Tenancy</Link>}
      />
      {!f.balance ? (
        <Card>
          <EmptyState title="No rent schedule">
            <p>The schedule starts when the tenancy is activated from its confirmed agreement.</p>
          </EmptyState>
        </Card>
      ) : (
        <>
          <RentBalancePanel balance={f.balance} recentPeriods={10} locale={format.forProperty(f.tenancy.row.propertyId).locale} />
          {f.upcoming.length > 0 && (
            <p className="muted">
              Next: {f.upcoming.map((c) => `${fmt(c.amount.amountMinor, currency)} due ${format.date(c.dueOn)}`).join(" · ")}
            </p>
          )}
          <p className="faint">
            Expected rent is calculated from the agreement versions in force (rent in advance, part periods prorated by day; {f.conventions}). Payments are applied to the oldest unpaid period first. Nothing counts as paid unless a payment is recorded.
          </p>
        </>
      )}

      <div className="split">
        <Card title="Payments received">
          {f.payments.length === 0 ? (
            <p className="muted">None recorded.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Received</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Reference</th>
                    <th scope="col">Source</th>
                    <th scope="col" />
                  </tr>
                </thead>
                <tbody>
                  {[...f.payments].reverse().map((p) => (
                    <tr key={p.id}>
                      <td>{format.date(p.receivedOn)}</td>
                      <td>{p.status === "reversed" ? <s>{fmt(p.amountMinor, p.currency)}</s> : fmt(p.amountMinor, p.currency)}</td>
                      <td>{p.reference ?? "—"}</td>
                      <td>
                        {p.source === "import" ? `Import, row ${p.sourceRowNumber}` : "Entered"}
                        {p.keptDespiteSimilarity && <> <Badge tone="warning">Kept as separate</Badge></>}
                        {p.status === "reversed" && <> <Badge>Reversed: {p.reversalReason}</Badge></>}
                      </td>
                      <td>{editable && p.status === "recorded" && <ReversePayment url={`${api}/tenancies/${tenancyId}/payments/${p.id}/reverse`} version={p.version} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        {editable && f.balance && (
          <div className="stack">
            <Card title="Record a payment">
              <SimpleForm
                url={`${api}/tenancies/${tenancyId}/payments`}
                submitLabel="Record payment"
                fields={[
                  { name: "receivedOn", label: "Received on", type: "date", required: true, defaultValue: f.asOf },
                  { name: "amountMinor", label: `Amount (${currency})`, type: "money", required: true },
                  { name: "reference", label: "Reference", hint: "As it appears on the bank statement" },
                  { name: "keepIfSimilar", label: "This is a separate payment even if one with the same date, amount and reference exists", type: "checkbox" },
                ]}
              />
            </Card>
            <Card title="Import a bank export">
              <ImportPayments locale={format.forProperty(f.tenancy.row.propertyId).locale} workspaceId={workspaceId} tenancyId={tenancyId} currency={currency} knownKeys={recorded.map((p) => p.similarityKey)} knownTxns={recorded.flatMap((p) => (p.sourceTransactionId ? [p.sourceTransactionId] : []))} />
            </Card>
          </div>
        )}
      </div>

      <Card title={`Expenses for ${f.tenancy.row.propertyLabel}`}>
        {expenses.length === 0 ? (
          <p className="muted">None recorded.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Incurred</th>
                  <th scope="col">Payee</th>
                  <th scope="col">What</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Status</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {expenses.map((e) => (
                  <tr key={e.id}>
                    <td>{format.date(e.incurredOn)}</td>
                    <td>{e.payee}</td>
                    <td>
                      {e.description}
                      {e.maintenanceCaseId && (
                        <>
                          {" "}
                          <Link href={`/w/${workspaceId}/maintenance/${e.maintenanceCaseId}`}>repair</Link>
                        </>
                      )}
                    </td>
                    <td>{fmt(e.amount.amountMinor, e.amount.currency)}</td>
                    <td>
                      <Badge tone={e.status === "recorded" ? "success" : e.status === "disputed" ? "warning" : "neutral"}>{e.status}</Badge>
                      {!e.invoiceDocumentId && e.status === "recorded" && <> <Badge tone="warning">No invoice</Badge></>}
                    </td>
                    <td>
                      {editable && e.status === "estimated" && (
                        <CommandButton url={`${api}/properties/${e.propertyId}/expenses/${e.id}`} method="PATCH" body={{ expectedVersion: e.version, status: "recorded", paidOn: f.asOf }} label="Mark paid today" confirm="Record that this was paid today?" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {editable && (
          <details>
            <summary>Record an expense</summary>
            <SimpleForm
              url={`${api}/properties/${f.tenancy.row.propertyId}/expenses`}
              submitLabel="Record expense"
              fields={[
                { name: "category", label: "Category", type: "select", options: EXPENSE_CATEGORIES.map((c) => ({ value: c, label: EXPENSE_CATEGORY_LABELS[c] })) },
                { name: "payee", label: "Paid to", required: true },
                { name: "description", label: "What for", required: true },
                { name: "amountMinor", label: `Amount (${currency})`, type: "money", required: true },
                { name: "incurredOn", label: "Incurred on", type: "date", required: true, defaultValue: f.asOf },
                { name: "paidOn", label: "Paid on", type: "date" },
                { name: "status", label: "Status", type: "select", options: [{ value: "recorded", label: "Paid" }, { value: "estimated", label: "Estimate (not paid yet)" }, { value: "disputed", label: "Disputed" }] },
              ]}
            />
            <Notice tone="info">Attach invoices from Documents once document types other than leases are enabled.</Notice>
          </details>
        )}
      </Card>
    </main>
  );
}
