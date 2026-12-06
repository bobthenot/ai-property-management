import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { getProperty, getWorkspace, listDocuments, MAX_DOCUMENT_BYTES } from "@/modules/records";
import { Badge, Card, EmptyState, Notice } from "@/ui/primitives";

import { LeaseUpload } from "./lease-upload";
import { RetryExtraction } from "./retry-extraction";

export const metadata: Metadata = { title: "Documents" };

const STATE: Record<string, { label: string; tone: "neutral" | "info" | "success" | "warning" | "danger" }> = {
  pending_upload: { label: "Upload not finished", tone: "warning" },
  verifying: { label: "Checking file", tone: "info" },
  ready: { label: "Ready", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
};
const RUN: Record<string, string> = {
  queued: "Waiting to be read",
  running: "Being read now",
  succeeded: "Read: values ready for your review",
  failed: "Reading failed",
};

export default async function DocumentsPage({ params }: { params: Promise<{ workspaceId: string; propertyId: string }> }) {
  const { workspaceId, propertyId } = await params;
  const { supabase, user } = await requirePageSession();
  const [{ role, workspace }, property, documents] = await loadOrNotFound(() =>
    Promise.all([getWorkspace(supabase, workspaceId, user.id), getProperty(supabase, workspaceId, propertyId), listDocuments(supabase, workspaceId, propertyId)]),
  );
  const editable = canEdit(role) && property.status === "active";
  const base = `/w/${workspaceId}/properties/${propertyId}`;

  return (
    <div className="stack">
      <Notice tone="warning" title={`Synthetic documents only (this workspace is marked ${workspace.dataClassification})`}>
        <p>Upload only made-up or de-identified leases. Real document intake is disabled until privacy, retention and malware-scanning requirements are met. Uploaded files are checked for size, type and SHA-256 only; that is not a malware scan.</p>
      </Notice>
      {editable && (
        <Card title="Upload a lease">
          <LeaseUpload workspaceId={workspaceId} propertyId={propertyId} maxBytes={MAX_DOCUMENT_BYTES} />
        </Card>
      )}
      <Card title="Documents">
        {documents.length === 0 ? (
          <EmptyState title="No documents yet">
            <p>Upload a lease and its key terms (rent, due date, late fee, grace period, deposit, dates and parties) are read for you to check.</p>
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Status</th>
                  <th scope="col">Extraction</th>
                  <th scope="col">Uploaded</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((d) => (
                  <tr key={d.id}>
                    <td>
                      {d.originalName}
                      <div className="faint">
                        {d.documentKind === "lease" ? "Lease" : "Document"} · {(d.byteSize / 1024).toFixed(0)} KB
                      </div>
                    </td>
                    <td>
                      <Badge tone={STATE[d.ingestionState]?.tone ?? "neutral"}>{STATE[d.ingestionState]?.label ?? d.ingestionState}</Badge>
                      {d.rejectionCode && <div className="faint">{d.rejectionCode.replaceAll("_", " ")}</div>}
                    </td>
                    <td>
                      {d.run ? (
                        <>
                          {d.run.status === "succeeded" ? <Link href={`${base}/review`}>{RUN.succeeded}</Link> : RUN[d.run.status]}
                          {d.run.errorCode && <div className="faint">{d.run.errorCode.replaceAll("_", " ")}</div>}
                          {d.run.warnings.map((w) => (
                            <div className="faint" key={w}>
                              {w}
                            </div>
                          ))}
                          {editable && d.run.status === "failed" && d.ingestionState !== "rejected" && (
                            <RetryExtraction workspaceId={workspaceId} propertyId={propertyId} documentId={d.id} />
                          )}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{new Date(d.createdAt).toLocaleDateString("en", { dateStyle: "medium" })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="faint">
          Files are private to this workspace and checked (size, type and fingerprint) before anything reads them. Reading runs on the extraction worker
          (<code>npm run lease:worker</code>); nothing becomes a fact until you confirm it.
        </p>
      </Card>
    </div>
  );
}
