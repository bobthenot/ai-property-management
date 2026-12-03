import type { Metadata } from "next";
import Link from "next/link";

import { requirePageSession } from "@/lib/page-session";
import { listMyWorkspaces } from "@/modules/records";
import { label, MEMBER_ROLE_LABELS } from "@/ui/labels";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/primitives";
import { Topbar } from "@/ui/topbar";

export const metadata: Metadata = { title: "Workspaces" };

export default async function WorkspacesPage() {
  const { supabase, user } = await requirePageSession();
  const workspaces = await listMyWorkspaces(supabase, user.id);

  return (
    <>
      <Topbar userEmail={user.email} />
      <main id="main" className="page">
        <PageHeader title="Your workspaces" subtitle="A workspace is a shared, access-controlled set of properties." />
        {workspaces.length === 0 ? (
          <EmptyState title="You are not a member of any workspace yet">
            Access is granted by an administrator. If you expected access, ask a workspace owner to invite this account.
          </EmptyState>
        ) : (
          <div className="grid grid-2">
            {workspaces.map((w) => (
              <Link key={w.id} href={`/w/${w.id}/properties`} className="card property-card">
                <div className="row">
                  <h2>{w.name}</h2>
                </div>
                <div className="row">
                  <Badge tone="accent">{label(MEMBER_ROLE_LABELS, w.role)}</Badge>
                  <Badge tone="warning">{w.dataClassification === "synthetic" ? "Synthetic data" : "De-identified data"}</Badge>
                </div>
              </Link>
            ))}
          </div>
        )}
        <Card subtle title="About this environment">
          <p className="muted">
            Records here are shared with the other members of each workspace and every change is attributed to the person who
            made it. No messages, payments, notices or contractor dispatch can be sent from this environment.
          </p>
        </Card>
      </main>
    </>
  );
}
