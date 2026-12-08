import { describe, expect, it } from "vitest";

import { generateRentSchedule, scheduleForTenancy } from "@/modules/money";
import { tenancy as t } from "@/modules/records";

import { onboardedTenancy } from "../../support/tenancy-fixtures";

describe("rent schedule from confirmed terms", () => {
  it("prorates the first day when a weekly tenancy starts before the due weekday", () => {
    const charges = scheduleForTenancy(onboardedTenancy("nsw"), "2026-12-03");
    expect(charges[0]).toMatchObject({ periodStart: "2026-02-01", periodEnd: "2026-02-01", prorated: true, amount: { amountMinor: 9286, currency: "AUD" } });
    expect(charges[0]!.basis).toContain("weekly rent ÷ 7");
    expect(charges[1]).toMatchObject({ dueOn: "2026-02-02", periodEnd: "2026-02-08", prorated: false, amount: { amountMinor: 65000 } });
    expect(charges.slice(1).every((c) => !c.prorated && c.amount.amountMinor === 65000)).toBe(true);
    expect(charges.at(-1)!.dueOn).toBe("2026-11-30");
    expect(charges).toHaveLength(45);
  });

  it("schedules monthly rent on the agreed day with no proration when it starts on that day", () => {
    const charges = scheduleForTenancy(onboardedTenancy("room"), "2026-06-30");
    expect(charges.map((c) => [c.dueOn, c.amount.amountMinor, c.prorated])).toEqual([
      ["2026-03-01", 72000, false],
      ["2026-04-01", 72000, false],
      ["2026-05-01", 72000, false],
      ["2026-06-01", 72000, false],
    ]);
  });

  it("clamps a day-31 due date in short months", () => {
    const rent: t.RentTerms = { amount: { amountMinor: 300000, currency: "AUD" }, frequency: "monthly", dueDay: 31 };
    const charges = generateRentSchedule({ tenancyId: "x", segments: [{ from: "2026-01-31", to: null, rent }], chargeUntil: null, through: "2026-04-30" });
    expect(charges.map((c) => c.dueOn)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  });

  it("stops at the fixed-term end with a prorated last period where no continuation rule is recorded", () => {
    const rent: t.RentTerms = { amount: { amountMinor: 70000, currency: "EUR" }, frequency: "weekly", dueDay: "monday" };
    const charges = generateRentSchedule({ tenancyId: "x", segments: [{ from: "2026-01-05", to: null, rent }], chargeUntil: "2026-01-21", through: "2026-03-01" });
    expect(charges.map((c) => [c.periodStart, c.periodEnd, c.amount.amountMinor])).toEqual([
      ["2026-01-05", "2026-01-11", 70000],
      ["2026-01-12", "2026-01-18", 70000],
      ["2026-01-19", "2026-01-21", 30000],
    ]);
  });

  it("applies a confirmed rent change from its effective date", () => {
    const ten = onboardedTenancy("nsw");
    const v1 = ten.versions[0]!.terms;
    const raised = { ...v1, rent: { ...v1.rent, value: { ...v1.rent.value, amount: { amountMinor: 68000, currency: "AUD" } } } };
    const renewed = t.renewTenancy(ten, { versionId: "v2", terms: raised, effectiveFrom: "2026-11-02", sourceDocumentId: "doc-var" });
    const charges = scheduleForTenancy(renewed, "2026-11-30");
    expect(charges.find((c) => c.dueOn === "2026-10-26")?.amount.amountMinor).toBe(65000);
    expect(charges.find((c) => c.dueOn === "2026-11-02")?.amount.amountMinor).toBe(68000);
  });

  it("stops charging at the end of a notice period", () => {
    const notice = t.recordTerminationNotice(onboardedTenancy("nsw"), { on: "2026-11-01", givenBy: "tenant", endsOn: "2026-12-10", evidence: [] });
    if (!notice.ok) throw new Error("setup");
    const charges = scheduleForTenancy(notice.tenancy, "2027-03-01");
    expect(charges.at(-1)).toMatchObject({ periodStart: "2026-12-07", periodEnd: "2026-12-10", prorated: true });
  });
});

describe("rent stops at the notice in force (audit L10)", () => {
  const withNotices = (notices: { on: string; endsOn: string; active: boolean; withdrawnOn?: string }[]) => {
    const base = onboardedTenancy("nsw");
    const events: t.LifecycleEvent[] = [...base.events];
    for (const n of notices) {
      events.push({ kind: "termination_notice", on: n.on, givenBy: "tenant", endsOn: n.endsOn, evidence: [], active: n.active });
      if (n.withdrawnOn) events.push({ kind: "notice_withdrawn", on: n.withdrawnOn });
    }
    events.sort((a, b) => a.on.localeCompare(b.on));
    return { ...base, events };
  };

  it("a backdated active notice still stops rent after a later-dated withdrawal of another", () => {
    // Notice A withdrawn on 20 Mar; notice B recorded afterwards but dated 10 Mar.
    const rec = withNotices([
      { on: "2026-03-01", endsOn: "2026-04-30", active: false, withdrawnOn: "2026-03-20" },
      { on: "2026-03-10", endsOn: "2026-05-31", active: true },
    ]);
    const last = scheduleForTenancy(rec, "2027-03-01").at(-1)!;
    expect(last.periodEnd <= "2026-05-31").toBe(true);
    expect(t.tenancyStateAt(rec, "2026-04-01")).toMatchObject({ state: "notice_given", endsOn: "2026-05-31" });
  });

  it("a withdrawn notice never stops rent, whatever its dates", () => {
    const rec = withNotices([{ on: "2026-03-10", endsOn: "2026-05-31", active: false, withdrawnOn: "2026-03-05" }]);
    const last = scheduleForTenancy(rec, "2027-03-01").at(-1)!;
    expect(last.periodEnd > "2026-05-31").toBe(true);
  });
});
