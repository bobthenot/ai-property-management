import { contains, overlaps } from "./dates";
import type { OccupancyModel, OccupancySpace, RightKind, Tenancy, TenancyParticipant, TenancySpaceRight } from "./types";

/**
 * Read-side questions over an occupancy model. Only VERIFIED rights and
 * participants count unless a caller explicitly asks to include proposals
 * (for review screens). Unverified documents never make someone a tenant,
 * an occupant or a responsible party.
 */

export interface QueryOptions {
  includeUnverified?: boolean;
}

const counts = (status: string, opts: QueryOptions) =>
  status === "verified" || (opts.includeUnverified === true && status === "proposed");

/** A record is live on a date only within its own dates AND its agreement's dates. */
function agreementCovers(model: OccupancyModel, tenancyId: string, date: string): boolean {
  const t = model.tenancies.find((x) => x.id === tenancyId);
  return t !== undefined && contains({ from: t.startOn, to: t.endOn }, date);
}

export function rightsForSpaceAt(model: OccupancyModel, spaceId: string, date: string, opts: QueryOptions = {}): TenancySpaceRight[] {
  return model.rights.filter(
    (r) =>
      r.spaceId === spaceId &&
      counts(r.reviewStatus, opts) &&
      contains({ from: r.effectiveFrom, to: r.effectiveTo }, date) &&
      agreementCovers(model, r.tenancyId, date),
  );
}

/**
 * Rights that govern a space: its own rights, or — when it has none — the
 * nearest ancestor's (an ensuite inside a privately let bedroom follows the
 * bedroom). Explicit rights on a space always win over inherited ones.
 */
export function effectiveRightsAt(model: OccupancyModel, spaceId: string, date: string, opts: QueryOptions = {}) {
  const spaces = new Map(model.spaces.map((s) => [s.id, s]));
  let current: OccupancySpace | undefined = spaces.get(spaceId);
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const own = rightsForSpaceAt(model, current.id, date, opts);
    if (own.length > 0) return { rights: own, inheritedFrom: current.id === spaceId ? null : current.id };
    current = current.parentSpaceId ? spaces.get(current.parentSpaceId) : undefined;
  }
  return { rights: [] as TenancySpaceRight[], inheritedFrom: null };
}

export function participantsAt(model: OccupancyModel, tenancyId: string, date: string, opts: QueryOptions = {}): TenancyParticipant[] {
  return model.participants.filter(
    (p) =>
      p.tenancyId === tenancyId &&
      counts(p.verification, opts) &&
      contains({ from: p.effectiveFrom, to: p.effectiveTo }, date) &&
      agreementCovers(model, tenancyId, date),
  );
}

export interface Occupant {
  assignmentId: string;
  participant: TenancyParticipant;
  tenancy: Tenancy | undefined;
}

/** Who actually occupies a space on a date (recorded occupancy, not rights). */
export function occupantsAt(model: OccupancyModel, spaceId: string, date: string): Occupant[] {
  const participants = new Map(model.participants.map((p) => [p.id, p]));
  const tenancies = new Map(model.tenancies.map((t) => [t.id, t]));
  return model.assignments
    .filter((a) => a.status === "recorded" && a.spaceId === spaceId && contains({ from: a.startOn, to: a.endOn }, date))
    .flatMap((a) => {
      const participant = participants.get(a.tenancyParticipantId);
      return participant ? [{ assignmentId: a.id, participant, tenancy: tenancies.get(participant.tenancyId) }] : [];
    });
}

export type ConnectionReason = "exclusive_right" | "shared_right" | "occupies";

export interface ConnectedPerson {
  participant: TenancyParticipant;
  tenancyId: string;
  reasons: ConnectionReason[];
  /** Set when the right comes from an enclosing space (e.g. the bedroom of an ensuite). */
  inheritedFromSpaceId: string | null;
}

/**
 * People connected to a space on a date: participants of agreements with a
 * verified right to it (or to its enclosing space), plus recorded occupants.
 * Guarantors are excluded: they hold no right to use the space. This answers
 * "who is affected", never "who is responsible".
 */
export function peopleConnectedToSpace(model: OccupancyModel, spaceId: string, date: string): ConnectedPerson[] {
  const result = new Map<string, ConnectedPerson>();
  const addPerson = (p: TenancyParticipant, reason: ConnectionReason, inherited: string | null) => {
    if (p.role === "guarantor") return;
    const entry = result.get(p.id) ?? { participant: p, tenancyId: p.tenancyId, reasons: [], inheritedFromSpaceId: inherited };
    if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
    result.set(p.id, entry);
  };
  const { rights, inheritedFrom } = effectiveRightsAt(model, spaceId, date);
  for (const r of rights) {
    const reason: ConnectionReason = r.rightKind === "exclusive" ? "exclusive_right" : "shared_right";
    for (const p of participantsAt(model, r.tenancyId, date)) addPerson(p, reason, inheritedFrom);
  }
  for (const o of occupantsAt(model, spaceId, date)) {
    if (o.participant.verification === "verified") addPerson(o.participant, "occupies", null);
  }
  return [...result.values()].sort((a, b) => a.participant.displayName.localeCompare(b.participant.displayName));
}

/** Assets a tenancy can use on a date: those in spaces it holds a verified right to (incl. enclosed spaces). */
export function assetsForTenancyAt(model: OccupancyModel, tenancyId: string, date: string) {
  return model.assets.filter((asset) => {
    if (!asset.spaceId || asset.status !== "active") return false;
    return effectiveRightsAt(model, asset.spaceId, date).rights.some((r) => r.tenancyId === tenancyId);
  });
}

