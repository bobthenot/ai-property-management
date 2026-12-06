import type { Metadata } from "next";
import Link from "next/link";

import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getWorkspace } from "@/modules/records";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/primitives";

export const metadata: Metadata = { title: "Documents" };

export default async function DocumentsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const { data } = await supabase
    .from("documents")
    .select("id, property_id, original_name, document_kind, ingestion_state, created_at, properties(label)")
    .eq("workspace_id", workspaceId)
    .neq("ingestion_state", "pending_upload")
    .order("created_at", { ascending: false })
    .limit(200);
  const docs = data ?? [];
  return (
    <main id="main" className="page">
      <PageHeader title="Documents" subtitle="Agreements and other files, stored privately. Each value read from a document links back to its passage." />
      <Card>
        {docs.length === 0 ? (
          <EmptyState title="No documents yet">
            <p>
              Agreements uploaded from <Link href={`/w/${workspaceId}/tenancies/new`}>Add a tenancy</Link> appear here.
            </p>
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Document</th>
                  <th scope="col">Property</th>
                  <th scope="col">State</th>
                  <th scope="col">Uploaded</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link href={`/w/${workspaceId}/properties/${d.property_id}/documents`}>{d.original_name}</Link> <Badge>{d.document_kind}</Badge>
                    </td>
                    <td>{(d as unknown as { properties: { label: string } | null }).properties?.label}</td>
                    <td>{d.ingestion_state === "ready" ? <Badge tone="success">Checked</Badge> : d.ingestion_state === "rejected" ? <Badge tone="danger">Rejected</Badge> : <Badge tone="warning">Being checked</Badge>}</td>
                    <td>{d.created_at.slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="faint">Integrity is checked (size, type, SHA-256); files are not scanned for malware in this release, so only synthetic documents are accepted.</p>
    </main>
  );
}
