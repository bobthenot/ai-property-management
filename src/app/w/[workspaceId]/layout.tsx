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
        context={{ href: `/w/${workspace.id}/properties`, label: workspace.name }}
        nav={[
          { href: `/w/${workspace.id}/properties`, label: "Portfolio" },
          { href: `/w/${workspace.id}/settings`, label: "Members" },
        ]}
      />
      {children}
    </>
  );
}
