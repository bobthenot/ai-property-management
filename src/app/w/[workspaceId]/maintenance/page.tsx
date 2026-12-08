import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { listCases, listLoggedRequests } from "@/modules/cases";
import { getWorkspace, listProperties } from "@/modules/records";
import { listVendors, TRADES } from "@/modules/vendors";
import { CommandButton } from "@/ui/command-button";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/primitives";

import { ReportRepair } from "./report-repair";

export const metadata: Metadata = { title: "Maintenance" };

const STATUS: Record<string, string> = {
  reported: "Reported", triaged: "Triaged", awaiting_quote: "Waiting for a quote", awaiting_approval: "Waiting for your approval",
  approved: "Approved", scheduled: "Scheduled", completed: "Completed", closed: "Closed", cancelled: "Cancelled",
};

export default async function MaintenancePage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { role } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const [cases, requests, properties, vendors] = await Promise.all([listCases(supabase, workspaceId), listLoggedRequests(supabase, workspaceId), listProperties(supabase, workspaceId), listVendors(supabase, workspaceId)]);
  const activeVendors = vendors.filter((v) => v.status === "active");
  const uncovered = TRADES.filter((t) => t.category !== "other" && !activeVendors.some((v) => v.services.some((s) => s.category === t.category)));
  const newRequests = requests.filter((r) => !r.caseId);
  const editable = canEdit(role);
  const base = `/w/${workspaceId}`;
  const api = `/api/v1/workspaces/${workspaceId}`;

  return (
    <main id="main" className="page">
      <PageHeader title="Maintenance" subtitle="Repairs, who is affected, quotes and approvals. Nothing is sent to a contractor until an owner approves it." />
      {newRequests.length > 0 && (
        <Card title="New requests from tenants">
          <ul className="action-list">
            {newRequests.map((r) => (
              <li key={r.id}>
                <span>
                  <Badge tone={r.urgency === "emergency" ? "danger" : r.urgency === "urgent" ? "warning" : "neutral"}>{r.urgency}</Badge> <strong>{r.summary}</strong>
                </span>
                <span className="muted">
                  {r.propertyLabel} · {r.category.replace("_", " ")} · logged {r.loggedAt?.slice(0, 16).replace("T", " ")}
                  {r.urgency !== "routine" && r.urgencySource === "model" && " · the assistant's reading of the tenant's words; your standing rule won't send it until you confirm"}
                  {r.urgencySource === "owner" && " · urgency set by you"}
                </span>
                {editable && (
                  <span className="row">
                    <CommandButton url={`${api}/properties/${r.propertyId}/cases`} body={{ requestId: r.id }} label="Open a case" />
                    {(["routine", "urgent", "emergency"] as const)
                      .filter((u) => u !== r.urgency || r.urgencySource === "model")
                      .map((u) => (
                        <CommandButton key={u} url={`${api}/maintenance-requests/${r.id}/urgency`} body={{ urgency: u }} label={u === r.urgency ? `Confirm ${u}` : `Mark ${u}`} tone="ghost" />
                      ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card
        title="Your vendors"
        actions={
          <Link className={activeVendors.length === 0 ? "btn btn-primary btn-small" : "btn btn-secondary btn-small"} href={`${base}/maintenance/vendors`}>
            {activeVendors.length === 0 ? "Add your vendors" : "Manage vendors"}
          </Link>
        }
      >
        {activeVendors.length === 0 ? (
          <p className="muted">Add the plumber, electrician or handyman you already use, by typing them in or uploading your contacts. Until then, every repair comes to you.</p>
        ) : (
          <p className="muted">
            {activeVendors.length} vendor{activeVendors.length === 1 ? "" : "s"} on file.{" "}
            {uncovered.length > 0 ? `Nobody yet for ${uncovered.map((t) => t.label.toLowerCase()).join(", ")}: those jobs come to you.` : "Every kind of job has someone."}
          </p>
        )}
      </Card>
      <Card title="Repairs">
        {cases.length === 0 ? (
          <EmptyState title="No repairs recorded">
            <p>Requests tenants send by text appear above; you can also report one yourself.</p>
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Repair</th>
                  <th scope="col">Property</th>
                  <th scope="col">Status</th>
                  <th scope="col">Who pays</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`${base}/maintenance/${c.id}`}>{c.title}</Link> {c.urgency !== "routine" && <Badge tone={c.urgency === "emergency" ? "danger" : "warning"}>{c.urgency}</Badge>}
                    </td>
                    <td>{c.propertyLabel}</td>
                    <td>{STATUS[c.repairStatus] ?? c.repairStatus}</td>
                    <td>{c.responsibilityStatus === "not_assessed" ? "Not assessed" : `${c.responsibilityStatus}${c.responsibilityParty ? `: ${c.responsibilityParty}` : ""}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editable && properties.length > 0 && (
        <Card title="Report a repair yourself">
          <ReportRepair workspaceId={workspaceId} properties={properties.filter((p) => p.status === "active").map((p) => ({ id: p.id, label: p.label }))} />
        </Card>
      )}
    </main>
  );
}
