/**
 * Inclusive local-date ranges (YYYY-MM-DD). ISO dates compare correctly as
 * strings, so no time zone conversion is ever involved.
 */
export interface DateRange {
  from: string | null;
  to: string | null;
}

export function isValidRange(r: DateRange): boolean {
  return r.from === null || r.to === null || r.from <= r.to;
}

export function contains(r: DateRange, date: string): boolean {
  return (r.from === null || r.from <= date) && (r.to === null || date <= r.to);
}

export function overlaps(a: DateRange, b: DateRange): boolean {
  const startsBeforeBEnds = a.from === null || b.to === null || a.from <= b.to;
  const bStartsBeforeAEnds = b.from === null || a.to === null || b.from <= a.to;
  return startsBeforeBEnds && bStartsBeforeAEnds;
}

/**
 * True when `inner` lies within `outer`. An open inner end ("until further
 * notice") is bounded by the outer period, so it never counts as outside it.
 */
export function within(inner: DateRange, outer: DateRange): boolean {
  const startOk = outer.from === null || (inner.from !== null && inner.from >= outer.from);
  const endOk = outer.to === null || inner.to === null || inner.to <= outer.to;
  return startOk && endOk;
}

/** The day before an ISO date, for closing a period when a new one starts. */
export function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Every boundary date where the set of active ranges can change. */
export function boundaryDates(ranges: DateRange[]): string[] {
  const dates = new Set<string>();
  for (const r of ranges) if (r.from) dates.add(r.from);
  return [...dates].sort();
}
