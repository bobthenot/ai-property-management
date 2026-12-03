import type { Metadata } from "next";

import { canEdit, loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { getProperty, getWorkspace, listParties, listPropertyParties } from "@/modules/records";

import { RelationshipsManager } from "./relationships-manager";

export const metadata: Metadata = { title: "People" };

export default async function PeoplePage({ params }: { params: Promise<{ workspaceId: string; propertyId: string }> }) {
  const { workspaceId, propertyId } = await params;
  const { supabase, user } = await requirePageSession();
  const [{ role }, property, relationships, parties] = await loadOrNotFound(() =>
    Promise.all([
    getWorkspace(supabase, workspaceId, user.id),
    getProperty(supabase, workspaceId, propertyId),
    listPropertyParties(supabase, workspaceId, propertyId),
    listParties(supabase, workspaceId),
    ]),
  );
  return (
    <RelationshipsManager
      workspaceId={workspaceId}
      propertyId={propertyId}
      relationships={relationships}
      parties={parties}
      canEdit={canEdit(role) && property.status === "active"}
    />
  );
}
