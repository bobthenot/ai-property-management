import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getCase, matchContractors } from "@/modules/cases";
import { localDate } from "@/modules/money";
import { getWorkspace } from "@/modules/records";
import { CommandButton } from "@/ui/command-button";
import { Badge, Card, Notice, PageHeader } from "@/ui/primitives";
import { SimpleForm } from "@/ui/simple-form";

import { ActionDecision } from "../../inbox/action-decision";

export const metadata: Metadata = { title: "Repair" };

const fmt = (minor: number, currency: string) => new Intl.NumberFormat("en-AU", { style: "currency", currency }).format(minor / 100);
const NEXT: Record<string, { to: string; label: string }[]> = {
  reported: [{ to: "triaged", label: "Mark triaged" }, { to: "cancelled", label: "Cancel" }],
  triaged: [{ to: "awaiting_quote", label: "Waiting for a quote" }, { to: "scheduled", label: "Mark scheduled" }, { to: "completed", label: "Mark completed" }, { to: "cancelled", label: "Cancel" }],
  awaiting_quote: [{ to: "cancelled", label: "Cancel" }],
  awaiting_approval: [{ to: "awaiting_quote", label: "Ask for another quote" }, { to: "cancelled", label: "Cancel" }],
  approved: [{ to: "scheduled", label: "Mark scheduled" }, { to: "completed", label: "Mark completed" }],
  scheduled: [{ to: "completed", label: "Mark completed" }, { to: "cancelled", label: "Cancel" }],
  completed: [{ to: "closed", label: "Close" }, { to: "triaged", label: "Reopen" }],
};
const BASIS: Record<string, string> = { exclusive_space: "their own space", shared_space: "a shared space", whole_premises: "the whole home", reported_by: "reported it", location_unknown: "location to confirm" };

