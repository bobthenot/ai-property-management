import type { LeaseRulesV1 } from "../../integrations/contracts/lease-rules.js";

/**
 * Move-out dates, in code. The model never does date maths: code reads the
 * date the tenant asked for and the lease's notice period, and works out the
 * earliest date the notice allows.
 *
 * Dates are plain calendar days ("2027-03-30") in the property's time zone.
 */

export type Day = string; // YYYY-MM-DD

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, enero: 1, feb: 2, february: 2, febrero: 2, mar: 3, march: 3, marzo: 3, apr: 4, april: 4, abril: 4,
  may: 5, mayo: 5, jun: 6, june: 6, junio: 6, jul: 7, july: 7, julio: 7, aug: 8, august: 8, agosto: 8,
  sep: 9, sept: 9, september: 9, septiembre: 9, setiembre: 9, oct: 10, october: 10, octubre: 10,
  nov: 11, november: 11, noviembre: 11, dec: 12, december: 12, diciembre: 12,
};
const MONTH_WORDS = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

/** Today's date where the property is. */
export function todayIn(timeZone: string, now: Date = new Date()): Day {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function ymd(y: number, m: number, d: number): Day | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}

function lastDay(y: number, m: number): Day {
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function addDays(day: Day, n: number): Day {
  const t = new Date(`${day}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export function addMonths(day: Day, n: number): Day {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const ty = target.getUTCFullYear();
  const tm = target.getUTCMonth() + 1;
  const last = Number(lastDay(ty, tm).slice(8));
  return ymd(ty, tm, Math.min(d, last))!;
}

/** The next date on or after today with this month and day (this year or next). */
function nextOccurrence(today: Day, month: number, day: number | "end"): Day | null {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const c = day === "end" ? lastDay(y, month) : ymd(y, month, day);
    if (c && c >= today) return c;
  }
  return null;
}

/**
 * The date in a tenant's text, or null if there isn't a clear one.
 * monthFirst: read 3/4 as March 4 (US); otherwise as 3 April.
 */
export function parseDay(text: string, today: Day, monthFirst = false): Day | null {
  const t = text.toLowerCase();
  let m = /\b(20\d\d)-(\d\d)-(\d\d)\b/.exec(t);
  if (m) return ymd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/.exec(t);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const [month, day] = monthFirst ? [a, b] : [b, a];
    if (m[3]) {
      const y = Number(m[3].length === 2 ? `20${m[3]}` : m[3]);
      return ymd(y, month, day);
    }
    return month >= 1 && month <= 12 ? nextOccurrence(today, month, day) : null;
  }
  m = new RegExp(`\\b(?:end of|the end of|finales de|fin de|final de)\\s+(${MONTH_WORDS})\\b`).exec(t);
  if (m) return nextOccurrence(today, MONTHS[m[1]!]!, "end");
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+|de\\s+)?(${MONTH_WORDS})\\b(?:\\s+(?:de\\s+)?(20\\d\\d))?`).exec(t);
  if (m) {
    const month = MONTHS[m[2]!]!;
    return m[3] ? ymd(Number(m[3]), month, Number(m[1])) : nextOccurrence(today, month, Number(m[1]));
  }
  m = new RegExp(`\\b(${MONTH_WORDS})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(20\\d\\d))?`).exec(t);
  if (m) {
    const month = MONTHS[m[1]!]!;
    return m[3] ? ymd(Number(m[3]), month, Number(m[2])) : nextOccurrence(today, month, Number(m[2]));
  }
  m = /\b(?:in|en|dentro de)\s+(\d{1,2}|two|three|four|six|dos|tres|cuatro|seis)\s+(days?|weeks?|months?|d[ií]as|semanas|meses)\b/.exec(t);
  if (m) {
    const words: Record<string, number> = { two: 2, three: 3, four: 4, six: 6, dos: 2, tres: 3, cuatro: 4, seis: 6 };
    const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : words[m[1]!]!;
    const unit = m[2]!;
    if (/^(day|d[ií]a)/.test(unit)) return addDays(today, n);
    if (/^(week|semana)/.test(unit)) return addDays(today, n * 7);
    return addMonths(today, n);
  }
  if (/\b(?:end of (?:next|the next) month|finales del mes que viene|final del pr[oó]ximo mes)\b/.test(t)) {
    const next = addMonths(`${today.slice(0, 8)}01`, 1);
    return lastDay(Number(next.slice(0, 4)), Number(next.slice(5, 7)));
  }
  if (/\b(?:end of (?:this|the) month|finales de (?:este|mes))\b/.test(t)) return lastDay(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
  return null;
}

export interface NoticePeriod {
  days?: number;
  months?: number;
  /** "21 days" / "1 month". */
  label: string;
  source: "lease" | "unknown";
  ruleId?: string;
}

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, six: 6, seven: 7, eight: 8, ten: 10, fourteen: 14, fifteen: 15, twenty: 20, "twenty-one": 21, thirty: 30, sixty: 60, ninety: 90, un: 1, una: 1, dos: 2, tres: 3, quince: 15, treinta: 30 };
const PERIOD_RE = /\b(\d{1,3}|one|two|three|four|six|seven|eight|ten|fourteen|fifteen|twenty-one|twenty|thirty|sixty|ninety|un|una|dos|tres|quince|treinta)\s*(?:\(\d{1,3}\)\s*)?(days?|weeks?|months?|d[ií]as|semanas|mes(?:es)?)(?:'|’)?s?\b/gi;

/**
 * The notice a tenant must give to leave, from the lease's verified rules on
 * moving out. The longest period named wins. Unknown if no verified rule
 * names one: the agent then promises nothing about dates.
 */
export function moveOutNotice(rules: LeaseRulesV1 | undefined): NoticePeriod {
  let best: { days: number; months?: number; label: string; ruleId: string } | null = null;
  for (const r of rules?.rules ?? []) {
    if (r.verificationStatus !== "verified" || r.topic !== "move_out_and_notice") continue;
    if (!/\b(notice|preaviso|aviso)\b/i.test(r.statement)) continue;
    for (const m of r.statement.matchAll(PERIOD_RE)) {
      const raw = m[1]!.toLowerCase();
      const n = /^\d+$/.test(raw) ? Number(raw) : WORDS[raw];
      if (!n) continue;
      const unit = m[2]!.toLowerCase();
      const isMonth = /^mes|^month/.test(unit);
      const days = isMonth ? n * 30 : /^week|^semana/.test(unit) ? n * 7 : n;
      if (days <= 0 || days > 400) continue;
      if (!best || days > best.days) {
        best = {
          days,
          ...(isMonth ? { months: n } : {}),
          label: isMonth ? `${n} month${n > 1 ? "s" : ""}` : `${/^week|^semana/.test(unit) ? n * 7 : n} days`,
          ruleId: r.id,
        };
      }
    }
  }
  if (!best) return { label: "", source: "unknown" };
  return best.months !== undefined
    ? { months: best.months, label: best.label, source: "lease", ruleId: best.ruleId }
    : { days: best.days, label: best.label, source: "lease", ruleId: best.ruleId };
}

/** The earliest last day if notice is given today, or null when the notice period is unknown. */
export function earliestMoveOut(today: Day, notice: NoticePeriod): Day | null {
  if (notice.source !== "lease") return null;
  if (notice.months !== undefined) return addMonths(today, notice.months);
  return addDays(today, notice.days ?? 0);
}

/** "Tue 30 March" / "mar 30 de marzo". */
export function formatDay(day: Day, language: "en" | "es" = "en"): string {
  return new Intl.DateTimeFormat(language === "es" ? "es-ES" : "en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "long" }).format(
    new Date(`${day}T12:00:00Z`),
  );
}
