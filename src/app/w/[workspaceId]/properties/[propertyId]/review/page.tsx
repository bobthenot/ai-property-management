import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { getLeaseReview, getProperty, getWorkspace } from "@/modules/records";
import { Card, EmptyState, Notice } from "@/ui/primitives";

import { LeaseRulesReview } from "./lease-rules-review";
import { LeaseTermsReview } from "./lease-terms-review";

export const metadata: Metadata = { title: "Facts and review" };

export default async function ReviewPage({ params }: { params: Promise<{ workspaceId: string; propertyId: string }> }) {
  const { workspaceId, propertyId } = await params;
  const { supabase, user } = await requirePageSession();
  const [{ role }, property] = await loadOrNotFound(() => Promise.all([getWorkspace(supabase, workspaceId, user.id), getProperty(supabase, workspaceId, propertyId)]));
  const review = await getLeaseReview(supabase, workspaceId, propertyId, property.currency);
  const editable = canEdit(role) && property.status === "active";
  const base = `/w/${workspaceId}/properties/${propertyId}`;

  if (!review.leaseVersion) {
    return (
      <Card title="Facts and review">
        <EmptyState title="No lease yet" action={<Link className="btn btn-primary" href={`${base}/documents`}>Upload a lease</Link>}>
          <p>Once a lease is uploaded and read, each extracted value appears here beside the passage it came from, for you to confirm or correct.</p>
        </EmptyState>
      </Card>
    );
  }
  const lv = review.leaseVersion;
  const waiting = review.run && (review.run.status === "queued" || review.run.status === "running");
  return (
    <div className="stack">
      <Card title={`Lease: ${lv.title}`}>
        <p className="faint">
          {lv.tenancyLabel} · version {lv.versionNo}
          {review.sections > 0 && ` · split into ${review.sections} sections for the tenant text assistant`}
        </p>
        {waiting && (
          <Notice tone="info" role="status" title="The lease is being read">
            <p>Values appear here when the extraction worker has finished. Refresh in a minute.</p>
          </Notice>
        )}
        {review.run?.status === "failed" && (
          <Notice tone="danger" title="Reading the lease failed">
            <p>{review.run.errorCode?.replaceAll("_", " ")}. You can try again from Documents.</p>
          </Notice>
        )}
        {review.run?.warnings.map((w) => (
          <Notice tone="warning" key={w}>
            <p>{w}</p>
          </Notice>
        ))}
        <p>
          Nothing below is used by the agents until you confirm it. Values the lease does not state are left blank, never guessed. Agents such as late
          payments only use confirmed values.
        </p>
      </Card>
      {review.terms.some((t) => t.proposal || t.fact || t.decided) && (
        <Card title="Key terms">
          <LeaseTermsReview workspaceId={workspaceId} propertyId={propertyId} documentId={lv.documentId} currency={review.currency} terms={review.terms} canEdit={editable} />
        </Card>
      )}
      {review.rules && (
        <Card title={`Lease rules (${review.rules.items.length})`}>
          <LeaseRulesReview workspaceId={workspaceId} propertyId={propertyId} documentId={lv.documentId} ruleSetId={review.rules.ruleSetId} rules={review.rules.items} canEdit={editable} />
        </Card>
      )}
    </div>
  );
}
