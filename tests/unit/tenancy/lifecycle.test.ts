import { describe, expect, it } from "vitest";

import { tenancy as t } from "@/modules/records";

const NOW = "2026-12-03T09:00:00Z";
function nswTenancy(jurisdictionCode = "AU-NSW") {
  const c = t.compileTerms(t.confirmAllFound(t.buildReview({ documentId: "doc", extractedAt: NOW, terms: t.nswLeaseExtraction() })), NOW);
  if (!c.ok) throw new Error("setup");
  return t.establishTenancy({
    id: "ten-1",
    propertyId: "prop-1",
    jurisdictionCode,
    versionId: "v1",
    terms: c.terms,
    sourceDocumentId: "doc",
    participants: [{ partyId: "p1", name: "Riley Chen (fictional)", role: "leaseholder" }],
    establishedOn: "2026-12-03",
  });
}

describe("tenancy states", () => {
  it("moves from upcoming to fixed term", () => {
    const ten = nswTenancy();
    expect(t.tenancyStateAt(ten, "2026-01-15")).toMatchObject({ state: "upcoming" });
    expect(t.tenancyStateAt(ten, "2026-12-03")).toEqual({ state: "fixed_term", endsOn: "2027-01-31", daysRemaining: 59 });
  });

  it("continues periodically after a NSW fixed term, citing the draft rule version", () => {
    expect(t.tenancyStateAt(nswTenancy(), "2027-03-01")).toEqual({ state: "periodic", since: "2027-01-31", basis: "after_fixed_term", ruleVersion: "2026-12-03.draft" });
  });

  it("does not guess where no jurisdiction rule is recorded", () => {
    expect(t.tenancyStateAt(nswTenancy("ES-MD"), "2027-03-01")).toEqual({ state: "fixed_term_ended_unresolved", endedOn: "2027-01-31" });
  });

  it("records notice, withdrawal and the end", () => {
    const notice = t.recordTerminationNotice(nswTenancy(), { on: "2026-12-10", givenBy: "tenant", endsOn: "2027-01-31", evidence: [] });
    if (!notice.ok) throw new Error(notice.error);
    expect(t.tenancyStateAt(notice.tenancy, "2026-12-20")).toEqual({ state: "notice_given", endsOn: "2027-01-31", givenBy: "tenant" });
    expect(t.tenancyStateAt(notice.tenancy, "2027-02-01")).toEqual({ state: "ended", on: "2027-01-31" });
    const withdrawn = { ...notice.tenancy, events: [...notice.tenancy.events, { kind: "notice_withdrawn" as const, on: "2026-12-15" }] };
    expect(t.tenancyStateAt(withdrawn, "2026-12-20").state).toBe("fixed_term");
    expect(t.recordTerminationNotice(nswTenancy(), { on: "2026-12-10", givenBy: "tenant", endsOn: "2026-12-01", evidence: [] })).toMatchObject({ ok: false, error: "ends_before_notice" });
  });

  it("keeps earlier versions when an agreement is renewed", () => {
    const ten = nswTenancy();
    const renewedTerms = { ...ten.versions[0]!.terms, startOn: { ...ten.versions[0]!.terms.startOn, value: "2027-02-01" }, endOn: { ...ten.versions[0]!.terms.endOn!, value: "2028-01-31" } };
    const renewed = t.renewTenancy(ten, { versionId: "v2", terms: renewedTerms, effectiveFrom: "2027-02-01", sourceDocumentId: "doc-2" });
    expect(renewed.versions.map((v) => [v.versionNo, v.status])).toEqual([[1, "superseded"], [2, "verified"]]);
    expect(t.versionAt(renewed, "2026-12-03")?.id).toBe("v1");
    expect(t.tenancyStateAt(renewed, "2027-06-01")).toMatchObject({ state: "fixed_term", endsOn: "2028-01-31" });
  });
});

describe("attention items", () => {
  it("flags an expiring fixed term and an unrecorded bond, and clears the bond item once lodged", () => {
    const ten = nswTenancy();
    expect(t.tenancyAttention(ten, "2026-12-03").map((a) => a.kind)).toEqual(["fixed_term_ending", "bond_not_recorded"]);
    const lodged = t.recordBondLodgement(ten, { reference: "SYN-0001", lodgedOn: "2026-02-03", amount: { amountMinor: 260000, currency: "AUD" }, evidence: [] });
    expect(t.tenancyAttention(lodged, "2026-12-03").map((a) => a.kind)).toEqual(["fixed_term_ending"]);
    const wrong = t.recordBondLodgement(ten, { reference: "SYN-0002", lodgedOn: "2026-02-03", amount: { amountMinor: 200000, currency: "AUD" }, evidence: [] });
    expect(t.tenancyAttention(wrong, "2026-12-03").map((a) => a.kind)).toContain("bond_amount_differs");
  });
});
