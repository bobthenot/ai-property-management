import type { Metadata } from "next";
import Link from "next/link";

import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { listActions, listInbox } from "@/modules/cases";
import { getWorkspace } from "@/modules/records";
import { CommandButton } from "@/ui/command-button";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/primitives";

import { ActionDecision } from "./action-decision";

export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { role } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const [actions, entries] = await Promise.all([listActions(supabase, workspaceId, { status: ["awaiting_approval", "approved", "unknown"] }), listInbox(supabase, workspaceId)]);
  const canApprove = role === "owner" || role === "admin" || role === "editor";

  return (
    <main id="main" className="page">
      <PageHeader title="Inbox" subtitle="Decisions waiting for you, and what tenants and contacts sent. Live messaging is not enabled in this release." />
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
                  {a.proposedByKind === "agent" ? "Proposed by the maintenance assistant" : "Prepared by a member"} · expires {a.expiresAt.slice(0, 16).replace("T", " ")}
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
