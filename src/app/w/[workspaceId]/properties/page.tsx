import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getWorkspace, listProperties } from "@/modules/records";
import { label, MANAGEMENT_MODE_LABELS, USAGE_MODE_LABELS } from "@/ui/labels";
import { Badge, EmptyState, PageHeader } from "@/ui/primitives";

import { CreatePropertyForm } from "./create-property-form";

export const metadata: Metadata = { title: "Properties" };

export default async function PortfolioPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  requireUuid(workspaceId);
  const { supabase, user } = await requirePageSession();
  const { workspace, role } = await loadOrNotFound(() => getWorkspace(supabase, workspaceId, user.id));
  const properties = await loadOrNotFound(() => listProperties(supabase, workspaceId));
  const active = properties.filter((p) => p.status === "active");
  const archived = properties.filter((p) => p.status !== "active");

  return (
    <main id="main" className="page">
      <PageHeader
        title="Properties"
        subtitle={`${active.length} ${active.length === 1 ? "property" : "properties"} in ${workspace.name}`}
        actions={canEdit(role) ? <CreatePropertyForm workspaceId={workspaceId} /> : undefined}
      />
      {active.length === 0 ? (
        <EmptyState title="No properties recorded yet">
          {canEdit(role) ? "Add the first property to start its digital record." : "An editor can add the first property."}
        </EmptyState>
      ) : (
        <div className="grid grid-2">
          {active.map((p) => (
            <Link key={p.id} href={`/w/${workspaceId}/properties/${p.id}`} className="card property-card">
              <div className="row">
                <h2>{p.label}</h2>
                <Badge tone="info" title="Jurisdiction">
                  {p.jurisdictionCode}
                </Badge>
                {p.usageMode === "learning_only" && <Badge tone="warning">{label(USAGE_MODE_LABELS, p.usageMode)}</Badge>}
              </div>
              <p className="muted">
                {[p.addressLine1, p.locality].filter(Boolean).join(", ") || "Address not recorded"}
              </p>
              <div className="row faint">
                <span>{p.spaceCount} spaces</span>
                <span aria-hidden="true">·</span>
                <span>{p.assetCount} assets</span>
                <span aria-hidden="true">·</span>
                <span>{label(MANAGEMENT_MODE_LABELS, p.managementMode)}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {p.currency} · {p.timezone}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
      {archived.length > 0 && (
        <details>
          <summary className="muted">Archived properties ({archived.length})</summary>
          <ul>
            {archived.map((p) => (
              <li key={p.id}>
                <Link href={`/w/${workspaceId}/properties/${p.id}`}>{p.label}</Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </main>
  );
}