export default async function CasePage({ params }: { params: Promise<{ workspaceId: string; caseId: string }> }) {
  const { workspaceId, caseId } = await params;
  requireUuid(workspaceId);
  requireUuid(caseId);
  const { supabase, user } = await requirePageSession();
  const [{ role }, d] = await loadOrNotFound(() => Promise.all([getWorkspace(supabase, workspaceId, user.id), getCase(supabase, workspaceId, caseId)]));
  const c = d.case;
  const contractors = await matchContractors(supabase, workspaceId, c.propertyId, c.category, c.urgency);
  const editable = canEdit(role);
  const canApprove = role === "owner" || role === "admin" || role === "editor";
  const open = !["completed", "closed", "cancelled"].includes(c.repairStatus);
  const api = `/api/v1/workspaces/${workspaceId}`;
  const today = localDate("UTC");

  return (
    <main id="main" className="page">
      <PageHeader
        breadcrumbs={
          <>
            <Link href={`/w/${workspaceId}/maintenance`}>Maintenance</Link>
            <span aria-hidden="true">›</span>
            <span>{c.title}</span>
          </>
        }
        title={c.title}
        badges={
          <>
            <Badge tone="info">{c.propertyLabel}</Badge>
            <Badge tone={c.urgency === "emergency" ? "danger" : c.urgency === "urgent" ? "warning" : "neutral"}>{c.urgency}</Badge>
            <Badge tone="accent">{c.repairStatus.replaceAll("_", " ")}</Badge>
          </>
        }
        subtitle="The repair, its cost and who pays are tracked separately. Occupancy never decides who pays."
      />
      {c.urgency === "emergency" && open && <Notice tone="danger" title="Emergency">Make sure the occupants know what to do and that help is arranged. Nothing is sent automatically.</Notice>}

      <div className="split">
        <div className="stack">
          <Card title="What was reported">
            <ul className="action-list">
              {d.reports.map((r) => (
                <li key={r.id}>
                  <span>{r.summary}</span>
                  <span className="muted">
                    {r.receivedAt.slice(0, 16).replace("T", " ")} · {r.requestId ? "from a tenant's message" : "entered by an owner"}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Who is affected">
            {d.affected.length === 0 ? (
              <p className="muted">No active tenancy at this property.</p>
            ) : (
              <ul className="action-list">
                {d.affected.map((a) => (
                  <li key={a.tenancyId}>
                    <Link href={`/w/${workspaceId}/tenancies/${a.tenancyId}`}>{a.label}</Link>
                    <span className="muted">{BASIS[a.basis] ?? a.basis}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Contractors for this kind of work">
            {contractors.length === 0 ? (
              <p className="muted">No maintenance contact covers {c.category.replace("_", " ")} work at this property.</p>
            ) : (
              <ul className="action-list">
                {contractors.map((m) => (
                  <li key={m.contactId}>
                    <strong>{m.name}</strong>
                    <span className="muted">{m.methods.map((x) => `${x.method} (${x.availability.replace("_", " ")})`).join(", ")}</span>
                    {editable && open && m.methods.some((x) => x.method === "sms" || x.method === "email") && (
                      <details>
                        <summary>Ask {m.name} to take it</summary>
                        <SimpleForm
                          url={`${api}/cases/${caseId}/contractor-contact`}
                          extra={{ contactId: m.contactId, method: m.methods.find((x) => x.method === "sms") ? "sms" : "email" }}
                          submitLabel="Prepare the message for approval"
                          fields={[{ name: "message", label: "Message", type: "textarea", required: true, defaultValue: `Repair job at ${c.propertyLabel}: ${c.title}. Can you take it? Please reply with a quote and when you could come.` }]}
                          note={<p className="muted">This prepares the exact message. An owner, admin or editor approves it before anything is sent.</p>}
                        />
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {d.actions.length > 0 && (
            <Card title="Messages to contractors">
              <ul className="action-list">
                {d.actions.map((a) => (
                  <li key={a.id}>
                    <span>
                      <Badge tone={a.status === "confirmed" ? "success" : a.status === "awaiting_approval" ? "warning" : "neutral"}>{a.status.replaceAll("_", " ")}</Badge> {a.summary}
                    </span>
                    <ActionDecision workspaceId={workspaceId} action={a} canApprove={canApprove} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="stack">
          <Card title="Repair status">
            <p>{c.repairStatus.replaceAll("_", " ")}{c.completedOn ? ` · completed ${c.completedOn}` : ""}</p>
            {editable && (
              <div className="row">
                {(NEXT[c.repairStatus] ?? []).map((n) => (
                  <CommandButton
                    key={n.to}
                    url={`${api}/cases/${caseId}`}
                    method="PATCH"
                    body={{ expectedVersion: c.version, repairStatus: n.to, ...(n.to === "completed" ? { completedOn: today } : {}) }}
                    label={n.label}
                  />
                ))}
              </div>
            )}
          </Card>
          <Card title="Quotes and cost">
            {d.quotes.length === 0 && <p className="muted">No quotes recorded.</p>}
            <ul className="action-list">
              {d.quotes.map((q) => (
                <li key={q.id}>
                  <span>
                    <strong>{q.contractorName}</strong> · {fmt(q.amountMinor, q.currency)} · {q.scope} <Badge>{q.status}</Badge>
                  </span>
                  {q.status === "proposed" &&
                    (canApprove ? (
                      <span className="row">
                        <CommandButton url={`${api}/quotes/${q.id}/decision`} body={{ expectedVersion: q.version, decision: "approve" }} label="Approve spending" tone="primary" confirm={`Approve ${fmt(q.amountMinor, q.currency)}? It is recorded as an estimated expense until you record payment. Nobody is contacted.`} />
                        <CommandButton url={`${api}/quotes/${q.id}/decision`} body={{ expectedVersion: q.version, decision: "decline" }} label="Decline" tone="ghost" />
                      </span>
                    ) : (
                      <span className="muted">Viewers cannot approve spending.</span>
                    ))}
                </li>
              ))}
            </ul>
            {d.expenses.map((e) => (
              <p key={e.id} className="muted">
                Expense: {fmt(e.amountMinor, e.currency)} to {e.payee} · {e.status}
              </p>
            ))}
            {editable && open && contractors.length > 0 && (
              <details>
                <summary>Record a quote</summary>
                <SimpleForm
                  url={`${api}/cases/${caseId}/quotes`}
                  submitLabel="Record quote"
                  fields={[
                    { name: "contractorPartyId", label: "Contractor", type: "select", options: contractors.map((m) => ({ value: m.partyId, label: m.name })) },
                    { name: "amountMinor", label: `Amount (${d.currency})`, type: "money", required: true },
                    { name: "scope", label: "Work quoted", required: true },
                    { name: "receivedOn", label: "Received on", type: "date", required: true, defaultValue: today },
                    { name: "validUntil", label: "Valid until", type: "date" },
                  ]}
                />
              </details>
            )}
          </Card>
          <Card title="Who pays">
            <p>
              {c.responsibilityStatus === "not_assessed" ? "Not assessed" : c.responsibilityStatus}
              {c.responsibilityParty ? `: ${c.responsibilityParty}` : ""}
              {c.responsibilityNote ? ` · ${c.responsibilityNote}` : ""}
            </p>
            <p className="faint">Recorded from what the people involved said; never decided automatically.</p>
            {editable && (
              <SimpleForm
                url={`${api}/cases/${caseId}/responsibility`}
                extra={{ expectedVersion: c.version }}
                submitLabel="Save"
                fields={[
                  { name: "status", label: "Status", type: "select", options: [{ value: "not_assessed", label: "Not assessed" }, { value: "agreed", label: "Agreed" }, { value: "disputed", label: "Disputed" }], defaultValue: c.responsibilityStatus },
                  { name: "party", label: "Party", type: "select", options: [{ value: "landlord", label: "Landlord" }, { value: "tenant", label: "Tenant" }, { value: "shared", label: "Shared" }, { value: "third_party", label: "Third party" }, { value: "unknown", label: "Unknown" }] },
                  { name: "note", label: "Note" },
                ]}
              />
            )}
          </Card>
        </div>
      </div>
    </main>
  );
}
