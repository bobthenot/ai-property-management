import type { Money, TenancyTerms, TermEvidence } from "./terms";

/**
 * Operational tenancy (Priority 2): versions of confirmed terms, lifecycle
 * events, bond, contractual obligations and history references. States are
 * derived, never stored, so they cannot drift from the records.
 */

/**
 * What happens when a fixed term ends depends on the jurisdiction. These
 * profiles are VERSIONED and DRAFT until reviewed (docs/nsw-rules.md): the
 * product describes them, it does not give legal advice.
 */
export interface JurisdictionProfile {
  code: string;
  version: string;
  reviewStatus: "draft_unreviewed" | "reviewed";
  afterFixedTermEnds: "continues_periodic" | "unknown";
}

export const JURISDICTION_PROFILES: Record<string, JurisdictionProfile> = {
  "AU-NSW": { code: "AU-NSW", version: "2026-12-03.draft", reviewStatus: "draft_unreviewed", afterFixedTermEnds: "continues_periodic" },
};

export function profileFor(code: string): JurisdictionProfile {
  return JURISDICTION_PROFILES[code] ?? { code, version: "none", reviewStatus: "draft_unreviewed", afterFixedTermEnds: "unknown" };
}

export interface AgreementVersion {
  id: string;
  versionNo: number;
  /** Only owner-confirmed terms become a version; "verified" mirrors lease_versions.status. */
  status: "verified" | "superseded";
  effectiveFrom: string;
  terms: TenancyTerms;
  sourceDocumentId: string | null;
}

export type LifecycleEvent =
  | { kind: "established"; on: string; by: "owner" }
  | { kind: "renewed"; on: string; versionId: string }
  | { kind: "termination_notice"; on: string; givenBy: "landlord" | "tenant"; endsOn: string; evidence: TermEvidence[]; /** From the stored notice: false once withdrawn. Absent in event-only histories. */ active?: boolean }
  | { kind: "notice_withdrawn"; on: string }
  | { kind: "ended"; on: string; reason: "vacated" | "agreement" | "tribunal_order" | "other" };

export interface BondRecord {
  amount: Money | null;
  status: "not_recorded" | "lodged" | "claim_lodged" | "refunded";
  /** Lodgement reference from the bond authority receipt, if supplied by the owner. */
  reference: string | null;
  lodgedOn: string | null;
  evidence: TermEvidence[];
}

export interface ContractualObligation {
  id: string;
  party: "tenant" | "landlord" | "both";
  category: "rent" | "repairs" | "access" | "pets" | "utilities" | "other";
  summary: string;
  evidence: TermEvidence[];
  /** Contractual terms are not assumed lawful or enforceable. */
  lawfulnessReview: "not_reviewed" | "reviewed_no_concern" | "flagged_for_review";
}

export interface HistoryRef {
  id: string;
  kind: "message" | "maintenance_case" | "document";
  at: string;
  summary: string;
}

export interface TenancyRecord {
  id: string;
  propertyId: string;
  jurisdictionCode: string;
  label: string;
  participants: { partyId: string; name: string; role: "leaseholder" | "co_tenant" | "occupant" | "guarantor" }[];
  versions: AgreementVersion[];
  events: LifecycleEvent[];
  bond: BondRecord;
  obligations: ContractualObligation[];
  history: HistoryRef[];
}

export type TenancyState =
  | { state: "upcoming"; startsOn: string }
  | { state: "fixed_term"; endsOn: string; daysRemaining: number }
  | { state: "periodic"; since: string; basis: "agreement" | "after_fixed_term"; ruleVersion: string | null }
  | { state: "fixed_term_ended_unresolved"; endedOn: string }
  | { state: "notice_given"; endsOn: string; givenBy: "landlord" | "tenant" }
  | { state: "ended"; on: string };

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The confirmed version in force on a date (latest effective on or before it). */
export function versionAt(t: TenancyRecord, date: string): AgreementVersion | null {
  return (
    [...t.versions]
      .filter((v) => v.effectiveFrom <= date)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.versionNo - a.versionNo)[0] ?? null
  );
}

