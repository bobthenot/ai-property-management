import type { Metadata } from "next";

import { canEdit, loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { getProperty, getWorkspace, listAssets, listSpaces } from "@/modules/records";

import { AssetsManager } from "./assets-manager";

export const metadata: Metadata = { title: "Assets" };

export default async function AssetsPage({ params }: { params: Promise<{ workspaceId: string; propertyId: string }> }) {
  const { workspaceId, propertyId } = await params;
  const { supabase, user } = await requirePageSession();
  const [{ role }, property, assets, spaces] = await loadOrNotFound(() =>
    Promise.all([
    getWorkspace(supabase, workspaceId, user.id),
    getProperty(supabase, workspaceId, propertyId),
    listAssets(supabase, workspaceId, propertyId),
    listSpaces(supabase, workspaceId, propertyId),
    ]),
  );
  return (
    <AssetsManager
      workspaceId={workspaceId}
      propertyId={propertyId}
      assets={assets}
      spaces={spaces}
      canEdit={canEdit(role) && property.status === "active"}
    />
  );
}
