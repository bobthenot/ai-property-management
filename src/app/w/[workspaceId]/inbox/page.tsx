import type { Metadata } from "next";
import Link from "next/link";

import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { listActions, listInbox } from "@/modules/cases";
import { decisionMessage, listConsentRequests, REQUEST_LABEL } from "@/modules/paperwork";
import { getWorkspace } from "@/modules/records";
import { CommandButton } from "@/ui/command-button";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/primitives";

import { ActionDecision } from "./action-decision";
import { ConsentDecision } from "./consent-decision";

export const metadata: Metadata = { title: "Inbox" };

const REQUEST_STATUS = { requested: "Needs your OK", form_sent: "Form sent", signed: "Signed, needs your OK", approved: "Approved", declined: "Declined" } as const;
const REQUEST_TONE = { requested: "warning", form_sent: "neutral", signed: "warning", approved: "success", declined: "neutral" } as const;
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export default async function InboxPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { role } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const [actions, entries, requests] = await Promise.all([
    listActions(supabase, workspaceId, { status: ["awaiting_approval", "approved", "unknown"] }),
    listInbox(supabase, workspaceId),
    listConsentRequests(supabase, workspaceId),
  ]);
  const canApprove = role === "owner" || role === "admin" || role === "editor";

  return (
    <main id="main" className="page">
      <PageHeader title="Inbox" subtitle="Decisions waiting for you, and what tenants and contacts sent. Live messaging is not enabled in this release." />
      <Card title={`Tenant requests (${requests.filter((r) => ["requested", "form_sent", "signed"].includes(r.status)).length} open)`}>
        {requests.length === 0 ? (
          <p className="muted">No tenant has asked for anything that needs your OK.</p>
        ) : (
          <ul className="action-list">
            {requests.map((r) => (
              <li key={r.id}>
                <span>
                  <Badge tone={REQUEST_TONE[r.status]}>{REQUEST_STATUS[r.status]}</Badge> <strong>{capitalise(REQUEST_LABEL[r.requestType].en)} request</strong> from {r.tenantContact}
                </span>
                <span className="muted">
                  {r.propertyLabel} · asked {r.createdAt.slice(0, 16).replace("T", " ")}: &ldquo;{r.summary}&rdquo;
                </span>
                {r.tenantSignature && (
                  <span className="muted">
                    {r.formTitle} signed by {r.tenantSignature.name} on {r.tenantSignature.signedAt.slice(0, 16).replace("T", " ")}
                    {r.questions
                      .filter((q) => r.tenantSignature!.answers[q.key])
                      .map((q) => ` · ${q.label}: ${r.tenantSignature!.answers[q.key]}`)
                      .join("")}{" "}
                    · <a href={`/api/v1/workspaces/${workspaceId}/consent-requests/${r.id}/pdf`}>signed copy (PDF)</a>
                  </span>
                )}
                {r.status === "requested" && (
                  <span className="faint">
                    {actions.some((a) => a.kind === "tenant_form" && a.subjectId === r.id)
                      ? "The form link is waiting for your approval below. Or decide now without a form."
                      : "No form sent. Approve or decline now, or publish a form for it on the property page and the assistant will prepare the link."}
                  </span>
                )}
                {r.status === "form_sent" && <span className="faint">Form sent; waiting for the tenant to sign.</span>}
                {canApprove && ["requested", "form_sent", "signed"].includes(r.status) && (
                  <ConsentDecision workspaceId={workspaceId} item={r} messages={{ approve: decisionMessage(r, "approve"), decline: decisionMessage(r, "decline") }} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={`Waiting for your decision (${actions.length})`}>
        {actions.length === 0 ? (
          <p className="muted">Nothing is waiting for approval.</p>
        ) : (
          <ul className="action-list">
            {actions.map((a) => (
              <li key={a.id}>
                <span>
                  <Badge tone={a.status === "unknown" ? "danger" : "warning"}>{a.status === "unknown" ? "Outcome unknown" : a.status.replaceAll("_", " ")}</Badge> <strong>{a.summary}</strong>
                </span>
                <span className="muted">
                  {a.kind === "tenant_form" ? "Form link prepared by the assistant" : a.proposedByKind === "agent" ? "Proposed by the maintenance assistant" : "Prepared by a member"} · expires {a.expiresAt.slice(0, 16).replace("T", " ")}
                  {a.subjectKind === "maintenance_case" && (
                    <>
                      {" "}
                      · <Link href={`/w/${workspaceId}/maintenance/${a.subjectId}`}>repair</Link>
                    </>
                  )}
                </span>
                <ActionDecision workspaceId={workspaceId} action={a} canApprove={canApprove} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Messages and alerts">
        {entries.length === 0 ? (
          <EmptyState title="Nothing received">
            <p>Texts from tenants and alerts from the channel assistants appear here once a channel is connected.</p>
          </EmptyState>
        ) : (
          <ul className="action-list">
            {entries.map((e) => (
              <li key={`${e.kind}-${e.id}`}>
                <span>
                  {e.attention && <Badge tone={e.kind === "safety_incident" ? "danger" : "accent"}>{e.kind === "safety_incident" ? "Safety" : "New"}</Badge>} <strong>{e.title}</strong>
                </span>
                <span className="muted">
                  {e.propertyLabel} · {e.at.slice(0, 16).replace("T", " ")} · {e.detail}
                </span>
                {e.kind === "review_flag" && canApprove && e.version !== undefined && (
                  <CommandButton url={`/api/v1/workspaces/${workspaceId}/review-flags/${e.id}/resolve`} body={{ expectedVersion: e.version }} label="Mark done" tone="ghost" />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </main>
  );
}
