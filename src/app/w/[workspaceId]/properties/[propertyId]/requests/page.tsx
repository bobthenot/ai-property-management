import type { Metadata } from "next";

import { canEdit, loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { getProperty, getWorkspace } from "@/modules/records";
import { listTenantRequests, protectedComplaints, type ComplaintRow } from "@/modules/tenant-requests";
import { CommandButton } from "@/ui/command-button";
import { Badge, Card, EmptyState, Notice } from "@/ui/primitives";
import { ConfirmMoveOut } from "@/ui/tenant-requests/confirm-move-out";

export const metadata: Metadata = { title: "Tenant requests" };

const CATEGORY: Record<string, string> = {
  noise: "Noise",
  smoke_smell: "Smoke or smell",
  neighbour_behaviour: "Neighbour",
  shared_space: "Shared space",
  parking: "Parking",
  pets: "Pets",
  rubbish: "Rubbish",
  other: "Other",
};
const OPEN = new Set(["open", "acknowledged", "intent", "requested", "offered"]);

function day(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

/** A reminder, never a block: complaints are protected activity for 6 months. */
function ProtectedWarning({ complaints }: { complaints: ComplaintRow[] }) {
  if (!complaints.length) return null;
  return (
    <Notice tone="warning">
      This tenant made a complaint on {day(complaints[0]!.openedAt)}. Make sure this decision is not because of it.
    </Notice>
  );
}

export default async function TenantRequestsPage({ params }: { params: Promise<{ workspaceId: string; propertyId: string }> }) {
  const { workspaceId, propertyId } = await params;
  const { supabase, user } = await requirePageSession();
  const [{ role }, property, data] = await loadOrNotFound(() =>
    Promise.all([getWorkspace(supabase, workspaceId, user.id), getProperty(supabase, workspaceId, propertyId), listTenantRequests(supabase, propertyId)]),
  );
  const editable = canEdit(role) && property.status === "active";
  const api = `/api/v1/workspaces/${workspaceId}/tenant-requests`;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: property.timezone }).format(new Date());
  const tenancyLabel = new Map(data.tenancies.map((t) => [t.id, t.label]));
  const who = (tenancyId: string | null, contact: string) => (tenancyId && tenancyLabel.get(tenancyId)) || contact;

  return (
    <div className="stack">
      <p className="muted">
        What tenants have texted in that needs you. You also get each one by text. The assistant never accepts notice, quotes rent or promises action on
        your behalf.
      </p>

      <Card title="Move-outs">
        {data.moveOuts.length === 0 ? (
          <EmptyState title="No move-outs" />
        ) : (
          <div className="stack">
            {data.moveOuts.map((m) => (
              <div key={m.id} className="stack">
                <div className="row">
                  <strong>{who(m.tenancyId, m.contactAddress)}</strong>
                  <span>{m.requestedDate ? `wants to leave on ${m.requestedDate}` : "wants to leave (no date yet)"}</span>
                  {m.early && <Badge tone="warning">Earlier than the notice allows (earliest {m.earliestValidDate})</Badge>}
                  <Badge tone={m.status === "intent" ? "warning" : "neutral"}>{m.status.replace(/_/g, " ")}</Badge>
                </div>
                {editable && m.status === "intent" && (
                  <>
                    <p className="faint">Ask the tenant for their notice in writing. Once you have it, confirm it here.</p>
                    <ConfirmMoveOut url={`${api}/move-outs/${m.id}`} tenancies={data.tenancies} tenancyId={m.tenancyId} endsOn={m.requestedDate} today={today} />
                  </>
                )}
                {editable && m.status === "notice_confirmed" && (
                  <span className="row">
                    <CommandButton url={`${api}/move-outs/${m.id}`} body={{ action: "completed" }} label="Keys back, mark done" />
                    <CommandButton url={`${api}/move-outs/${m.id}`} body={{ action: "cancelled" }} label="Cancel move-out" tone="ghost" confirm="Also withdraw the tenancy notice on the tenancy page." />
                  </span>
                )}
                {editable && m.status === "intent" && (
                  <CommandButton url={`${api}/move-outs/${m.id}`} body={{ action: "cancelled" }} label="Cancel" tone="ghost" />
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Renewal requests">
        {data.renewals.length === 0 ? (
          <EmptyState title="No renewal requests" />
        ) : (
          <div className="stack">
            {data.renewals.map((r) => (
              <div key={r.id} className="stack">
                <div className="row">
                  <strong>{who(r.tenancyId, r.contactAddress)}</strong>
                  <span>would like to renew{r.termWanted ? ` (${r.termWanted})` : ""}</span>
                  {r.leaseEndsOn && <span className="faint">lease ends {r.leaseEndsOn}</span>}
                  <Badge tone={OPEN.has(r.status) ? "warning" : "neutral"}>{r.status.replace(/_/g, " ")}</Badge>
                </div>
                {r.tenantQuestions && <p className="faint">They asked: {r.tenantQuestions}</p>}
                {editable && (r.status === "requested" || r.status === "offered") && (
                  <>
                    <ProtectedWarning complaints={protectedComplaints(data.complaints, r.tenancyId, r.contactAddress, today)} />
                    <span className="row">
                      {r.status === "requested" && (
                        <CommandButton url={`${api}/renewals/${r.id}`} body={{ status: "offered" }} label="Offer a renewal" confirm="Then set the new term and rent on the tenancy page and send the offer." />
                      )}
                      <CommandButton url={`${api}/renewals/${r.id}`} body={{ status: "not_renewing" }} label="Not renewing" tone="ghost" confirm="The tenant hears you have answered; tell them yourself by text." />
                    </span>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Complaints">
        {data.complaints.length === 0 ? (
          <EmptyState title="No complaints" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>From</th>
                <th>About</th>
                <th>What they said</th>
                <th>Reports</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.complaints.map((c) => (
                <tr key={c.id}>
                  <td>{who(c.tenancyId, c.contactAddress)}</td>
                  <td>
                    {CATEGORY[c.category] ?? c.category}
                    {c.happeningNow && OPEN.has(c.status) && <Badge tone="warning">Happening now</Badge>}
                    {c.location && <div className="faint">{c.location}</div>}
                  </td>
                  <td>{c.summary}</td>
                  <td>{c.reportCount}</td>
                  <td>
                    <Badge tone={OPEN.has(c.status) ? "warning" : "neutral"}>{c.status.replace(/_/g, " ")}</Badge>
                  </td>
                  <td>
                    {editable && OPEN.has(c.status) && (
                      <span className="row">
                        {c.status === "open" && <CommandButton url={`${api}/complaints/${c.id}`} body={{ status: "acknowledged" }} label="Looking into it" tone="ghost" />}
                        <CommandButton url={`${api}/complaints/${c.id}`} body={{ status: "resolved" }} label="Sorted" tone="ghost" />
                        <CommandButton url={`${api}/complaints/${c.id}`} body={{ status: "no_action" }} label="No action" tone="ghost" />
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="faint">Never tell the other tenant who complained. A complaint is protected for 6 months: you&apos;ll see a reminder before a renewal refusal for that tenant.</p>
      </Card>
    </div>
  );
}
