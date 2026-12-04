/** Calendar helpers on local YYYY-MM-DD dates (no time zones involved). */

const DAY = 86_400_000;
const toTime = (d: string) => Date.parse(`${d}T00:00:00Z`);
const fromTime = (t: number) => new Date(t).toISOString().slice(0, 10);

export function addDays(d: string, n: number): string {
  return fromTime(toTime(d) + n * DAY);
}

export function daysInclusive(from: string, to: string): number {
  return Math.round((toTime(to) - toTime(from)) / DAY) + 1;
}

export const WEEKDAY_INDEX = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 } as const;

export function weekdayOf(d: string): number {
  return new Date(toTime(d)).getUTCDay();
}

/** First date on or after `d` that falls on `weekday`. */
export function nextWeekday(d: string, weekday: number): string {
  return addDays(d, (weekday - weekdayOf(d) + 7) % 7);
}

function daysInMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

/** The given day of a month, clamped to the month's last day (31 → 28/29/30). */
export function dayOfMonth(year: number, month0: number, day: number): string {
  return fromTime(Date.UTC(year, month0, Math.min(day, daysInMonth(year, month0))));
}

/** First date on or after `d` whose day-of-month is `day` (clamped in short months). */
export function nextMonthDay(d: string, day: number): string {
  const t = new Date(toTime(d));
  const candidate = dayOfMonth(t.getUTCFullYear(), t.getUTCMonth(), day);
  return candidate >= d ? candidate : dayOfMonth(t.getUTCFullYear(), t.getUTCMonth() + 1, day);
}

/** Same day-of-month one month later (anchored to the original day, clamped). */
export function addMonthAnchored(d: string, anchorDay: number): string {
  const t = new Date(toTime(d));
  return dayOfMonth(t.getUTCFullYear(), t.getUTCMonth() + 1, anchorDay);
}