export function currentTerms(t: TenancyRecord, date: string): TenancyTerms | null {
  return versionAt(t, date)?.terms ?? null;
}

export function tenancyStateAt(t: TenancyRecord, date: string): TenancyState {
  const ended = t.events.find((e) => e.kind === "ended" && e.on <= date);
  if (ended) return { state: "ended", on: ended.on };

  const notices = t.events.filter((e): e is Extract<LifecycleEvent, { kind: "termination_notice" }> => e.kind === "termination_notice" && e.on <= date);
  const withdrawn = t.events.filter((e) => e.kind === "notice_withdrawn" && e.on <= date);
  const lastNotice = notices.sort((a, b) => b.on.localeCompare(a.on))[0];
  const lastWithdrawal = withdrawn.sort((a, b) => b.on.localeCompare(a.on))[0];
  // Stored notices carry their status: the active one is in force whatever the dates say.
  const stored = notices.length > 0 && notices.every((n) => n.active !== undefined);
  const inForce = stored ? notices.find((n) => n.active) : lastNotice && (!lastWithdrawal || lastWithdrawal.on < lastNotice.on) ? lastNotice : undefined;
  if (inForce) {
    return date > inForce.endsOn ? { state: "ended", on: inForce.endsOn } : { state: "notice_given", endsOn: inForce.endsOn, givenBy: inForce.givenBy };
  }

  const first = [...t.versions].sort((a, b) => a.versionNo - b.versionNo)[0];
  if (!first || date < first.terms.startOn.value) return { state: "upcoming", startsOn: first?.terms.startOn.value ?? date };

  const terms = currentTerms(t, date) ?? first.terms;
  if (terms.termType.value === "periodic") {
    return { state: "periodic", since: terms.startOn.value, basis: "agreement", ruleVersion: null };
  }
  const endsOn = terms.endOn!.value;
  if (date <= endsOn) return { state: "fixed_term", endsOn, daysRemaining: daysBetween(date, endsOn) };

  const profile = profileFor(t.jurisdictionCode);
  if (profile.afterFixedTermEnds === "continues_periodic") {
    return { state: "periodic", since: endsOn, basis: "after_fixed_term", ruleVersion: profile.version };
  }
  return { state: "fixed_term_ended_unresolved", endedOn: endsOn };
}

// --- commands (pure) ---------------------------------------------------------------

export function establishTenancy(input: {
  id: string;
  propertyId: string;
  jurisdictionCode: string;
  versionId: string;
  terms: TenancyTerms;
  sourceDocumentId: string | null;
  participants: TenancyRecord["participants"];
  establishedOn: string;
}): TenancyRecord {
  return {
    id: input.id,
    propertyId: input.propertyId,
    jurisdictionCode: input.jurisdictionCode,
    label: input.terms.tenantNames.value.join(" & "),
    participants: input.participants,
    versions: [
      { id: input.versionId, versionNo: 1, status: "verified", effectiveFrom: input.terms.startOn.value, terms: input.terms, sourceDocumentId: input.sourceDocumentId },
    ],
    events: [{ kind: "established", on: input.establishedOn, by: "owner" }],
    bond: { amount: input.terms.bond?.value ?? null, status: "not_recorded", reference: null, lodgedOn: null, evidence: [] },
    obligations: [],
    history: [],
  };
}

/** A renewal or amendment is a new confirmed version; earlier versions are kept as superseded. */
export function renewTenancy(t: TenancyRecord, input: { versionId: string; terms: TenancyTerms; effectiveFrom: string; sourceDocumentId: string | null }): TenancyRecord {
  const versionNo = Math.max(...t.versions.map((v) => v.versionNo)) + 1;
  return {
    ...t,
    versions: [
      ...t.versions.map((v) => ({ ...v, status: "superseded" as const })),
      { id: input.versionId, versionNo, status: "verified", effectiveFrom: input.effectiveFrom, terms: input.terms, sourceDocumentId: input.sourceDocumentId },
    ],
    events: [...t.events, { kind: "renewed", on: input.effectiveFrom, versionId: input.versionId }],
  };
}

