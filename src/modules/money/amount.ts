/**
 * Decimal amounts typed by people or exported by banks, in English
 * ("1,234.56") or continental ("1.234,56") style, to integer minor units.
 * A value is never guessed: "1.234" could be 1.234 or 1234, so a typed
 * amount like that is refused. Used for amounts people type (TRI-006a); bank
 * file import is rebuilt around the operator's actual export (TRI-006b).
 */

/** dot: "1,234.56"; comma: "1.234,56". */
export type DecimalStyle = "dot" | "comma";

export type AmountReading =
  /** Valid in exactly one style ("650,00", "1,234.56") or in both with the same value ("650", "1 234"). */
  | { kind: "amount"; minor: number; style: DecimalStyle | null }
  /** One separator followed by exactly three digits ("1.234", "1,234"). */
  | { kind: "ambiguous"; readings: Record<DecimalStyle, number | null> }
  | { kind: "invalid" };

const AMBIGUOUS = /^\d{1,3}[.,]\d{3}$/;

/** Whole units with optional thousands groups that all use one separator. */
function wholeUnits(s: string, separators: string): number | null {
  if (/^\d+$/.test(s)) return Number(s);
  for (const sep of separators) {
    const groups = s.split(sep);
    // A grouped number never starts with a zero group ("0.123" is not 123).
    if (groups.length > 1 && /^[1-9]\d{0,2}$/.test(groups[0]!) && groups.slice(1).every((g) => /^\d{3}$/.test(g))) return Number(groups.join(""));
  }
  return null;
}

/** The unsigned body read in one style: at most one decimal separator and 1-2 decimals. */
function readAs(body: string, style: DecimalStyle): number | null {
  const decimal = style === "dot" ? "." : ",";
  const parts = body.split(decimal);
  if (parts.length > 2) return null;
  const [whole, frac] = parts as [string, string | undefined];
  if (frac !== undefined && !/^\d{1,2}$/.test(frac)) return null;
  const units = wholeUnits(whole, style === "dot" ? ", " : ". ");
  if (units === null) return null;
  const minor = units * 100 + Number((frac ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(minor) ? minor : null;
}

/**
 * Reads one amount. Strips surrounding spaces, "€", "$", "£", "EUR" and a
 * leading "+"; a leading "-" or surrounding parentheses mean negative.
 * Spaces inside the number are thousands separators only.
 */
export function readAmount(input: string): AmountReading {
  // \s also covers no-break and narrow no-break spaces used as thousands separators.
  let v = input.replace(/\s/g, " ").replace(/[€$£]|EUR/gi, "").trim();
  const paren = /^\((.*)\)$/.exec(v);
  if (paren) v = paren[1]!.trim();
  let negative = Boolean(paren);
  if (/^[+-]/.test(v)) {
    if (paren) return { kind: "invalid" };
    negative = v.startsWith("-");
    v = v.slice(1).trim();
  }
  // Only digits and separators, starting and ending with a digit.
  if (!/^\d([\d., ]*\d)?$/.test(v)) return { kind: "invalid" };
  const sign = (n: number | null) => (n === null ? null : negative ? -n : n);
  const readings = { dot: sign(readAs(v, "dot")), comma: sign(readAs(v, "comma")) };
  if (AMBIGUOUS.test(v)) return { kind: "ambiguous", readings };
  if (readings.dot !== null && readings.comma !== null) {
    // Both readings agree here: no decimal separator, at most space groups.
    return readings.dot === readings.comma ? { kind: "amount", minor: readings.dot, style: null } : { kind: "ambiguous", readings };
  }
  if (readings.dot !== null) return { kind: "amount", minor: readings.dot, style: "dot" };
  if (readings.comma !== null) return { kind: "amount", minor: readings.comma, style: "comma" };
  return { kind: "invalid" };
}

/** A money field typed by a person: positive, unambiguous, in either style. */
export function parseMoneyInput(s: string): { ok: true; minor: number } | { ok: false; reason: "invalid" | "ambiguous" } {
  const r = readAmount(s);
  if (r.kind === "ambiguous") return { ok: false, reason: "ambiguous" };
  if (r.kind === "invalid" || r.minor <= 0) return { ok: false, reason: "invalid" };
  return { ok: true, minor: r.minor };
}
