import type { Metadata } from "next";
import Link from "next/link";

import { localReviewEnabled } from "@/lib/local-review";
import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { ownerOverview } from "@/modules/cases";
import { getWorkspace, workspaceFormatting } from "@/modules/records";
import { actionHref } from "@/ui/operations/action-href";
import { RequiredActionsList } from "@/ui/operations/operations-panels";
import { Card, EmptyState, PageHeader, Stat } from "@/ui/primitives";

export const metadata: Metadata = { title: "Overview" };


/**
 * The owner's starting point, computed from stored records only: expected
 * rent from activated agreements, received rent from recorded payments.
 */
export default async function WorkspaceOverview({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const format = await workspaceFormatting(supabase, workspaceId);
  const fmt = format.money;
  const { workspace } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const o = await ownerOverview(supabase, workspaceId);
  const empty = o.activeTenancies === 0 && o.draftIntakes === 0;

  return (
    <main id="main" className="page">
      <PageHeader title="Overview" subtitle={workspace.name} />
      {empty ? (
        <Card>
          <EmptyState
            title="Start with a tenancy agreement"
            action={
              <Link className="btn btn-primary" href={`/w/${workspaceId}/tenancies/new`}>
                Add a tenancy from its agreement
              </Link>
            }
          >
            <p>Upload an existing agreement. Property OS reads it, shows each term beside the passage it came from, and sets up the tenancy once you confirm the terms.</p>
            {localReviewEnabled() && (
              <p className="faint">
                <Link href="/local-review/owner-journey">See the synthetic walk-through (local review only)</Link>
              </p>
            )}
          </EmptyState>
        </Card>
      ) : (
        <div className="stack">
          <div className="metric-grid">
            <Stat value={o.activeTenancies} label={o.activeTenancies === 1 ? "active tenancy" : "active tenancies"} />
            {o.money.map((m) => (
              <Stat key={`exp-${m.currency}`} value={fmt(m.expectedThisMonthMinor, m.currency)} label={`rent due this month (${m.currency})`} />
            ))}
            {o.money.map((m) => (
              <Stat key={`rec-${m.currency}`} value={fmt(m.receivedThisMonthMinor, m.currency)} label={`received this month (${m.currency})`} />
            ))}
            {o.money.map((m) => (
              <Stat key={`out-${m.currency}`} value={fmt(m.outstandingMinor, m.currency)} label={`outstanding (${m.currency})`} tone={m.outstandingMinor > 0 ? "danger" : undefined} />
            ))}
            <Stat value={o.openCases} label={o.openCases === 1 ? "open repair" : "open repairs"} />
            <Stat value={o.awaitingApproval} label="waiting for your approval" tone={o.awaitingApproval > 0 ? "attention" : undefined} />
          </div>
          <div className="split">
            <RequiredActionsList actions={o.actions} hrefFor={(a) => actionHref(workspaceId, a)} />
            <div className="stack">
              <Card title="Agreements ending soon">
                {o.expiring.length === 0 ? (
                  <p className="muted">No fixed term ends in the next 90 days.</p>
                ) : (
                  <ul className="action-list">
                    {o.expiring.map((e) => (
                      <li key={e.tenancyId}>
                        <Link href={`/w/${workspaceId}/tenancies/${e.tenancyId}`}>{e.label}</Link>
                        <span className="muted">
                          {e.propertyLabel} · ends {format.date(e.endsOn)} ({e.daysRemaining} days)
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card title="Next rent due">
                {o.upcomingRent.length === 0 ? (
                  <p className="muted">Nothing scheduled.</p>
                ) : (
                  <ul className="action-list">
                    {o.upcomingRent.slice(0, 6).map((r) => (
                      <li key={r.tenancyId}>
                        <Link href={`/w/${workspaceId}/finances/${r.tenancyId}`}>{r.label}</Link>
                        <span className="muted">
                          {fmt(r.amountMinor, r.currency)} due {format.date(r.dueOn)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
