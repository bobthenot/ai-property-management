import { describe, expect, it } from "vitest";

import { occupancy } from "@/modules/records";

const {
  FIXTURE_REFERENCE_DATE: TODAY,
  amendAgreement,
  assetsForTenancyAt,
  assignSpace,
  coLivingFixture,
  effectiveRightsAt,
  hasErrors,
  moveOccupant,
  occupancyModelSchema,
  occupancyTimeline,
  occupantsAt,
  peopleConnectedToSpace,
  proposeSpaceRight,
  rightsForSpaceAt,
  sequentialIds,
  spaceSummariesAt,
  tenancyPhase,
  validateOccupancy,
  verifySpaceRight,
  addParticipant,
} = occupancy;

describe("co-living fixture (optional room-level extension)", () => {
  it("is a valid model with no issues", () => {
    const model = coLivingFixture();
    expect(occupancyModelSchema.safeParse(model).success).toBe(true);
    expect(validateOccupancy(model)).toEqual([]);
  });

  it("holds several concurrent agreements in one property, plus past, future and draft ones", () => {
    const phases = Object.fromEntries(coLivingFixture().tenancies.map((t) => [t.id, tenancyPhase(t, TODAY)]));
    expect(phases).toEqual({ "ten-a": "current", "ten-b": "current", "ten-c": "past", "ten-d": "upcoming", "ten-e": "draft" });
  });
});

describe("rights versus occupancy", () => {
  it("allows overlapping shared rights to a communal kitchen", () => {
    const tenancies = rightsForSpaceAt(coLivingFixture(), "sp-kitchen", TODAY).map((r) => r.tenancyId).sort();
    expect(tenancies).toEqual(["ten-a", "ten-b"]);
  });

  it("refuses a second verified exclusive right to an already let bedroom", () => {
    const ids = sequentialIds();
    const proposed = proposeSpaceRight(
      coLivingFixture(),
      { tenancyId: "ten-b", spaceId: "sp-bed-1", rightKind: "exclusive", effectiveFrom: "2026-06-01", effectiveTo: "2026-12-31", sourceEvidenceId: "ev-x" },
      ids,
    );
    expect(proposed.ok).toBe(true); // a proposal is only a warning
    if (!proposed.ok) return;
    expect(proposed.warnings.map((w) => w.code)).toContain("unverified_exclusive_conflict");
    const verified = verifySpaceRight(proposed.model, "gen-1", { confirmedByOwner: true });
    expect(verified.ok).toBe(false);
    if (!verified.ok) expect(verified.issues[0]?.code).toBe("exclusive_right_overlap");
  });

  it("never counts an unverified right from an unreviewed document", () => {
    const model = coLivingFixture();
    expect(rightsForSpaceAt(model, "sp-bed-4", "2027-02-01")).toEqual([]);
    expect(rightsForSpaceAt(model, "sp-bed-4", "2027-02-01", { includeUnverified: true })).toHaveLength(1);
  });

  it("requires evidence and owner confirmation to verify a right", () => {
    const ids = sequentialIds();
    const noEvidence = proposeSpaceRight(coLivingFixture(), { tenancyId: "ten-a", spaceId: "sp-bath", rightKind: "shared", effectiveFrom: "2026-09-01" }, ids);
    if (!noEvidence.ok) throw new Error("setup");
    expect(verifySpaceRight(noEvidence.model, "gen-1", { confirmedByOwner: true })).toMatchObject({ ok: false, code: "evidence_required" });
    const withEvidence = proposeSpaceRight(coLivingFixture(), { tenancyId: "ten-a", spaceId: "sp-bath", rightKind: "shared", effectiveFrom: "2026-09-01", effectiveTo: "2027-01-31", sourceEvidenceId: "ev-y" }, sequentialIds("x"));
    if (!withEvidence.ok) throw new Error("setup");
    expect(verifySpaceRight(withEvidence.model, "x-1", { confirmedByOwner: false })).toMatchObject({ ok: false, code: "confirmation_required" });
    expect(verifySpaceRight(withEvidence.model, "x-1", { confirmedByOwner: true }).ok).toBe(true);
  });

  it("warns, without blocking, when actual occupancy differs from rights", () => {
    const moved = moveOccupant(coLivingFixture(), "oa-a", "sp-bed-4", "2026-12-10", sequentialIds());
    expect(moved.ok).toBe(true);
    if (moved.ok) expect(moved.warnings.map((w) => w.code)).toContain("assignment_without_right");
  });
});

