import { dayBefore } from "./dates";
import type {
  LeaseVersion,
  OccupancyAssignment,
  OccupancyIssue,
  OccupancyModel,
  ParticipantRole,
  RightKind,
  TenancyParticipant,
  TenancySpaceRight,
} from "./types";
import { validateOccupancy } from "./validate";

/**
 * Occupancy commands as pure state transitions. A command is refused if it
 * would introduce a NEW validation error (warnings are returned for review).
 * New records start as "proposed": verification is a separate, explicit
 * owner action. These are the rules the Phase 2 database commands enforce;
 * the in-memory fixture adapter uses them today.
 */

export type OccupancyEvent =
  | { type: "participant.added" | "participant.verified" | "participant.ended"; id: string }
  | { type: "space_right.proposed" | "space_right.verified" | "space_right.ended"; id: string }
  | { type: "occupancy.assigned" | "occupancy.ended"; id: string }
  | { type: "agreement.amended"; id: string; supersedes: string | null };

export type CommandResult =
  | { ok: true; model: OccupancyModel; events: OccupancyEvent[]; warnings: OccupancyIssue[] }
  | { ok: false; code: "not_found" | "invalid_state" | "evidence_required" | "confirmation_required" | "rejected_by_rules"; issues: OccupancyIssue[] };

export interface CommandContext {
  newId: () => string;
}

const key = (i: OccupancyIssue) => `${i.code}:${[...i.refs].sort().join(",")}`;

function commit(before: OccupancyModel, after: OccupancyModel, events: OccupancyEvent[]): CommandResult {
  const existing = new Set(validateOccupancy(before).map(key));
  const issues = validateOccupancy(after);
  const introduced = issues.filter((i) => !existing.has(key(i)));
  const newErrors = introduced.filter((i) => i.severity === "error");
  if (newErrors.length > 0) return { ok: false, code: "rejected_by_rules", issues: newErrors };
  return { ok: true, model: after, events, warnings: introduced.filter((i) => i.severity === "warning") };
}

const fail = (code: Extract<CommandResult, { ok: false }>["code"], message: string, refs: string[] = []): CommandResult => ({
  ok: false,
  code,
  issues: [{ severity: "error", code: "unknown_reference", message, refs }],
});

// --- participants -------------------------------------------------------------

export function addParticipant(
  model: OccupancyModel,
  input: { tenancyId: string; partyId: string; displayName: string; role: ParticipantRole; effectiveFrom: string; effectiveTo?: string | null },
  ctx: CommandContext,
): CommandResult {
  if (!model.tenancies.some((t) => t.id === input.tenancyId)) return fail("not_found", "Unknown tenancy.", [input.tenancyId]);
  const participant: TenancyParticipant = {
    id: ctx.newId(),
    tenancyId: input.tenancyId,
    partyId: input.partyId,
    displayName: input.displayName.trim(),
    role: input.role,
    effectiveFrom: input.effectiveFrom,
    effectiveTo: input.effectiveTo ?? null,
    verification: "proposed",
  };
  return commit(model, { ...model, participants: [...model.participants, participant] }, [{ type: "participant.added", id: participant.id }]);
}

/** Owner confirms a participant (e.g. against the signed agreement). */
export function verifyParticipant(model: OccupancyModel, participantId: string, confirmation: { confirmedByOwner: boolean }): CommandResult {
  const p = model.participants.find((x) => x.id === participantId);
  if (!p) return fail("not_found", "Unknown participant.", [participantId]);
  if (!confirmation.confirmedByOwner) return fail("confirmation_required", "An owner must confirm the participant.", [participantId]);
  if (p.verification !== "proposed") return fail("invalid_state", "Only proposed participants can be verified.", [participantId]);
  const participants = model.participants.map((x) => (x.id === participantId ? { ...x, verification: "verified" as const } : x));
  return commit(model, { ...model, participants }, [{ type: "participant.verified", id: participantId }]);
}

export function endParticipant(model: OccupancyModel, participantId: string, effectiveTo: string): CommandResult {
  const p = model.participants.find((x) => x.id === participantId);
  if (!p) return fail("not_found", "Unknown participant.", [participantId]);
  const participants = model.participants.map((x) => (x.id === participantId ? { ...x, effectiveTo } : x));
  // Close this person's open occupancy on the same date.
  const assignments = model.assignments.map((a) =>
    a.tenancyParticipantId === participantId && a.status === "recorded" && (a.endOn === null || a.endOn > effectiveTo) ? { ...a, endOn: effectiveTo } : a,
  );
  return commit(model, { ...model, participants, assignments }, [{ type: "participant.ended", id: participantId }]);
}

// --- space rights ---------------------------------------------------------------

export function proposeSpaceRight(
  model: OccupancyModel,
  input: { tenancyId: string; spaceId: string; rightKind: RightKind; effectiveFrom: string; effectiveTo?: string | null; sourceEvidenceId?: string | null },
  ctx: CommandContext,
): CommandResult {
  const right: TenancySpaceRight = {
    id: ctx.newId(),
    tenancyId: input.tenancyId,
    spaceId: input.spaceId,
    rightKind: input.rightKind,
    effectiveFrom: input.effectiveFrom,
    effectiveTo: input.effectiveTo ?? null,
    sourceEvidenceId: input.sourceEvidenceId ?? null,
    reviewStatus: "proposed",
  };
  return commit(model, { ...model, rights: [...model.rights, right] }, [{ type: "space_right.proposed", id: right.id }]);
}

