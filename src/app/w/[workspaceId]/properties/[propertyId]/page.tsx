import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { getDispatchMandate } from "@/modules/cases";
import { describeActivity, listActivity } from "@/modules/governance";
import { listFormTemplates } from "@/modules/paperwork";
import {
  getCurrentAuthority,
  getProperty,
  getWorkspace,
  listAssets,
  listPropertyParties,
  listSpaces,
} from "@/modules/records";
import { AUTHORITY_MODE_LABELS, label, MANAGEMENT_MODE_LABELS, USAGE_MODE_LABELS } from "@/ui/labels";
import { CommandButton } from "@/ui/command-button";
import { LocalTime } from "@/ui/local-time";
import { Badge, Card, Stat } from "@/ui/primitives";

import { PaperworkCard } from "./paperwork-card";
import { PropertyDetailsForm } from "./property-details-form";

export default async function PropertyOverview({
  params,
}: {
  params: Promise<{ workspaceId: string; propertyId: string }>;
}) {
  const { workspaceId, propertyId } = await params;
  const { supabase, user } = await requirePageSession();
  const [{ role }, property, authority, spaces, assets, relationships, activity, mandate, formTemplates] = await loadOrNotFound(() =>
    Promise.all([
    getWorkspace(supabase, workspaceId, user.id),
    getProperty(supabase, workspaceId, propertyId),
    getCurrentAuthority(supabase, workspaceId, propertyId),
    listSpaces(supabase, workspaceId, propertyId),
    listAssets(supabase, workspaceId, propertyId),
    listPropertyParties(supabase, workspaceId, propertyId),
    listActivity(supabase, { workspaceId, propertyId, limit: 6 }),
    getDispatchMandate(supabase, workspaceId, propertyId),
    listFormTemplates(supabase, workspaceId, propertyId),
    ]),
  );
  const base = `/w/${workspaceId}/properties/${propertyId}`;
  const privateSpaces = spaces.filter((s) => s.accessClass === "private").length;
  const sharedSpaces = spaces.filter((s) => s.accessClass === "shared").length;
  // Structural containers (a building or floor) are not private or shared themselves.
  const unclassified = spaces.filter((s) => s.accessClass === "unassigned" && s.kind !== "building" && s.kind !== "floor").length;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const unlocatedAssets = assets.filter((a) => !a.spaceId).length;
  const activeRelationships = relationships.filter((r) => r.status === "active");
  const hasLandlord = activeRelationships.some((r) => r.role === "landlord");
  const hasAddress = Boolean(property.addressLine1 || property.locality);

  const checklist: { done: boolean; text: string; href?: string; unavailable?: string }[] = [
    { done: spaces.length > 0, text: spaces.length ? `${plural(spaces.length, "space", "spaces")} recorded` : "Rooms and spaces not recorded yet", href: `${base}/spaces` },
    ...(spaces.length > 0
      ? [
          {
            done: unclassified === 0,
            text: unclassified
              ? `${plural(unclassified, "space", "spaces")} not classified as private or shared`
              : "Rooms classified as private or shared",
            href: `${base}/spaces`,
          },
        ]
      : []),
    {
      done: assets.length > 0,
      text: assets.length ? `${plural(assets.length, "asset", "assets")} recorded` : "Assets not recorded yet",
      href: `${base}/assets`,
    },
    {
      done: hasLandlord,
      text: hasLandlord ? "Landlord relationship recorded" : "Landlord relationship not recorded",
      href: `${base}/people`,
    },
    { done: hasAddress, text: hasAddress ? "Address recorded" : "Address not recorded (optional for learning properties)" },
    { done: false, text: "Agreements and occupancy", unavailable: "M2" },
    { done: false, text: "Documents and verified facts", unavailable: "M3" },
  ];

  const nextSteps: { href: string; text: string }[] = [];
  if (spaces.length === 0) nextSteps.push({ href: `${base}/spaces`, text: "Add the rooms and shared areas (bedrooms, bathrooms, kitchen)" });
  else if (unclassified > 0) nextSteps.push({ href: `${base}/spaces`, text: "Mark each space as private or shared" });
  if (assets.length === 0) nextSteps.push({ href: `${base}/assets`, text: "Record appliances and fixtures in the spaces where they are" });
  else if (unlocatedAssets > 0)
    nextSteps.push({ href: `${base}/assets`, text: `Record where ${plural(unlocatedAssets, "asset is", "assets are")} located` });
  if (!hasLandlord) nextSteps.push({ href: `${base}/people`, text: "Link the landlord as a contact" });

  return (
    <>
      <div className="grid grid-3">
        <Card>
          <Stat value={spaces.length} label={`${spaces.length === 1 ? "space" : "spaces"} recorded · ${privateSpaces} private · ${sharedSpaces} shared`} />
        </Card>
        <Card>
          <Stat
            value={assets.length}
            label={`${assets.length === 1 ? "asset" : "assets"} recorded${unlocatedAssets ? ` · ${unlocatedAssets} without a location` : ""}`}
          />
        </Card>
        <Card>
          <Stat value={activeRelationships.length} label="people and organisations linked" />
        </Card>
      </div>
      <div className="split">
        <div className="stack">
          <Card title="Property details" actions={canEdit(role) && property.status === "active" ? <PropertyDetailsForm property={property} /> : undefined}>
            <dl className="facts">
              <dt>Name</dt>
              <dd>{property.label}</dd>
              <dt>Address</dt>
              <dd>
                {[property.addressLine1, property.addressLine2, property.locality, property.region, property.postalCode, property.countryCode]
                  .filter(Boolean)
                  .join(", ") || <span className="muted">Not recorded</span>}
              </dd>
              <dt>Jurisdiction</dt>
              <dd>{property.jurisdictionCode}</dd>
              <dt>Currency</dt>
              <dd>{property.currency}</dd>
              <dt>Time zone</dt>
              <dd>{property.timezone}</dd>
              <dt>Management</dt>
              <dd>{label(MANAGEMENT_MODE_LABELS, property.managementMode)}</dd>
              <dt>Mode</dt>
              <dd>
                <Badge tone="warning">{label(USAGE_MODE_LABELS, property.usageMode)}</Badge>
              </dd>
              <dt>External actions</dt>
              <dd>
                <Badge>Disabled</Badge> <span className="faint">No messages, dispatch, payments or notices.</span>
              </dd>
              <dt>Repair jobs</dt>
              <dd>
                {mandate ? (
                  <>
                    <Badge tone="warning">Urgent jobs auto-send</Badge>{" "}
                    <span className="faint">
                      {mandate.urgencies.join(" and ")} repairs go straight to the maintenance person and you get a copy. Routine jobs wait for your approval.
                    </span>
                  </>
                ) : (
                  <>
                    <Badge>You approve each job</Badge>{" "}
                    <span className="faint">Every repair job waits for your approval before it goes to a maintenance person.</span>
                  </>
                )}
                {/* Only an owner can turn the standing rule on; any editor can turn it off. */}
                {canEdit(role) && property.status === "active" && (mandate || role === "owner") && (
                  <div className="row">
                    <CommandButton
                      url={`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/dispatch-mandate`}
                      body={{ urgencies: mandate ? [] : ["urgent", "emergency"] }}
                      label={mandate ? "Approve every job myself" : "Send urgent jobs automatically"}
                      tone="secondary"
                      {...(mandate ? {} : { confirm: "Urgent and emergency repair jobs will go to the maintenance person without asking you first. You'll get a copy of each." })}
                    />
                  </div>
                )}
              </dd>
              <dt>Authority</dt>
              <dd>
                {authority ? (
                  <>
                    {label(AUTHORITY_MODE_LABELS, authority.mode)}{" "}
                    <span className="faint">
                      (version {authority.versionNo}, {authority.verificationStatus}, no permitted actions)
                    </span>
                  </>
                ) : (
                  <span className="muted">Not recorded</span>
                )}
              </dd>
            </dl>
          </Card>
          <PaperworkCard
            workspaceId={workspaceId}
            propertyId={propertyId}
            templates={formTemplates}
            language={property.locale?.startsWith("es") || (!property.locale && property.countryCode === "ES") ? "es" : "en"}
            editable={canEdit(role) && property.status === "active"}
          />
          <Card title="Recent activity" actions={<Link href={`${base}/activity`}>View all</Link>}>
            {activity.length === 0 ? (
              <p className="muted">No activity recorded yet.</p>
            ) : (
              <ul className="feed">
                {activity.map((event) => {
                  const d = describeActivity(event);
                  return (
                    <li key={event.id}>
                      <span>{d.summary}</span>
                      <span className="faint">
                        <LocalTime iso={event.occurredAt} />
                        {d.detail ? ` · ${d.detail}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
        <div className="stack">
          <Card title="What is recorded">
            <p className="faint">Missing information is shown as not recorded, never as absent.</p>
            <ul className="checklist">
              {checklist.map((item) => (
                <li key={item.text}>
                  <span className={item.done ? "check-icon check-done" : "check-icon check-open"} aria-hidden="true">
                    {item.done ? "✓" : "○"}
                  </span>
                  <span>
                    {item.href && !item.done ? <Link href={item.href}>{item.text}</Link> : item.text}
                    {item.unavailable && (
                      <>
                        {" "}
                        <Badge>Available in {item.unavailable}</Badge>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
          {canEdit(role) && nextSteps.length > 0 && (
            <Card title="Suggested next steps">
              <ol>
                {nextSteps.map((s) => (
                  <li key={s.href + s.text}>
                    <Link href={s.href}>{s.text}</Link>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
