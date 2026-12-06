import type { Metadata } from "next";
import Link from "next/link";

import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { localDate, propertyFinanceSummary, tenancyFinance } from "@/modules/money";
import { getWorkspace, listProperties, listTenancies } from "@/modules/records";
import { Card, EmptyState, PageHeader } from "@/ui/primitives";

export const metadata: Metadata = { title: "Finances" };

const fmt = (minor: number, currency: string) => new Intl.NumberFormat("en-AU", { style: "currency", currency }).format(minor / 100);

/**
 * Rent expected (from activated agreements) beside rent received (recorded
 * payments), per tenancy, and income and expenses per property. Property OS
 * records money; it does not move it.
 */
export default async function FinancesPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const tenancies = (await listTenancies(supabase, workspaceId)).filter((t) => t.status === "active" || t.status === "ended");
  const finances = await Promise.all(tenancies.map((t) => tenancyFinance(supabase, workspaceId, t.id)));
  const properties = (await listProperties(supabase, workspaceId)).filter((p) => tenancies.some((t) => t.propertyId === p.id));
  const year = localDate("UTC").slice(0, 4);
  const summaries = await Promise.all(properties.map(async (p) => ({ p, s: await propertyFinanceSummary(supabase, workspaceId, { id: p.id, currency: p.currency }, { from: `${year}-01-01`, to: `${year}-12-31` }) })));
  const base = `/w/${workspaceId}`;

  return (
    <main id="main" className="page">
      <PageHeader title="Finances" subtitle="Rent expected from confirmed agreements, beside money actually recorded as received. No payments are processed here." />
      {finances.length === 0 ? (
        <Card>
          <EmptyState title="No rent to show yet">
            <p>Rent schedules start when a tenancy is activated from its confirmed agreement.</p>
          </EmptyState>
        </Card>
      ) : (
        <Card title="Rent by tenancy">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Tenancy</th>
                  <th scope="col">Expected to date</th>
                  <th scope="col">Received</th>
                  <th scope="col">Outstanding</th>
                  <th scope="col">Credit</th>
                  <th scope="col">Paid to</th>
                </tr>
              </thead>
              <tbody>
                {finances.map((f) => (
                  <tr key={f.tenancy.row.id}>
                    <td>
                      <Link href={`${base}/finances/${f.tenancy.row.id}`}>{f.tenancy.row.label}</Link>
                      <div className="muted">{f.tenancy.row.propertyLabel}</div>
                    </td>
                    {f.balance ? (
                      <>
                        <td>{fmt(f.balance.expectedToDateMinor, f.balance.currency)}</td>
                        <td>{fmt(f.balance.receivedMinor, f.balance.currency)}</td>
                        <td>{fmt(f.balance.arrearsMinor, f.balance.currency)}</td>
                        <td>{fmt(f.balance.creditMinor, f.balance.currency)}</td>
                        <td>{f.balance.paidTo ?? "Nothing recorded"}</td>
                      </>
                    ) : (
                      <td colSpan={5}>Not activated</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {summaries.length > 0 && (
        <Card title={`Income and expenses, ${year} (cash basis)`}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Property</th>
                  <th scope="col">Rent received</th>
                  <th scope="col">Expenses paid</th>
                  <th scope="col">Net</th>
                  <th scope="col">Without invoice</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map(({ p, s }) => (
                  <tr key={p.id}>
                    <td>{p.label}</td>
                    <td>{fmt(s.incomeMinor, s.currency)}</td>
                    <td>{fmt(s.expensesMinor, s.currency)}</td>
                    <td>{fmt(s.netMinor, s.currency)}</td>
                    <td>{s.expensesWithoutInvoice}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="faint">Estimated expenses (approved quotes not yet paid) are left out until you record payment.</p>
        </Card>
      )}
    </main>
  );
}
