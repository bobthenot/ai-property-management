import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { localReviewEnabled } from "@/lib/local-review";
import { Badge, Notice, PageHeader } from "@/ui/primitives";
import { VendorSetup } from "@/ui/vendors/vendor-setup";

export const metadata: Metadata = { title: "Maintenance vendors (local review)" };

/**
 * Local review of the owner's vendor setup on fictional data. Saves stay in
 * the page. Not available outside local and CI.
 */
export default function VendorsReviewPage() {
  if (!localReviewEnabled()) notFound();
  return (
    <main id="main" className="page">
      <PageHeader
        title="Maintenance vendors"
        badges={
          <>
            <Badge tone="warning">Local review only</Badge>
            <Badge tone="accent">Synthetic data</Badge>
          </>
        }
        subtitle="The plumbers, electricians and handypeople you use. When a tenant reports a repair, the assistant sends the job to the right one."
      />
      <Notice tone="warning" title="Fixture-backed: nothing here is saved" />
      <VendorSetup
        saveUrl={null}
        initial={[
          {
            contactId: "00000000-0000-4000-8000-000000000001",
            partyId: "00000000-0000-4000-8000-000000000101",
            name: "Example Plumbing Co",
            kind: "organization",
            status: "active",
            version: 1,
            allProperties: true,
            notes: null,
            methods: [
              { method: "sms", address: "+15555550100", rank: 1, availability: "any_time", label: null },
              { method: "phone_call", address: "+15555550100", rank: 2, availability: "any_time", label: null },
            ],
            services: [{ category: "plumbing", urgencies: ["routine", "urgent", "emergency"], priority: 1, notes: null }],
            propertyIds: [],
          },
        ]}
        properties={[
          { id: "00000000-0000-4000-8000-000000000201", label: "12 Example St (fictional)" },
          { id: "00000000-0000-4000-8000-000000000202", label: "Unit 4, 8 Sample Ave (fictional)" },
        ]}
        countryCode="US"
        editable
      />
    </main>
  );
}
