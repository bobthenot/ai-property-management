import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { localReviewEnabled } from "@/lib/local-review";
import { tenancy } from "@/modules/records";
import { Badge, Notice, PageHeader } from "@/ui/primitives";

import { OwnerJourney } from "./owner-journey-view";

export const metadata: Metadata = { title: "Owner journey (local review)" };

/**
 * Local review surface for the first acceptance scenario. Synthetic data,
 * real domain modules, nothing saved. Not available outside local and CI.
 */
export default function OwnerJourneyPage() {
  if (!localReviewEnabled()) notFound();
  return (
    <main id="main" className="page">
      <PageHeader
        title="Owner journey"
        badges={
          <>
            <Badge tone="warning">Local review only</Badge>
            <Badge tone="accent">Synthetic data</Badge>
          </>
        }
        subtitle="From a tenancy agreement to the owner's list of required actions, on fictional data."
      />
      <Notice tone="warning" title="Fixture-backed: this is not deployed functionality">
        Every step runs the real onboarding, tenancy, finance and maintenance code in your browser, but nothing is saved: the tenancy tables arrive with the consolidated schema. The lease
        &ldquo;extraction&rdquo; is a recorded answer for the synthetic agreement; no model is called (the gateway pipeline itself is tested in the agent runtime). Nothing is sent to anyone.
      </Notice>
      <OwnerJourney leaseText={tenancy.NSW_LEASE_TEXT} extracted={tenancy.nswLeaseExtraction()} />
    </main>
  );
}
