import type { Metadata } from "next";

import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getWorkspace, listMembers } from "@/modules/records";
import { label, MEMBER_ROLE_LABELS } from "@/ui/labels";
import { Card, PageHeader } from "@/ui/primitives";

import { MembersManager } from "./members-manager";

export const metadata: Metadata = { title: "Members" };

export default async function SettingsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { workspace, role } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const members = await loadOrNotFound(() => listMembers(supabase, workspaceId));

  return (
    <main id="main" className="page">
      <PageHeader title="Members and access" subtitle={`Your role in ${workspace.name}: ${label(MEMBER_ROLE_LABELS, role)}`} />
      <Card title="Members">
        <MembersManager workspaceId={workspaceId} members={members} currentUserId={user.id} callerRole={role} />
      </Card>
      <Card subtle title="How access works">
        <ul className="muted">
          <li>Owners and admins can change roles and revoke access. Nobody can change their own role.</li>
          <li>Editors can create and update property records. Viewers can read them.</li>
          <li>
            New people are invited by an administrator using the admin tool (<span className="mono">npm run admin</span>), which
            creates their individual account and membership. Sign-up is not open.
          </li>
          <li>Workspace membership is separate from access to the hosting accounts (Supabase, Vercel, GitHub).</li>
        </ul>
      </Card>
    </main>
  );
}
