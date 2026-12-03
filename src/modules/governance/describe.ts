/**
 * Plain-language descriptions of audit events for the activity feed. Pure
 * function: the audit trail stores references and field names only, and the
 * current entity label is joined at read time.
 */

const FIELD_LABELS: Record<string, string> = {
  label: "name",
  kind: "type",
  access_class: "access",
  parent_space_id: "location in the property",
  space_id: "location",
  description: "description",
  sort_order: "order",
  status: "status",
  category: "category",
  condition: "condition",
  manufacturer: "manufacturer",
  model: "model",
  installed_on: "installation date",
  warranty_expires_on: "warranty date",
  management_mode: "management mode",
  timezone: "time zone",
  address_line1: "address",
  address_line2: "address",
  locality: "locality",
  region: "region",
  postal_code: "postcode",
  country_code: "country",
  display_name: "name",
  effective_from: "start date",
  effective_to: "end date",
};

const EVENT_VERBS: Record<string, string> = {
  "property.created": "created the property",
  "property.updated": "updated the property",
  "property.archived": "archived the property",
  "authority.recorded": "recorded a management authority version for",
  "space.created": "added the space",
  "space.updated": "updated the space",
  "space.archived": "archived the space",
  "asset.created": "recorded the asset",
  "asset.updated": "updated the asset",
  "asset.moved": "moved the asset",
  "asset.retired": "retired the asset",
  "party.created": "added the contact",
  "party.updated": "updated the contact",
  "property_party.linked": "linked",
  "property_party.updated": "updated the relationship with",
  "property_party.ended": "ended the relationship with",
  "membership.granted": "granted workspace access to",
  "membership.role_changed": "changed the role of",
  "membership.revoked": "revoked workspace access for",
  "workspace.created": "created the workspace",
};

export interface DescribableEvent {
  actorKind: string;
  actorDisplayName: string | null;
  eventType: string;
  entityLabel: string | null;
  metadata: Record<string, unknown>;
}

export function describeActor(event: Pick<DescribableEvent, "actorKind" | "actorDisplayName">): string {
  if (event.actorKind === "system") return "System";
  if (event.actorKind === "admin_operation") return "Administrator";
  return event.actorDisplayName ?? "A former member";
}

export function describeChangedFields(metadata: Record<string, unknown>): string | null {
  const fields = metadata.changed_fields;
  if (!Array.isArray(fields) || fields.length === 0) return null;
  const labels = [...new Set(fields.filter((f): f is string => typeof f === "string").map((f) => FIELD_LABELS[f] ?? f))];
  return labels.length ? `Changed ${labels.join(", ")}` : null;
}

export function describeActivity(event: DescribableEvent): { summary: string; detail: string | null } {
  const actor = describeActor(event);
  const verb = EVENT_VERBS[event.eventType] ?? event.eventType.replace(".", " ");
  const target = event.entityLabel ? `“${event.entityLabel}”` : "a record";
  return { summary: `${actor} ${verb} ${target}`, detail: describeChangedFields(event.metadata) };
}
