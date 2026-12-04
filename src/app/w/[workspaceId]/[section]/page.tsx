import Link from "next/link";
import { notFound } from "next/navigation";

import { localReviewEnabled } from "@/lib/local-review";
import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getWorkspace } from "@/modules/records";
import { Card, EmptyState, PageHeader } from "@/ui/primitives";

import { WORKSPACE_SECTIONS } from "../sections";

export default async function WorkspaceSection({ params }: { params: Promise<{ workspaceId: string; section: string }> }) {
  const { workspaceId, section } = await params;
  requireUuid(workspaceId);
  const info = WORKSPACE_SECTIONS.find((s) => s.slug === section);
  if (!info) notFound();
  const { supabase, user } = await requirePageSession();
  await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  return (
    <main id="main" className="page">
      <PageHeader title={info.title} />
      <Card>
        <EmptyState title="Not available yet">
          <p>This section needs {info.waitsFor}. Until then it shows nothing, rather than sample data.</p>
          <p className="faint">Built and tested as domain code, waiting for storage: {info.built}</p>
          {localReviewEnabled() && (
            <p>
              <Link href="/local-review/owner-journey">Walk through the synthetic owner journey (local review only)</Link>
            </p>
          )}
        </EmptyState>
      </Card>
    </main>
  );
}
