import Link from "next/link";
import type { ReactNode } from "react";

import { loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getChangeCursor } from "@/modules/governance";
import { getProperty, listProperties } from "@/modules/records";
import { label, MANAGEMENT_MODE_LABELS, USAGE_MODE_LABELS } from "@/ui/labels";
import { LiveRefresh } from "@/ui/live-refresh";
import { NavTabs } from "@/ui/nav-tabs";
import { Badge, PageHeader } from "@/ui/primitives";
import { PropertySwitcher } from "@/ui/property-switcher";

export default async function PropertyLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ workspaceId: string; propertyId: string }>;
}) {
  const { workspaceId, propertyId } = await params;
  requireUuid(workspaceId);
  requireUuid(propertyId);
  const { supabase } = await requirePageSession();
  const property = await loadOrNotFound(() => getProperty(supabase, workspaceId, propertyId));
  const [siblings, cursor] = await Promise.all([
    listProperties(supabase, workspaceId),
    getChangeCursor(supabase, { workspaceId, propertyId }),
  ]);
  const base = `/w/${workspaceId}/properties/${propertyId}`;

  return (
    <main id="main" className="page">
      <PageHeader
        breadcrumbs={
          <>
            <Link href={`/w/${workspaceId}/properties`}>Properties</Link>
            <span aria-hidden="true">›</span>
            <span>{property.label}</span>
          </>
        }
        title={property.label}
        badges={
          <>
            <Badge tone="info" title="Jurisdiction">
              {property.jurisdictionCode}
            </Badge>
            {property.usageMode === "learning_only" && (
              <Badge tone="warning" title="No rules, legal guidance or external actions apply">
                {label(USAGE_MODE_LABELS, property.usageMode)}
              </Badge>
            )}
            {property.status !== "active" && <Badge tone="danger">Archived</Badge>}
          </>
        }
        subtitle={`${property.managementMode === "not_recorded" ? "Management not recorded" : label(MANAGEMENT_MODE_LABELS, property.managementMode)} · ${property.currency} · ${property.timezone}`}
        actions={
          <div className="stack">
            <PropertySwitcher
              workspaceId={workspaceId}
              currentId={propertyId}
              properties={siblings.filter((p) => p.status === "active" || p.id === propertyId)}
            />
            <LiveRefresh cursorUrl={`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/changes`} initialCursor={cursor} />
          </div>
        }
      />
      <NavTabs
        label="Property sections"
        items={[
          { href: base, label: "Overview", exact: true },
          { href: `${base}/spaces`, label: "Spaces and rooms" },
          { href: `${base}/assets`, label: "Assets" },
          { href: `${base}/people`, label: "People" },
          { href: `${base}/occupancy`, label: "Occupancy", unavailable: "M2" },
          { href: `${base}/documents`, label: "Documents" },
          { href: `${base}/requests`, label: "Tenant requests" },
          { href: `${base}/notices`, label: "Notices" },
          { href: `${base}/screening`, label: "Applicants" },
          { href: `${base}/review`, label: "Facts and review" },
          { href: `${base}/maintenance`, label: "Maintenance", unavailable: "M5" },
          { href: `${base}/finances`, label: "Finances", unavailable: "M5" },
          { href: `${base}/activity`, label: "Activity" },
        ]}
      />
      {children}
    </main>
  );
}