export type TenancyPhase = "draft" | "upcoming" | "current" | "past";

export function tenancyPhase(t: Tenancy, date: string): TenancyPhase {
  if (t.status === "draft") return "draft";
  if (t.status === "ended" || (t.endOn !== null && t.endOn < date)) return "past";
  if (t.startOn !== null && t.startOn > date) return "upcoming";
  return "current";
}

export interface SpaceOccupancySummary {
  space: OccupancySpace;
  occupants: Occupant[];
  capacity: number | null;
  rights: { tenancyId: string; tenancyLabel: string; rightKind: RightKind; inherited: boolean }[];
  state: "vacant" | "occupied" | "full" | "over_capacity";
}

/** One row per active space for a date: rights, occupants and capacity. */
export function spaceSummariesAt(model: OccupancyModel, date: string): SpaceOccupancySummary[] {
  const tenancies = new Map(model.tenancies.map((t) => [t.id, t]));
  const capacities = new Map(model.capacities.map((c) => [c.spaceId, c.maxOccupants]));
  return model.spaces
    .filter((s) => s.status === "active")
    .map((space) => {
      const occupants = occupantsAt(model, space.id, date);
      const capacity = capacities.get(space.id) ?? null;
      const { rights, inheritedFrom } = effectiveRightsAt(model, space.id, date);
      const state: SpaceOccupancySummary["state"] =
        occupants.length === 0 ? "vacant" : capacity === null ? "occupied" : occupants.length > capacity ? "over_capacity" : occupants.length === capacity ? "full" : "occupied";
      return {
        space,
        occupants,
        capacity,
        rights: rights.map((r) => ({
          tenancyId: r.tenancyId,
          tenancyLabel: tenancies.get(r.tenancyId)?.label ?? "Unknown agreement",
          rightKind: r.rightKind,
          inherited: inheritedFrom !== null,
        })),
        state,
      };
    });
}

export interface TimelineEvent {
  date: string;
  kind:
    | "tenancy_starts"
    | "tenancy_ends"
    | "lease_version_effective"
    | "participant_joins"
    | "participant_leaves"
    | "right_starts"
    | "right_ends"
    | "moves_in"
    | "moves_out";
  label: string;
  refId: string;
  verified: boolean;
}

/** Chronological history and future of one agreement (or all, when tenancyId is null). */
export function occupancyTimeline(model: OccupancyModel, tenancyId: string | null): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  const spaceLabel = new Map(model.spaces.map((s) => [s.id, s.label]));
  const inScope = (tid: string) => tenancyId === null || tid === tenancyId;
  for (const t of model.tenancies.filter((x) => inScope(x.id))) {
    if (t.startOn) events.push({ date: t.startOn, kind: "tenancy_starts", label: `${t.label} starts`, refId: t.id, verified: t.status !== "draft" });
    if (t.endOn) events.push({ date: t.endOn, kind: "tenancy_ends", label: `${t.label} ends`, refId: t.id, verified: t.status !== "draft" });
  }
  for (const l of model.leaseVersions.filter((x) => inScope(x.tenancyId))) {
    if (l.effectiveFrom) {
      events.push({ date: l.effectiveFrom, kind: "lease_version_effective", label: `Agreement version ${l.versionNo}: ${l.title}`, refId: l.id, verified: l.status === "verified" });
    }
  }
  const participants = new Map(model.participants.map((p) => [p.id, p]));
  for (const p of model.participants.filter((x) => inScope(x.tenancyId) && x.verification !== "rejected")) {
    events.push({ date: p.effectiveFrom, kind: "participant_joins", label: `${p.displayName} joins (${p.role.replace("_", " ")})`, refId: p.id, verified: p.verification === "verified" });
    if (p.effectiveTo) events.push({ date: p.effectiveTo, kind: "participant_leaves", label: `${p.displayName} leaves`, refId: p.id, verified: p.verification === "verified" });
  }
  for (const r of model.rights.filter((x) => inScope(x.tenancyId) && x.reviewStatus !== "rejected")) {
    const what = `${r.rightKind === "exclusive" ? "Exclusive" : "Shared"} right to ${spaceLabel.get(r.spaceId) ?? "a space"}`;
    events.push({ date: r.effectiveFrom, kind: "right_starts", label: `${what} begins`, refId: r.id, verified: r.reviewStatus === "verified" });
    if (r.effectiveTo) events.push({ date: r.effectiveTo, kind: "right_ends", label: `${what} ends`, refId: r.id, verified: r.reviewStatus === "verified" });
  }
  for (const a of model.assignments.filter((x) => x.status === "recorded")) {
    const p = participants.get(a.tenancyParticipantId);
    if (!p || !inScope(p.tenancyId)) continue;
    events.push({ date: a.startOn, kind: "moves_in", label: `${p.displayName} moves into ${spaceLabel.get(a.spaceId) ?? "a space"}`, refId: a.id, verified: true });
    if (a.endOn) events.push({ date: a.endOn, kind: "moves_out", label: `${p.displayName} moves out of ${spaceLabel.get(a.spaceId) ?? "a space"}`, refId: a.id, verified: true });
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
}

/** True when two ranges overlap; re-exported for components. */
export { overlaps };
