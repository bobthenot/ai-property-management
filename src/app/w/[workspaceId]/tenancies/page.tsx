import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { localDate } from "@/modules/money";
import { getTenancy, getWorkspace, listOpenIntakes, listTenancies, tenancy } from "@/modules/records";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/primitives";
import { describeRent, describeState } from "@/ui/tenancy/format";

export const metadata: Metadata = { title: "Tenancies" };

export default async function TenanciesPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { role } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const [rows, intakes] = await Promise.all([listTenancies(supabase, workspaceId), listOpenIntakes(supabase, workspaceId)]);
  const details = await Promise.all(rows.map((r) => getTenancy(supabase, workspaceId, r.id)));
  const base = `/w/${workspaceId}`;

  return (
    <main id="main" className="page">
      <PageHeader
        title="Tenancies"
        subtitle={`${rows.filter((r) => r.status === "active").length} active`}
        actions={canEdit(role) ? <Link className="btn btn-primary" href={`${base}/tenancies/new`}>Add a tenancy from its agreement</Link> : undefined}
      />
      {intakes.length > 0 && (
        <Card title="Agreements being reviewed">
          <ul className="action-list">
            {intakes.map((i) => (
              <li key={i.id}>
                <Link href={`${base}/tenancies/intake/${i.id}`}>
                  {i.amendsTenancyId ? "Amendment" : "Agreement"} for {i.propertyLabel}
                </Link>
                <span className="muted">
                  {i.status === "awaiting_upload" ? "Waiting for the file" : i.documentState === "ready" ? "Ready to review" : "Being checked and read"} · draft, not in force
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {rows.length === 0 ? (
        <Card>
          <EmptyState title="No tenancies yet">
            <p>Add a tenancy by uploading its agreement. You check each term against the document before anything takes effect.</p>
          </EmptyState>
        </Card>
      ) : (
        <Card>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Tenancy</th>
                  <th scope="col">Property</th>
                  <th scope="col">Agreement</th>
                  <th scope="col">Rent</th>
                </tr>
              </thead>
              <tbody>
                {details.map((d) => {
                  const terms = d.record ? tenancy.currentTerms(d.record, localDate(d.timezone)) ?? d.record.versions.at(-1)!.terms : null;
                  return (
                    <tr key={d.row.id}>
                      <td>
                        <Link href={`${base}/tenancies/${d.row.id}`}>{d.row.label}</Link>
                        {d.row.scope === "part" && <> <Badge>Room or part</Badge></>}
                      </td>
                      <td>{d.row.propertyLabel}</td>
                      <td>
                        {d.row.status === "ended" ? <Badge>Ended {d.row.endedOn}</Badge> : d.record ? describeState(tenancy.tenancyStateAt(d.record, localDate(d.timezone))) : "—"}
                      </td>
                      <td>{terms ? describeRent(terms.rent.value) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </main>
  );
}
