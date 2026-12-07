import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { MAX_DOCUMENT_BYTES, getIntake, getLeaseReview, getProperty, getWorkspace, leaseActivationCheck, type ActivationBlocker } from "@/modules/records";
import { CommandButton } from "@/ui/command-button";
import { Badge, Card, Notice, PageHeader } from "@/ui/primitives";

import { LeaseUpload } from "../../../properties/[propertyId]/documents/lease-upload";
import { LeaseTermsReview } from "../../../properties/[propertyId]/review/lease-terms-review";
import { EnterTerm } from "./enter-term";

export const metadata: Metadata = { title: "Review the agreement" };

const FIELD_LABELS: Record<string, string> = {
  tenant_names: "tenants", premises_address: "premises", term_type: "lease type", lease_start: "start date", lease_end: "end date",
  rent_amount: "rent", rent_frequency: "rent period", rent_due_day: "rent due day", security_deposit: "bond",
};

function describe(b: ActivationBlocker): string {
  const f = b.field ? FIELD_LABELS[b.field] ?? b.field.replaceAll("_", " ") : "";
  switch (b.code) {
    case "term_not_confirmed": return `Confirm the ${f}.`;
    case "document_not_verified": return "The document is still being checked and read.";
    case "currency_mismatch": return `The ${f} is not in the property's currency (${b.state}).`;
    case "end_before_start": return "The end date is before the start date.";
    case "periodic_with_end_date": return "A periodic agreement has no end date. Change the lease type or remove the end date.";
    case "due_day_needs_day_of_month": return "Monthly rent needs a day of the month (1-31).";
    case "due_day_needs_weekday": return "Weekly or fortnightly rent needs a weekday.";
    case "amendment_must_start_later": return `An amendment must start after the current agreement (${b.state}).`;
    case "overlaps_active_tenancy": return "Another active whole-property tenancy covers these dates. End it first, or mark this one as a room or part of the property.";
    case "not_under_review": return "This agreement is no longer under review.";
    case "tenancy_closed": return "This tenancy is closed.";
    case "property_archived": return "The property is archived.";
    default: return b.code.replaceAll("_", " ");
  }
}

