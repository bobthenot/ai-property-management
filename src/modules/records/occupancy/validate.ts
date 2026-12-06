import { boundaryDates, contains, isValidRange, overlaps, within } from "./dates";
import type { OccupancyIssue, OccupancyModel } from "./types";

/**
 * Validates an occupancy model and returns every issue found (errors block a
 * write; warnings are shown for review). Pure: the same rules will run as
 * database constraints and command checks once persistence lands (Phase 2).
 */
export function validateOccupancy(model: OccupancyModel): OccupancyIssue[] {
  const issues: OccupancyIssue[] = [];
  const add = (severity: OccupancyIssue["severity"], code: OccupancyIssue["code"], message: string, refs: string[]) =>
    issues.push({ severity, code, message, refs });

  const spaces = new Map(model.spaces.map((s) => [s.id, s]));
  const tenancies = new Map(model.tenancies.map((t) => [t.id, t]));
  const participants = new Map(model.participants.map((p) => [p.id, p]));
  const capacities = new Map(model.capacities.map((c) => [c.spaceId, c.maxOccupants]));
  const tenancyRange = (tid: string) => {
    const t = tenancies.get(tid);
    return { from: t?.startOn ?? null, to: t?.endOn ?? null };
  };

  // --- references and scope ------------------------------------------------
  for (const t of model.tenancies) {
    if (t.propertyId !== model.propertyId) add("error", "cross_property_reference", `Tenancy ${t.label} belongs to another property.`, [t.id]);
    if (!isValidRange({ from: t.startOn, to: t.endOn })) add("error", "invalid_range", `Tenancy ${t.label} ends before it starts.`, [t.id]);
  }
  for (const s of model.spaces) {
    if (s.propertyId !== model.propertyId) add("error", "cross_property_reference", `Space ${s.label} belongs to another property.`, [s.id]);
  }

  // --- lease versions: no overlapping verified versions per tenancy ----------
  for (const lv of model.leaseVersions) {
    if (!tenancies.has(lv.tenancyId)) add("error", "unknown_reference", `Lease version ${lv.versionNo} references an unknown tenancy.`, [lv.id]);
    if (!isValidRange({ from: lv.effectiveFrom, to: lv.effectiveTo })) add("error", "invalid_range", `Lease version ${lv.versionNo} ends before it starts.`, [lv.id]);
  }
  const verifiedLeases = model.leaseVersions.filter((l) => l.status === "verified");
  for (let i = 0; i < verifiedLeases.length; i++) {
    for (let j = i + 1; j < verifiedLeases.length; j++) {
      const a = verifiedLeases[i]!;
      const b = verifiedLeases[j]!;
      if (a.tenancyId === b.tenancyId && overlaps({ from: a.effectiveFrom, to: a.effectiveTo }, { from: b.effectiveFrom, to: b.effectiveTo })) {
        add("error", "lease_version_overlap", `Verified lease versions ${a.versionNo} and ${b.versionNo} overlap. An amendment must end the previous version.`, [a.id, b.id]);
      }
    }
  }

  // --- participants -------------------------------------------------------
  for (const p of model.participants) {
    const range = { from: p.effectiveFrom, to: p.effectiveTo };
    if (!tenancies.has(p.tenancyId)) add("error", "unknown_reference", `${p.displayName} is linked to an unknown tenancy.`, [p.id]);
    else if (!within(range, tenancyRange(p.tenancyId))) add("error", "outside_tenancy_period", `${p.displayName}'s dates fall outside the tenancy.`, [p.id, p.tenancyId]);
    if (!isValidRange(range)) add("error", "invalid_range", `${p.displayName}'s participation ends before it starts.`, [p.id]);
  }
  for (let i = 0; i < model.participants.length; i++) {
    for (let j = i + 1; j < model.participants.length; j++) {
      const a = model.participants[i]!;
      const b = model.participants[j]!;
      if (
        a.tenancyId === b.tenancyId &&
        a.partyId === b.partyId &&
        a.verification !== "rejected" &&
        b.verification !== "rejected" &&
        overlaps({ from: a.effectiveFrom, to: a.effectiveTo }, { from: b.effectiveFrom, to: b.effectiveTo })
      ) {
        add("error", "duplicate_participant", `${a.displayName} appears twice in the same tenancy for overlapping dates.`, [a.id, b.id]);
      }
    }
  }

  // --- rights ---------------------------------------------------------------
  for (const r of model.rights) {
    const range = { from: r.effectiveFrom, to: r.effectiveTo };
    const space = spaces.get(r.spaceId);
    if (!tenancies.has(r.tenancyId) || !space) add("error", "unknown_reference", "A space right references an unknown tenancy or space.", [r.id]);
    else if (!within(range, tenancyRange(r.tenancyId))) add("error", "outside_tenancy_period", `A right to ${space.label} falls outside its tenancy.`, [r.id, r.tenancyId]);
    if (!isValidRange(range)) add("error", "invalid_range", "A space right ends before it starts.", [r.id]);
    if (r.reviewStatus === "verified" && !r.sourceEvidenceId) {
      add("warning", "verified_without_evidence", `The right to ${space?.label ?? "a space"} is verified without linked evidence.`, [r.id]);
    }
  }
  const liveRights = model.rights.filter((r) => r.reviewStatus !== "rejected");
  for (let i = 0; i < liveRights.length; i++) {
    for (let j = i + 1; j < liveRights.length; j++) {
      const a = liveRights[i]!;
      const b = liveRights[j]!;
      if (a.spaceId !== b.spaceId || a.tenancyId === b.tenancyId) continue;
      if (a.rightKind !== "exclusive" && b.rightKind !== "exclusive") continue; // shared rights may overlap
      if (!overlaps({ from: a.effectiveFrom, to: a.effectiveTo }, { from: b.effectiveFrom, to: b.effectiveTo })) continue;
      const label = spaces.get(a.spaceId)?.label ?? "a space";
      if (a.reviewStatus === "verified" && b.reviewStatus === "verified") {
        add("error", "exclusive_right_overlap", `Two agreements hold overlapping rights to ${label}, and at least one is exclusive.`, [a.id, b.id]);
      } else {
        add("warning", "unverified_exclusive_conflict", `A proposed right to ${label} would conflict with another agreement. Review before verifying.`, [a.id, b.id]);
      }
    }
  }

  // --- occupancy assignments ---------------------------------------------
  const recorded = model.assignments.filter((a) => a.status === "recorded");
  for (const a of recorded) {
    const range = { from: a.startOn, to: a.endOn };
    const p = participants.get(a.tenancyParticipantId);
    const space = spaces.get(a.spaceId);
    if (!p || !space) {
      add("error", "unknown_reference", "An occupancy record references an unknown participant or space.", [a.id]);
      continue;
    }
    if (!isValidRange(range)) add("error", "invalid_range", `${p.displayName}'s occupancy of ${space.label} ends before it starts.`, [a.id]);
    if (!within(range, { from: p.effectiveFrom, to: p.effectiveTo })) {
      add("error", "outside_participant_period", `${p.displayName} occupies ${space.label} outside their participation dates.`, [a.id, p.id]);
    }
    if (space.status !== "active" && (a.endOn === null || a.endOn >= today())) {
      add("warning", "archived_space", `${p.displayName} is recorded in ${space.label}, which is archived.`, [a.id]);
    }
    // Actual occupancy versus the agreement's rights (legal ≠ actual: warn, never block).
    const ownRight = model.rights.some(
      (r) => r.tenancyId === p.tenancyId && r.spaceId === a.spaceId && r.reviewStatus === "verified" && overlaps({ from: r.effectiveFrom, to: r.effectiveTo }, range),
    );
    if (!ownRight) add("warning", "assignment_without_right", `${p.displayName} occupies ${space.label} without a verified right recorded for that period.`, [a.id]);
    const othersExclusive = model.rights.find(
      (r) =>
        r.tenancyId !== p.tenancyId &&
        r.spaceId === a.spaceId &&
        r.rightKind === "exclusive" &&
        r.reviewStatus === "verified" &&
        overlaps({ from: r.effectiveFrom, to: r.effectiveTo }, range),
    );
    if (othersExclusive) add("warning", "occupancy_conflicts_with_exclusive_right", `${p.displayName} occupies ${space.label}, which another agreement holds exclusively.`, [a.id, othersExclusive.id]);
  }

  // Joint occupancy: concurrent occupants per space against agreed capacity.
  const bySpace = new Map<string, typeof recorded>();
  for (const a of recorded) bySpace.set(a.spaceId, [...(bySpace.get(a.spaceId) ?? []), a]);
  for (const [spaceId, list] of bySpace) {
    const ranges = list.map((a) => ({ from: a.startOn, to: a.endOn }));
    let peak = 0;
    let peakIds: string[] = [];
    for (const date of boundaryDates(ranges)) {
      const active = list.filter((a) => contains({ from: a.startOn, to: a.endOn }, date));
      if (active.length > peak) {
        peak = active.length;
        peakIds = active.map((a) => a.id);
      }
    }
    const capacity = capacities.get(spaceId);
    const label = spaces.get(spaceId)?.label ?? "a space";
    if (capacity !== undefined && peak > capacity) {
      add("error", "capacity_exceeded", `${label} would have ${peak} occupants at once; its agreed capacity is ${capacity}.`, peakIds);
    } else if (capacity === undefined && peak > 1) {
      add("warning", "capacity_unrecorded", `${label} has ${peak} occupants at once but no agreed capacity is recorded.`, peakIds);
    }
  }

  return issues;
}

export function hasErrors(issues: OccupancyIssue[]): boolean {
  return issues.some((i) => i.severity === "error");
}

/** Today's date as YYYY-MM-DD (UTC calendar; callers pass explicit dates where it matters). */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}
