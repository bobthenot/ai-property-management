import type { Metadata } from "next";
import Link from "next/link";

import { localReviewEnabled } from "@/lib/local-review";
import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getWorkspace, listProperties } from "@/modules/records";
import { Card, EmptyState, PageHeader, Stat } from "@/ui/primitives";

export const metadata: Metadata = { title: "Overview" };

/**
 * The owner's starting point. Today it shows only what is stored (M1
 * properties). Required actions come from tenancies, rent, maintenance and
 * the inbox, which are not stored yet, so the list says so instead of
 * showing examples.
 */
export default async function WorkspaceOverview({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { workspace } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const properties = (await loadOrNotFound(() => listProperties(supabase, workspaceId))).filter((p) => p.status === "active");
  const review = localReviewEnabled();

  return (
    <main id="main" className="page">
      <PageHeader title="Overview" subtitle={workspace.name} />
      <div className="grid grid-2">
        <Card title="What needs you">
          <EmptyState title="Nothing to show yet">
            <p>Rent due and overdue, repairs waiting for you, tenancies ending and new messages will appear here once tenancies are stored. That storage arrives with the consolidated schema.</p>
            {review && (
              <p>
                <Link href="/local-review/owner-journey">See the synthetic owner journey (local review only)</Link>
              </p>
            )}
          </EmptyState>
        </Card>
        <Card title="Properties" actions={<Link href={`/w/${workspaceId}/properties`}>Open</Link>}>
          <Stat value={properties.length} label={properties.length === 1 ? "property recorded" : "properties recorded"} />
          <p className="muted">Each property keeps its rooms, shared spaces, assets and the people linked to it.</p>
        </Card>
      </div>
    </main>
  );
}
