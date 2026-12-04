import type { ReactNode } from "react";

import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getWorkspace } from "@/modules/records";
import { Topbar } from "@/ui/topbar";


export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ workspaceId: string }>;
}) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { workspace } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  return (
    <>
      <Topbar
        userEmail={user.email}
        context={{ href: `/w/${workspace.id}`, label: workspace.name }}
        nav={[
          { href: `/w/${workspace.id}`, label: "Overview", exact: true },
          { href: `/w/${workspace.id}/tenancies`, label: "Tenancies" },
          { href: `/w/${workspace.id}/inbox`, label: "Inbox" },
          { href: `/w/${workspace.id}/maintenance`, label: "Maintenance" },
          { href: `/w/${workspace.id}/finances`, label: "Finances" },
          { href: `/w/${workspace.id}/documents`, label: "Documents" },
          { href: `/w/${workspace.id}/properties`, label: "Properties" },
          { href: `/w/${workspace.id}/settings`, label: "Settings" },
        ]}
      />
      {children}
    </>
  );
}