/** A right becomes verified only with evidence AND an owner's confirmation. */
export function verifySpaceRight(model: OccupancyModel, rightId: string, confirmation: { confirmedByOwner: boolean }): CommandResult {
  const r = model.rights.find((x) => x.id === rightId);
  if (!r) return fail("not_found", "Unknown space right.", [rightId]);
  if (!r.sourceEvidenceId) return fail("evidence_required", "Link the agreement evidence before verifying this right.", [rightId]);
  if (!confirmation.confirmedByOwner) return fail("confirmation_required", "An owner must confirm the right.", [rightId]);
  if (r.reviewStatus !== "proposed") return fail("invalid_state", "Only proposed rights can be verified.", [rightId]);
  const rights = model.rights.map((x) => (x.id === rightId ? { ...x, reviewStatus: "verified" as const } : x));
  return commit(model, { ...model, rights }, [{ type: "space_right.verified", id: rightId }]);
}

export function endSpaceRight(model: OccupancyModel, rightId: string, effectiveTo: string): CommandResult {
  if (!model.rights.some((x) => x.id === rightId)) return fail("not_found", "Unknown space right.", [rightId]);
  const rights = model.rights.map((x) => (x.id === rightId ? { ...x, effectiveTo } : x));
  return commit(model, { ...model, rights }, [{ type: "space_right.ended", id: rightId }]);
}

// --- occupancy ------------------------------------------------------------------

export function assignSpace(
  model: OccupancyModel,
  input: { participantId: string; spaceId: string; startOn: string; endOn?: string | null },
  ctx: CommandContext,
): CommandResult {
  const p = model.participants.find((x) => x.id === input.participantId);
  if (!p) return fail("not_found", "Unknown participant.", [input.participantId]);
  if (p.verification !== "verified") {
    return fail("invalid_state", "Record occupancy only for verified participants.", [input.participantId]);
  }
  const assignment: OccupancyAssignment = {
    id: ctx.newId(),
    tenancyParticipantId: input.participantId,
    spaceId: input.spaceId,
    startOn: input.startOn,
    endOn: input.endOn ?? null,
    status: "recorded",
  };
  return commit(model, { ...model, assignments: [...model.assignments, assignment] }, [{ type: "occupancy.assigned", id: assignment.id }]);
}

export function endAssignment(model: OccupancyModel, assignmentId: string, endOn: string): CommandResult {
  if (!model.assignments.some((a) => a.id === assignmentId)) return fail("not_found", "Unknown occupancy record.", [assignmentId]);
  const assignments = model.assignments.map((a) => (a.id === assignmentId ? { ...a, endOn } : a));
  return commit(model, { ...model, assignments }, [{ type: "occupancy.ended", id: assignmentId }]);
}

/** Move someone to another room: ends the current record the day before and starts a new one. */
export function moveOccupant(model: OccupancyModel, assignmentId: string, toSpaceId: string, onDate: string, ctx: CommandContext): CommandResult {
  const current = model.assignments.find((a) => a.id === assignmentId);
  if (!current) return fail("not_found", "Unknown occupancy record.", [assignmentId]);
  const ended = endAssignment(model, assignmentId, dayBefore(onDate));
  if (!ended.ok) return ended;
  const moved = assignSpace(ended.model, { participantId: current.tenancyParticipantId, spaceId: toSpaceId, startOn: onDate, endOn: current.endOn }, ctx);
  if (!moved.ok) return moved;
  return { ...moved, events: [...ended.events, ...moved.events], warnings: [...ended.warnings, ...moved.warnings] };
}

// --- agreement amendments ------------------------------------------------------------

/**
 * Records an amendment as a NEW lease version effective from a date. The
 * current version is preserved, closed the day before and marked superseded.
 * The new version starts as "proposed" until an owner verifies it.
 */
export function amendAgreement(
  model: OccupancyModel,
  input: { tenancyId: string; title: string; effectiveFrom: string; effectiveTo?: string | null; sourceDocumentId?: string | null },
  ctx: CommandContext,
): CommandResult {
  const versions = model.leaseVersions.filter((l) => l.tenancyId === input.tenancyId);
  if (!model.tenancies.some((t) => t.id === input.tenancyId)) return fail("not_found", "Unknown tenancy.", [input.tenancyId]);
  const current = versions
    .filter((l) => l.status === "verified")
    .sort((a, b) => b.versionNo - a.versionNo)[0];
  const next: LeaseVersion = {
    id: ctx.newId(),
    tenancyId: input.tenancyId,
    versionNo: Math.max(0, ...versions.map((v) => v.versionNo)) + 1,
    title: input.title.trim(),
    status: "proposed",
    effectiveFrom: input.effectiveFrom,
    effectiveTo: input.effectiveTo ?? null,
    sourceDocumentId: input.sourceDocumentId ?? null,
  };
  const leaseVersions = model.leaseVersions.map((l) =>
    current && l.id === current.id ? { ...l, effectiveTo: dayBefore(input.effectiveFrom), status: "superseded" as const } : l,
  );
  return commit(model, { ...model, leaseVersions: [...leaseVersions, next] }, [
    { type: "agreement.amended", id: next.id, supersedes: current?.id ?? null },
  ]);
}

export function verifyLeaseVersion(model: OccupancyModel, leaseVersionId: string, confirmation: { confirmedByOwner: boolean }): CommandResult {
  const l = model.leaseVersions.find((x) => x.id === leaseVersionId);
  if (!l) return fail("not_found", "Unknown agreement version.", [leaseVersionId]);
  if (!confirmation.confirmedByOwner) return fail("confirmation_required", "An owner must confirm the agreement version.", [leaseVersionId]);
  if (l.status !== "proposed") return fail("invalid_state", "Only proposed versions can be verified.", [leaseVersionId]);
  const leaseVersions = model.leaseVersions.map((x) => (x.id === leaseVersionId ? { ...x, status: "verified" as const } : x));
  return commit(model, { ...model, leaseVersions }, []);
}
