import { z } from "zod";

/**
 * Domain event catalogue and envelope, schema version 1 (architecture.md §7,
 * contract §6). The database writes these envelopes to private.domain_events
 * inside the same transaction as the change; consumers receive them through
 * the outbox (at-least-once, deduplicate on `id`).
 *
 * Payloads carry references and enumerations only — never personal data,
 * message bodies, transcripts or document text.
 */

export const DOMAIN_EVENT_SCHEMA_VERSION = 1 as const;

/** Emitted today by the M0/M1 database commands. */
export const EMITTED_EVENT_TYPES = [
  "workspace.created",
  "membership.granted",
  "membership.role_changed",
  "membership.revoked",
  "property.created",
  "property.updated",
  "property.archived",
  "authority.recorded",
  "party.created",
  "party.updated",
  "property_party.linked",
  "property_party.updated",
  "property_party.ended",
  "space.created",
  "space.updated",
  "space.archived",
  "asset.created",
  "asset.updated",
  "asset.moved",
  "asset.retired",
  // Phase 2: lease intake and tenancy lifecycle (20261205000000).
  "lease_intake.started",
  "lease_intake.discarded",
  "document.received",
  "fact.verified",
  "tenancy.created",
  "tenancy.activated",
  "tenancy.amended",
  "tenancy.discarded",
  "lease_version.recorded",
  "lease_version.activated",
  "lease_version.superseded",
  "tenancy_participant.added",
  "tenancy_participant.ended",
  // Tenancy records and finance (20261205010000).
  "tenancy_bond.recorded",
  "tenancy_notice.recorded",
  "tenancy_notice.withdrawn",
  "tenancy.ended",
  "payment.recorded",
  "payment.reversed",
  "payment_import.recorded",
  "expense.recorded",
  "expense.updated",
  // Operations and approvals (20261205020000).
  "action.proposed",
  "action.executing",
  "action.expired",
  "action.delivery_updated",
  "approval.recorded",
  "case.opened",
  "case.report_linked",
  "case.state_changed",
  "case.responsibility_recorded",
  "case.quote_recorded",
] as const;

/** Reserved names from architecture.md §7 and the contract; not emitted yet. */
export const RESERVED_EVENT_TYPES = [
  "occupancy.assigned",
  "fact.proposed",
  "inbound.received",
  "maintenance.proposed",
  "policy.changed",
  "authority.changed",
] as const;

export type EmittedEventType = (typeof EMITTED_EVENT_TYPES)[number];
export type ReservedEventType = (typeof RESERVED_EVENT_TYPES)[number];
export type DomainEventType = EmittedEventType | ReservedEventType;

const eventType = z.string().regex(/^[a-z][a-z_]*\.[a-z][a-z_]*$/);

export const domainEventEnvelopeV1 = z
  .object({
    id: z.uuid(),
    type: eventType,
    schemaVersion: z.literal(DOMAIN_EVENT_SCHEMA_VERSION),
    workspaceId: z.uuid(),
    propertyId: z.uuid().nullable(),
    aggregateType: z.string().regex(/^[a-z][a-z_]*$/),
    aggregateId: z.uuid(),
    aggregateVersion: z.number().int().min(1).nullable(),
    occurredAt: z.iso.datetime({ offset: true }),
    actorKind: z.enum(["user", "system", "admin_operation", "agent", "adapter"]),
    actorId: z.uuid().nullable(),
    correlationId: z.uuid(),
    causationId: z.uuid().nullable(),
    idempotencyKey: z.string().max(200).nullable(),
    payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())])),
  })
  .strict();

export type DomainEventEnvelopeV1 = z.infer<typeof domainEventEnvelopeV1>;

export function isKnownEventType(type: string): type is DomainEventType {
  return (EMITTED_EVENT_TYPES as readonly string[]).includes(type) || (RESERVED_EVENT_TYPES as readonly string[]).includes(type);
}
