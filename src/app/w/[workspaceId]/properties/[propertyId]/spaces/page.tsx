import type { Metadata } from "next";

import { canEdit, loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { getProperty, getWorkspace, listAssets, listSpaces } from "@/modules/records";

import { SpacesManager } from "./spaces-manager";

export const metadata: Metadata = { title: "Spaces and rooms" };

export default async function SpacesPage({ params }: { params: Promise<{ workspaceId: string; propertyId: string }> }) {
  const { workspaceId, propertyId } = await params;
  const { supabase, user } = await requirePageSession();
  const [{ role }, property, spaces, assets] = await loadOrNotFound(() =>
    Promise.all([
    getWorkspace(supabase, workspaceId, user.id),
    getProperty(supabase, workspaceId, propertyId),
    listSpaces(supabase, workspaceId, propertyId),
    listAssets(supabase, workspaceId, propertyId),
    ]),
  );
  return (
    <SpacesManager
      workspaceId={workspaceId}
      propertyId={propertyId}
      spaces={spaces}
      assets={assets.map((a) => ({ id: a.id, label: a.label, spaceId: a.spaceId }))}
      canEdit={canEdit(role) && property.status === "active"}
    />
  );
}