describe("joint occupancy and capacity", () => {
  it("accepts a couple sharing a room agreed for two", () => {
    expect(occupantsAt(coLivingFixture(), "sp-bed-2", TODAY).map((o) => o.participant.displayName)).toEqual([
      "Occupant B1 (fictional)",
      "Occupant B2 (fictional)",
    ]);
  });

  it("rejects a third concurrent occupant beyond the agreed capacity", () => {
    const added = addParticipant(coLivingFixture(), { tenancyId: "ten-b", partyId: "party-b3", displayName: "Occupant B3 (fictional)", role: "occupant", effectiveFrom: "2026-12-01" }, sequentialIds());
    if (!added.ok) throw new Error("setup");
    const verified = occupancy.verifyParticipant(added.model, "gen-1", { confirmedByOwner: true });
    if (!verified.ok) throw new Error("setup");
    const result = assignSpace(verified.model, { participantId: "gen-1", spaceId: "sp-bed-2", startOn: "2026-12-05" }, sequentialIds("y"));
    expect(result).toMatchObject({ ok: false, code: "rejected_by_rules" });
    if (!result.ok) expect(result.issues[0]?.code).toBe("capacity_exceeded");
  });

  it("flags, rather than forbids, joint occupancy where no capacity is recorded", () => {
    const model = { ...coLivingFixture(), capacities: [] };
    expect(validateOccupancy(model).filter((i) => i.code === "capacity_unrecorded")).toHaveLength(1);
    expect(hasErrors(validateOccupancy(model))).toBe(false);
  });

  it("does not record occupancy for an unverified participant", () => {
    const r = assignSpace(coLivingFixture(), { participantId: "pa-e", spaceId: "sp-bed-4", startOn: "2027-01-01" }, sequentialIds());
    expect(r).toMatchObject({ ok: false, code: "invalid_state" });
  });
});

describe("history, future and amendments", () => {
  it("answers occupancy for past, present and future dates", () => {
    const m = coLivingFixture();
    expect(occupantsAt(m, "sp-bed-3", "2026-05-01").map((o) => o.participant.id)).toEqual(["pa-c"]);
    expect(occupantsAt(m, "sp-bed-3", TODAY)).toEqual([]);
    expect(occupantsAt(m, "sp-bed-3", "2027-02-01").map((o) => o.participant.id)).toEqual(["pa-d"]);
  });

  it("records an amendment as a new version and preserves the old one", () => {
    const r = amendAgreement(coLivingFixture(), { tenancyId: "ten-a", title: "Second rent review", effectiveFrom: "2026-12-15", effectiveTo: "2027-01-31" }, sequentialIds());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const versions = r.model.leaseVersions.filter((l) => l.tenancyId === "ten-a").sort((a, b) => a.versionNo - b.versionNo);
    expect(versions.map((v) => [v.versionNo, v.status, v.effectiveTo])).toEqual([
      [1, "superseded", "2026-07-31"],
      [2, "superseded", "2026-12-14"],
      [3, "proposed", "2027-01-31"],
    ]);
  });

  it("rejects a participant dated outside the agreement", () => {
    const r = addParticipant(coLivingFixture(), { tenancyId: "ten-a", partyId: "p", displayName: "Early (fictional)", role: "occupant", effectiveFrom: "2025-01-01" }, sequentialIds());
    expect(r).toMatchObject({ ok: false, code: "rejected_by_rules" });
  });

  it("builds a chronological agreement timeline", () => {
    const events = occupancyTimeline(coLivingFixture(), "ten-a");
    expect(events[0]).toMatchObject({ date: "2026-02-01" });
    expect(events.map((e) => e.date)).toEqual([...events.map((e) => e.date)].sort());
    expect(events.some((e) => e.kind === "lease_version_effective" && e.label.includes("Rent review"))).toBe(true);
  });
});

describe("rooms, facilities and assets", () => {
  it("connects everyone with a current right to the shared kitchen, but not guarantors or former/incoming occupants", () => {
    const names = peopleConnectedToSpace(coLivingFixture(), "sp-kitchen", TODAY).map((p) => p.participant.displayName);
    expect(names).toEqual(["Occupant A (fictional)", "Occupant B1 (fictional)", "Occupant B2 (fictional)"]);
  });

  it("an ensuite follows its bedroom's exclusive right", () => {
    const m = coLivingFixture();
    expect(effectiveRightsAt(m, "sp-ens-1", TODAY).inheritedFrom).toBe("sp-bed-1");
    expect(peopleConnectedToSpace(m, "sp-ens-1", TODAY).map((p) => p.participant.id)).toEqual(["pa-a"]);
  });

  it("lists the assets an agreement can use", () => {
    expect(assetsForTenancyAt(coLivingFixture(), "ten-a", TODAY).map((a) => a.id).sort()).toEqual(["as-fridge", "as-oven", "as-tap-1", "as-wardrobe-1"]);
  });

  it("summarises each room's state", () => {
    const rows = Object.fromEntries(spaceSummariesAt(coLivingFixture(), TODAY).map((r) => [r.space.id, r.state]));
    expect(rows).toMatchObject({ "sp-bed-1": "full", "sp-bed-2": "full", "sp-bed-3": "vacant", "sp-bed-4": "vacant" });
  });
});
