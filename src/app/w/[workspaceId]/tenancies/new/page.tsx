import type { Metadata } from "next";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getWorkspace, listProperties } from "@/modules/records";
import { Card, Notice, PageHeader } from "@/ui/primitives";

import { StartIntake } from "./start-intake";

export const metadata: Metadata = { title: "Add a tenancy" };

export default async function NewTenancyPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { role } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const properties = (await listProperties(supabase, workspaceId)).filter((p) => p.status === "active");
  return (
    <main id="main" className="page">
      <PageHeader title="Add a tenancy from its agreement" subtitle="Upload the agreement, check what was read, then activate the tenancy." />
      <Card>
        {canEdit(role) ? (
          <StartIntake
            workspaceId={workspaceId}
            properties={properties.map((p) => ({ id: p.id, label: p.label, address: [p.addressLine1, p.locality].filter(Boolean).join(", ") }))}
          />
        ) : (
          <Notice tone="info">Only editors and owners can add tenancies.</Notice>
        )}
      </Card>
      <Notice tone="warning" title="Synthetic agreements only">
        Real leases and tenant details are not accepted in this release. Use a made-up agreement.
      </Notice>
    </main>
  );
}
