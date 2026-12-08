import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getWorkspace, listProperties } from "@/modules/records";
import { listVendors } from "@/modules/vendors";
import { PageHeader } from "@/ui/primitives";
import { VendorSetup } from "@/ui/vendors/vendor-setup";

export const metadata: Metadata = { title: "Maintenance vendors" };

/** The country most of the owner's properties are in: local phone numbers are read for it. */
function mainCountry(properties: { countryCode: string | null; status: string }[]): string {
  const counts = new Map<string, number>();
  for (const p of properties) if (p.status === "active" && p.countryCode) counts.set(p.countryCode, (counts.get(p.countryCode) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "US";
}

export default async function VendorsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { role } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const [vendors, properties] = await Promise.all([listVendors(supabase, workspaceId), listProperties(supabase, workspaceId)]);

  return (
    <main id="main" className="page">
      <PageHeader
        title="Maintenance vendors"
        breadcrumbs={<Link href={`/w/${workspaceId}/maintenance`}>Maintenance</Link>}
        subtitle="The plumbers, electricians and handypeople you use. When a tenant reports a repair, the assistant sends the job to the right one."
      />
      <VendorSetup
        saveUrl={`/api/v1/workspaces/${workspaceId}/maintenance-contacts`}
        initial={vendors}
        properties={properties.filter((p) => p.status === "active").map((p) => ({ id: p.id, label: p.label }))}
        countryCode={mainCountry(properties)}
        editable={canEdit(role)}
      />
    </main>
  );
}
