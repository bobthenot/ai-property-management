import type { Metadata } from "next";

import { canEdit, loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { listBroadcasts, templateFor, textSha256 } from "@/modules/notices";
import { getProperty, getWorkspace, listSpaces } from "@/modules/records";
import { listTenantRequests } from "@/modules/tenant-requests";
import { CommandButton } from "@/ui/command-button";
import { ComposeNotice } from "@/ui/notices/compose-notice";
import { Badge, Card, EmptyState, Notice } from "@/ui/primitives";

export const metadata: Metadata = { title: "Notices to tenants" };

const OUTCOME: Record<string, string> = {
  pending: "Will get it",
  skipped_opted_out: "Opted out of texts",
  queued: "Queued",
  sent: "Sent",
  failed: "Not sent",
  cancelled: "Cancelled",
};

export default async function NoticesPage({ params }: { params: Promise<{ workspaceId: string; propertyId: string }> }) {
  const { workspaceId, propertyId } = await params;
  const { supabase, user } = await requirePageSession();
  const [{ role }, property, spaces, broadcasts, requests] = await loadOrNotFound(() =>
    Promise.all([
      getWorkspace(supabase, workspaceId, user.id),
      getProperty(supabase, workspaceId, propertyId),
      listSpaces(supabase, workspaceId, propertyId),
      listBroadcasts(supabase, propertyId),
      listTenantRequests(supabase, propertyId),
    ]),
  );
  const editable = canEdit(role) && property.status === "active";
  const api = `/api/v1/workspaces/${workspaceId}`;
  const tenancyLabel = new Map(requests.tenancies.map((t) => [t.id, t.label]));
  const when = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: property.timezone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

  return (
    <div className="stack">
      {editable && (
        <Card title="Text a notice to tenants">
          <p className="muted">
            Pick a kind of notice and who it goes to. You&apos;ll see the exact text and the list of tenants before anything is sent. Routine notices wait
            until 8 am if it&apos;s night where the property is. A text is never the legal service of a notice to end a tenancy.
          </p>
          <ComposeNotice url={`${api}/properties/${propertyId}/notices`} spaces={spaces.map((s) => ({ id: s.id, label: s.label }))} tenancies={requests.tenancies} />
        </Card>
      )}
      <Card title="Notices">
        {broadcasts.length === 0 ? (
          <EmptyState title="No notices yet" />
        ) : (
          <div className="stack">
            {broadcasts.map((b) => {
              const gets = b.recipients.filter((r) => r.outcome !== "skipped_opted_out");
              const optedOut = b.recipients.filter((r) => r.outcome === "skipped_opted_out");
              const sha = Object.fromEntries(Object.entries(b.texts).map(([l, t]) => [l, textSha256(t!)]));
              return (
                <div key={b.id} className="stack">
                  <div className="row">
                    <strong>{templateFor(b.kind)?.label ?? b.kind}</strong>
                    <Badge tone={b.status === "draft" ? "warning" : "neutral"}>{b.status === "draft" ? "Draft: not sent" : b.status}</Badge>
                    {b.urgent && <Badge tone="danger">Urgent</Badge>}
                    <span className="faint">{b.status === "draft" ? `would go ${new Date(b.sendAfter) > new Date() ? `at ${when(b.sendAfter)}` : "now"}` : `approved ${b.approvedAt ? when(b.approvedAt) : ""}`}</span>
                  </div>
                  {Object.entries(b.texts).map(([l, t]) => (
                    <blockquote key={l}>
                      <span className="faint">{l === "en" ? "English" : "Spanish"}:</span> {t}
                    </blockquote>
                  ))}
                  <p className="faint">
                    {gets.length} tenant{gets.length === 1 ? "" : "s"}: {gets.map((r) => `${(r.tenancyId && tenancyLabel.get(r.tenancyId)) || r.contactAddress} (${OUTCOME[r.outcome] ?? r.outcome})`).join(", ") || "nobody"}
                  </p>
                  {optedOut.length > 0 && (
                    <Notice tone="warning">
                      {optedOut.length} tenant{optedOut.length === 1 ? " won't" : "s won't"} get this by text: they opted out. Tell them another way.
                    </Notice>
                  )}
                  {editable && b.status === "draft" && (
                    <span className="row">
                      {gets.length > 0 && (
                        <CommandButton
                          url={`${api}/notices/${b.id}/approve`}
                          body={{ textSha256: sha }}
                          label={`Approve and send to ${gets.length}`}
                          tone="primary"
                          confirm="Send exactly the text above to these tenants?"
                        />
                      )}
                      <CommandButton url={`${api}/notices/${b.id}/cancel`} body={{}} label="Discard draft" tone="ghost" />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <p className="faint">Texts go out only while live sending is switched on for this property.</p>
      </Card>
    </div>
  );
}
