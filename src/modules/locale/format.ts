import { countryDefaults } from "./countries";

/**
 * One place that formats money and dates for a property (TRI-008). The
 * property's locale decides the style: es-ES shows "1234,50 €" and
 * "7 dic 2026", en-US shows "$1,234.50" and "Dec 7, 2026".
 */

/** Used only when nothing is known about a property (the platform's original default). */
export const FALLBACK_LOCALE = "en-AU";

/** BCP 47 tag such as "es-ES", "en-US" or "zh-Hant-HK". */
export const LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/;

export function isSupportedLocale(locale: string): boolean {
  if (!LOCALE_PATTERN.test(locale)) return false;
  try {
    return Intl.NumberFormat.supportedLocalesOf([locale]).length === 1;
  } catch {
    return false;
  }
}

export interface LocaleSource {
  locale?: string | null;
  countryCode?: string | null;
  jurisdictionCode?: string | null;
}

/**
 * The locale to format a property's values with: the one stored on the
 * property (chosen from its address, or overridden by the owner), else the
 * default for its country, else the country part of its jurisdiction code.
 */
export function localeFor(p: LocaleSource | null | undefined): string {
  if (p?.locale && isSupportedLocale(p.locale)) return p.locale;
  const country = p?.countryCode ?? p?.jurisdictionCode?.slice(0, 2) ?? null;
  return countryDefaults(country)?.locale ?? FALLBACK_LOCALE;
}

/** Integer minor units (cents) as a currency string in the given locale. */
export function formatMoney(amountMinor: number, currency: string, locale: string = FALLBACK_LOCALE): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(amountMinor / 100);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A calendar date ("2026-12-07") or an instant, as a short local date. Plain
 * dates are calendar days and never shift with time zones; instants are
 * shown in `timezone` (the property's) when given.
 */
export function formatDate(
  value: string | Date,
  locale: string = FALLBACK_LOCALE,
  opts: { timezone?: string; style?: "short" | "medium" | "long" } = {},
): string {
  const style = opts.style ?? "medium";
  if (typeof value === "string" && ISO_DATE.test(value)) {
    return new Intl.DateTimeFormat(locale, { dateStyle: style, timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
  }
  const at = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(at.getTime())) return String(value);
  return new Intl.DateTimeFormat(locale, { dateStyle: style, ...(opts.timezone ? { timeZone: opts.timezone } : {}) }).format(at);
}

/** The date pattern a locale uses, for hints next to date fields ("dd/mm/aaaa"). */
export function datePatternHint(locale: string): string {
  const parts = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).formatToParts(
    new Date(Date.UTC(2026, 10, 22)),
  );
  return parts.map((p) => (p.type === "day" ? "DD" : p.type === "month" ? "MM" : p.type === "year" ? "YYYY" : p.value)).join("");
}

/**
 * Formatters bound to one property, for pages that show its money and dates.
 */
export function propertyFormatter(p: LocaleSource & { timezone?: string | null }) {
  const locale = localeFor(p);
  return {
    locale,
    money: (amountMinor: number, currency: string) => formatMoney(amountMinor, currency, locale),
    date: (value: string | Date, style?: "short" | "medium" | "long") => formatDate(value, locale, { timezone: p.timezone ?? undefined, style }),
  };
}

/**
 * Formatters for a page that lists several properties (a workspace overview).
 * Money takes the locale of the properties that use that currency; when
 * properties disagree, the first one created wins (callers pass them in
 * creation order). Most owners hold properties in one country.
 */
export function workspaceFormatter(properties: (LocaleSource & { id?: string; currency: string; timezone?: string | null })[]) {
  const byCurrency = new Map<string, string>();
  const byProperty = new Map<string, ReturnType<typeof propertyFormatter>>();
  for (const p of properties) {
    if (!byCurrency.has(p.currency)) byCurrency.set(p.currency, localeFor(p));
    if (p.id) byProperty.set(p.id, propertyFormatter(p));
  }
  const first = properties[0] ? localeFor(properties[0]) : FALLBACK_LOCALE;
  return {
    locale: first,
    money: (amountMinor: number, currency: string) => formatMoney(amountMinor, currency, byCurrency.get(currency) ?? first),
    date: (value: string | Date, propertyId?: string | null) =>
      (propertyId && byProperty.get(propertyId)?.date(value)) || formatDate(value, first),
    forProperty: (propertyId: string) => byProperty.get(propertyId) ?? propertyFormatter({}),
  };
}

export type PropertyFormatter = ReturnType<typeof propertyFormatter>;
export type WorkspaceFormatter = ReturnType<typeof workspaceFormatter>;