export function recordTerminationNotice(
  t: TenancyRecord,
  input: { on: string; givenBy: "landlord" | "tenant"; endsOn: string; evidence: TermEvidence[] },
): { ok: true; tenancy: TenancyRecord } | { ok: false; error: "ends_before_notice" | "already_ended" } {
  if (input.endsOn < input.on) return { ok: false, error: "ends_before_notice" };
  if (tenancyStateAt(t, input.on).state === "ended") return { ok: false, error: "already_ended" };
  return { ok: true, tenancy: { ...t, events: [...t.events, { kind: "termination_notice", ...input }] } };
}

export function recordBondLodgement(t: TenancyRecord, input: { reference: string; lodgedOn: string; amount: Money; evidence: TermEvidence[] }): TenancyRecord {
  return { ...t, bond: { amount: input.amount, status: "lodged", reference: input.reference, lodgedOn: input.lodgedOn, evidence: input.evidence } };
}

// --- attention items -----------------------------------------------------------------

export interface TenancyAttention {
  tenancyId: string;
  kind:
    | "fixed_term_ending"
    | "fixed_term_ended_unresolved"
    | "notice_period_running"
    | "bond_not_recorded"
    | "bond_amount_differs"
    | "obligation_needs_review";
  severity: "action" | "info";
  message: string;
  dueOn: string | null;
}

/** A confirmed version that starts after this date (an accepted renewal or amendment), if any. */
export function renewalAfter(t: TenancyRecord, date: string): TenancyRecord["versions"][number] | null {
  return t.versions.filter((v) => v.effectiveFrom > date).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0] ?? null;
}

/** Deterministic attention items for the owner's inbox (no legal conclusions). */
export function tenancyAttention(t: TenancyRecord, date: string, opts: { expiryWindowDays?: number } = {}): TenancyAttention[] {
  const out: TenancyAttention[] = [];
  const window = opts.expiryWindowDays ?? 60;
  const s = tenancyStateAt(t, date);
  const next = renewalAfter(t, date);
  if (s.state === "fixed_term" && s.daysRemaining <= window && next) {
    out.push({ tenancyId: t.id, kind: "fixed_term_ending", severity: "info", message: `Renewed: the new agreement (version ${next.versionNo}) starts on ${next.effectiveFrom}.`, dueOn: next.effectiveFrom });
  } else if (s.state === "fixed_term" && s.daysRemaining <= window) {
    out.push({ tenancyId: t.id, kind: "fixed_term_ending", severity: "action", message: `Fixed term ends in ${s.daysRemaining} days. Decide whether to renew, continue periodically or end it.`, dueOn: s.endsOn });
  }
  if (s.state === "fixed_term_ended_unresolved") {
    out.push({ tenancyId: t.id, kind: "fixed_term_ended_unresolved", severity: "action", message: "The fixed term has ended and no rule for this jurisdiction is recorded. Record a renewal, continuation or end.", dueOn: null });
  }
  if (s.state === "notice_given") {
    out.push({ tenancyId: t.id, kind: "notice_period_running", severity: "info", message: `Notice given by the ${s.givenBy}; the tenancy is due to end on ${s.endsOn}.`, dueOn: s.endsOn });
  }
  if (s.state !== "ended" && s.state !== "upcoming") {
    const terms = currentTerms(t, date);
    if (terms?.bond && t.bond.status === "not_recorded") {
      out.push({ tenancyId: t.id, kind: "bond_not_recorded", severity: "action", message: "The agreement states a bond, but no lodgement is recorded.", dueOn: null });
    }
    if (terms?.bond && t.bond.amount && t.bond.amount.amountMinor !== terms.bond.value.amountMinor) {
      out.push({ tenancyId: t.id, kind: "bond_amount_differs", severity: "action", message: "The recorded bond differs from the agreement.", dueOn: null });
    }
  }
  for (const o of t.obligations.filter((x) => x.lawfulnessReview === "flagged_for_review")) {
    out.push({ tenancyId: t.id, kind: "obligation_needs_review", severity: "info", message: `Clause flagged for review: ${o.summary}`, dueOn: null });
  }
  return out;
}
