import { tenancy } from "@/modules/records";

import { WEEKDAY_INDEX, addDays, addMonthAnchored, daysInclusive, nextMonthDay, nextWeekday } from "./dates";

/**
 * Rent schedules generated ONLY from confirmed contractual terms (Priority 3).
 * A schedule is what is EXPECTED; it never says what was paid.
 *
 * Conventions (documented, configurable later; not legal advice):
 *   - rent is charged in advance, one charge per rent period, due on the
 *     agreed day; a period is from one due date to the day before the next;
 *   - a partial period at the start or end is prorated by days:
 *     weekly ÷ 7, fortnightly ÷ 14, monthly × 12 ÷ 365 per day;
 *   - amounts are integer minor units, rounded half up once per charge.
 */

export interface RentSegment {
  from: string;
  /** Inclusive end of this rent version; null when it continues. */
  to: string | null;
  rent: tenancy.RentTerms;
}

export interface RentCharge {
  id: string;
  tenancyId: string;
  periodStart: string;
  periodEnd: string;
  dueOn: string;
  amount: tenancy.Money;
  prorated: boolean;
  basis: string;
}

function dailyBasis(rent: tenancy.RentTerms): { perDay: number; label: string } {
  const a = rent.amount.amountMinor;
  switch (rent.frequency) {
    case "weekly":
      return { perDay: a / 7, label: "weekly rent ÷ 7 per day" };
    case "fortnightly":
      return { perDay: a / 14, label: "fortnightly rent ÷ 14 per day" };
    case "monthly":
      return { perDay: (a * 12) / 365, label: "monthly rent × 12 ÷ 365 per day" };
  }
}

function firstDueOnOrAfter(date: string, rent: tenancy.RentTerms): string {
  return typeof rent.dueDay === "number" ? nextMonthDay(date, rent.dueDay) : nextWeekday(date, WEEKDAY_INDEX[rent.dueDay]);
}

function nextDue(due: string, rent: tenancy.RentTerms): string {
  if (rent.frequency === "weekly") return addDays(due, 7);
  if (rent.frequency === "fortnightly") return addDays(due, 14);
  return addMonthAnchored(due, rent.dueDay as number);
}

export function generateRentSchedule(input: {
  tenancyId: string;
  segments: RentSegment[];
  /** Last day rent is charged (tenancy end), or null if open-ended. */
  chargeUntil: string | null;
  /**
   * Horizon: charges DUE on or before this date are listed. It never clips a
   * period (a charge due inside the horizon is the full charge).
   */
  through: string;
}): RentCharge[] {
  const charges: RentCharge[] = [];
  const segments = [...input.segments].sort((a, b) => a.from.localeCompare(b.from));

  for (const seg of segments) {
    // Periods are clipped only by the rent version's end and the tenancy end.
    const segEnd = [seg.to, input.chargeUntil].filter((d): d is string => d !== null).sort()[0] ?? null;
    const lastDue = segEnd !== null && segEnd < input.through ? segEnd : input.through;
    if (seg.from > lastDue) continue;
    const clip = (end: string) => (segEnd !== null && segEnd < end ? segEnd : end);
    const { perDay, label } = dailyBasis(seg.rent);
    const charge = (periodStart: string, periodEnd: string, fullPeriodEnd: string) => {
      const prorated = periodEnd !== fullPeriodEnd;
      const amountMinor = prorated ? Math.round(perDay * daysInclusive(periodStart, periodEnd)) : seg.rent.amount.amountMinor;
      if (amountMinor <= 0) return;
      charges.push({
        id: `${input.tenancyId}:${periodStart}`,
        tenancyId: input.tenancyId,
        periodStart,
        periodEnd,
        dueOn: periodStart,
        amount: { amountMinor, currency: seg.rent.amount.currency },
        prorated,
        basis: prorated ? `Prorated ${daysInclusive(periodStart, periodEnd)} days (${label})` : `Full ${seg.rent.frequency} rent`,
      });
    };

    let due = firstDueOnOrAfter(seg.from, seg.rent);
    if (seg.from < due) {
      const stubEnd = addDays(due, -1);
      charge(seg.from, clip(stubEnd), "__stub__");
    }
    while (due <= lastDue) {
      const next = nextDue(due, seg.rent);
      const fullEnd = addDays(next, -1);
      charge(due, clip(fullEnd), fullEnd);
      due = next;
    }
  }
  return charges;
}

/** Rent segments from a tenancy's confirmed versions (renewals and rent changes split the schedule). */
export function rentSegmentsFromTenancy(t: tenancy.TenancyRecord): RentSegment[] {
  const versions = [...t.versions].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.versionNo - b.versionNo);
  return versions.map((v, i) => ({
    from: v.effectiveFrom,
    to: versions[i + 1] ? addDays(versions[i + 1]!.effectiveFrom, -1) : null,
    rent: v.terms.rent.value,
  }));
}

/**
 * Last day rent is charged: the recorded end or notice end date; for a
 * fixed term, its end date unless the (draft) jurisdiction profile continues
 * it periodically; otherwise open-ended.
 */
export function chargeUntilFor(t: tenancy.TenancyRecord): string | null {
  const ended = t.events.find((e) => e.kind === "ended");
  if (ended) return ended.on;
  const notices = t.events.filter((e) => e.kind === "termination_notice");
  if (notices.length && notices.every((n) => n.active !== undefined)) {
    // Stored notices say which one is in force (at most one is active), so a
    // backdated notice or withdrawal date can never pick the wrong one (audit L10).
    const active = notices.find((n) => n.active);
    if (active) return active.endsOn;
  } else {
    const notice = [...t.events].reverse().find((e) => e.kind === "termination_notice" || e.kind === "notice_withdrawn");
    if (notice?.kind === "termination_notice") return notice.endsOn;
  }
  const latest = [...t.versions].sort((a, b) => b.versionNo - a.versionNo)[0];
  if (!latest) return null;
  const terms = latest.terms;
  if (terms.termType.value === "periodic") return null;
  return tenancy.profileFor(t.jurisdictionCode).afterFixedTermEnds === "continues_periodic" ? null : terms.endOn!.value;
}

export function scheduleForTenancy(t: tenancy.TenancyRecord, through: string): RentCharge[] {
  return generateRentSchedule({ tenancyId: t.id, segments: rentSegmentsFromTenancy(t), chargeUntil: chargeUntilFor(t), through });
}