export default async function IntakePage({ params }: { params: Promise<{ workspaceId: string; intakeId: string }> }) {
  const { workspaceId, intakeId } = await params;
  requireUuid(workspaceId);
  requireUuid(intakeId);
  const { supabase, user } = await requirePageSession();
  const [{ role }, intake] = await loadOrNotFound(() => Promise.all([getWorkspace(supabase, workspaceId, user.id), getIntake(supabase, workspaceId, intakeId)]));
  const property = await loadOrNotFound(() => getProperty(supabase, workspaceId, intake.propertyId));
  const editable = canEdit(role) && intake.status !== "discarded" && intake.status !== "activated";
  const canActivate = role === "owner" || role === "admin" || role === "editor";
  const base = `/w/${workspaceId}`;
  const api = `/api/v1/workspaces/${workspaceId}`;

  const review = intake.leaseVersionId ? await getLeaseReview(supabase, workspaceId, intake.propertyId, property.currency, intake.leaseVersionId) : null;
  // Only a draft can be activated; an activated or discarded intake has nothing to check.
  const check = intake.leaseVersionId && intake.status === "awaiting_review" ? await leaseActivationCheck(supabase, intake.leaseVersionId) : null;
  const { data: tenancy } = intake.tenancyId
    ? await supabase.from("tenancies").select("id, version, status, scope").eq("id", intake.tenancyId).maybeSingle()
    : { data: null };
  const missing = (check?.blockers ?? []).filter((b) => b.code === "term_not_confirmed" && b.field).map((b) => b.field!);
  const premises = review?.terms.find((t) => t.key === "premises_address")?.fact?.value;
  const reading = review?.run && (review.run.status === "queued" || review.run.status === "running");

  return (
    <main id="main" className="page">
      <PageHeader
        breadcrumbs={
          <>
            <Link href={`${base}/tenancies`}>Tenancies</Link>
            <span aria-hidden="true">›</span>
            <span>Agreement review</span>
          </>
        }
        title={intake.amendsTenancyId ? "Review an amendment" : "Review the agreement"}
        badges={
          <>
            <Badge tone="info">{property.label}</Badge>
            {intake.createsProperty && <Badge tone="accent">Created for this agreement</Badge>}
            <Badge tone={intake.status === "activated" ? "success" : intake.status === "discarded" ? "neutral" : "warning"}>
              {{ awaiting_upload: "Waiting for the file", awaiting_review: "Draft · not in force", activated: "Activated", discarded: "Discarded" }[intake.status] ?? intake.status}
            </Badge>
          </>
        }
        subtitle={
          intake.status === "activated"
            ? "This agreement has been activated. The terms below are the ones in force."
            : "Nothing here takes effect until you activate the tenancy: no rent is expected, no tenant record is created and no agreement in force is changed."
        }
      />

      {intake.status === "activated" && tenancy && (
        <Notice tone="success" title="The tenancy is active">
          <Link href={`${base}/tenancies/${tenancy.id}`}>Open the tenancy</Link>
        </Notice>
      )}
      {intake.status === "discarded" && <Notice tone="info">This intake was discarded. Nothing from it is in effect.</Notice>}

      {intake.status === "awaiting_upload" && editable && (
        <Card title="1. Upload the agreement">
          <LeaseUpload workspaceId={workspaceId} propertyId={intake.propertyId} maxBytes={MAX_DOCUMENT_BYTES} intakeId={intake.id} afterUpload={`${base}/tenancies/intake/${intake.id}`} />
        </Card>
      )}

      {intake.status !== "awaiting_upload" && review && (
        <>
          <Card title="1. The document">
            <p>
              {intake.documentName ?? "Agreement"} ·{" "}
              {intake.documentState === "ready" ? <Badge tone="success">Checked</Badge> : <Badge tone="warning">Being checked</Badge>}
            </p>
            {reading && (
              <Notice tone="info" role="status" title="The agreement is being read">
                <p>Values appear below when the extraction worker has finished. Refresh in a moment.</p>
              </Notice>
            )}
            {review.run?.status === "failed" && <Notice tone="danger">Reading the agreement failed ({review.run.errorCode?.replaceAll("_", " ")}). You can still enter the terms yourself.</Notice>}
          </Card>

          <Card title="2. Check each term against the agreement">
            <p className="muted">Each value is shown beside the passage it came from. Confirm it, correct it, or say it is not in the agreement. Values the agreement does not state are never guessed.</p>
            <LeaseTermsReview workspaceId={workspaceId} propertyId={intake.propertyId} documentId={review.leaseVersion?.documentId ?? null} currency={property.currency} terms={review.terms} canEdit={editable} />
          </Card>

          {editable && (
            <Card title="Enter a term the agreement does not state">
              <EnterTerm workspaceId={workspaceId} leaseVersionId={intake.leaseVersionId!} currency={property.currency} suggest={missing} />
            </Card>
          )}

          <Card title="3. Activate the tenancy">
            {check && check.blockers.length > 0 ? (
              <>
                <p>Before it can be activated:</p>
                <ul>
                  {check.blockers.map((b) => (
                    <li key={`${b.code}-${b.field ?? ""}`}>{describe(b)}</li>
                  ))}
                </ul>
              </>
            ) : intake.status === "awaiting_review" ? (
              <p>All essential terms are confirmed. Activating records the agreement as in force, adds the tenants, and starts the rent schedule from these terms.</p>
            ) : intake.status === "activated" ? (
              <p>Activated. These confirmed terms are now the agreement in force; changes need an amendment from the tenancy page.</p>
            ) : null}
            {editable && tenancy && intake.status === "awaiting_review" && (
              <div className="row">
                {canActivate ? (
                  <>
                    <CommandButton
                      url={`${api}/lease-versions/${intake.leaseVersionId}/activation`}
                      body={{ expectedTenancyVersion: tenancy.version, scope: "whole_property" }}
                      label={intake.amendsTenancyId ? "Accept the amendment" : "Activate: whole property"}
                      tone="primary"
                      confirm={intake.amendsTenancyId ? "The current agreement ends the day before this one starts." : "The tenancy becomes active from its start date."}
                    />
                    {!intake.amendsTenancyId && (
                      <CommandButton
                        url={`${api}/lease-versions/${intake.leaseVersionId}/activation`}
                        body={{ expectedTenancyVersion: tenancy.version, scope: "part" }}
                        label="Activate: a room or part (co-living)"
                        confirm="Several agreements can be active on this property at once."
                      />
                    )}
                  </>
                ) : (
                  <Notice tone="info">Viewers cannot activate tenancies.</Notice>
                )}
              </div>
            )}
          </Card>

          {intake.createsProperty && typeof premises === "string" && property.label === "New property" && editable && (
            <Card title="Name the new property">
              <p>Use the premises from the agreement: {premises}</p>
              <CommandButton url={`${api}/properties/${property.id}`} method="PATCH" body={{ expectedVersion: property.version, label: premises.slice(0, 120), addressLine1: premises.slice(0, 200) }} label="Use this address" />
            </Card>
          )}
        </>
      )}

      {editable && (
        <div className="row">
          <CommandButton
            url={`${api}/lease-intakes/${intake.id}/discard`}
            body={{ expectedVersion: intake.version }}
            label="Discard this agreement"
            tone="ghost"
            confirm={intake.createsProperty ? "The draft is dropped and the new property is archived." : "The draft is dropped. Nothing in force changes."}
          />
        </div>
      )}
    </main>
  );
}
