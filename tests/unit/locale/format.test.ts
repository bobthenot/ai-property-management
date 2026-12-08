import { describe, expect, it } from "vitest";

import {
  countryDefaults,
  datePatternHint,
  FALLBACK_LOCALE,
  formatDate,
  formatMoney,
  isSupportedLocale,
  knownCountryCodes,
  localeFor,
  propertyFormatter,
  singleTimezoneFor,
  workspaceFormatter,
} from "@/modules/locale";

// Intl uses no-break and narrow no-break spaces; compare with plain spaces.
const plain = (s: string) => s.replace(/[  ]/g, " ");

describe("country defaults", () => {
  it("covers every entry with a real currency and a locale Intl can format", () => {
    const currencies = new Set(Intl.supportedValuesOf("currency"));
    const codes = knownCountryCodes();
    expect(codes.length).toBeGreaterThan(200);
    for (const cc of codes) {
      const d = countryDefaults(cc)!;
      expect(currencies.has(d.currency), `${cc} ${d.currency}`).toBe(true);
      expect(isSupportedLocale(d.locale), `${cc} ${d.locale}`).toBe(true);
    }
  });

  it.each([
    ["ES", "EUR", "es-ES"],
    ["AU", "AUD", "en-AU"],
    ["US", "USD", "en-US"],
    ["GB", "GBP", "en-GB"],
    ["DE", "EUR", "de-DE"],
    ["JP", "JPY", "ja-JP"],
    ["BG", "EUR", "bg-BG"], // euro since 1 January 2026
    ["HR", "EUR", "hr-HR"],
  ])("%s uses %s and %s", (cc, currency, locale) => {
    expect(countryDefaults(cc)).toEqual({ countryCode: cc, currency, locale });
    expect(countryDefaults(cc.toLowerCase())?.currency).toBe(currency);
  });

  it("is null for unknown or missing countries", () => {
    expect(countryDefaults("ZZ")).toBeNull();
    expect(countryDefaults(null)).toBeNull();
  });

  it("gives a time zone only where the country has exactly one", () => {
    expect(singleTimezoneFor("FR")).toBe("Europe/Paris");
    expect(singleTimezoneFor("DE")).toBeNull(); // Berlin and Busingen: resolved from the location instead
    expect(singleTimezoneFor("GB")).toBe("Europe/London");
    expect(singleTimezoneFor("ES")).toBeNull(); // mainland, Ceuta, Canaries
    expect(singleTimezoneFor("AU")).toBeNull();
    expect(singleTimezoneFor("US")).toBeNull();
  });
});

describe("formatting", () => {
  it("writes money the way the property's country does", () => {
    expect(plain(formatMoney(123450, "EUR", "es-ES"))).toBe("1234,50 €");
    expect(plain(formatMoney(12345000, "EUR", "es-ES"))).toBe("123.450,00 €");
    expect(formatMoney(123450, "USD", "en-US")).toBe("$1,234.50");
    expect(formatMoney(123450, "AUD", "en-AU")).toBe("$1,234.50");
    expect(plain(formatMoney(123450, "EUR", "de-DE"))).toBe("1.234,50 €");
    expect(formatMoney(123450, "AUD")).toBe(formatMoney(123450, "AUD", FALLBACK_LOCALE));
  });

  it("writes calendar dates in local order without shifting the day", () => {
    expect(formatDate("2026-11-22", "es-ES", { style: "short" })).toBe("22/11/26");
    expect(formatDate("2026-11-22", "en-US", { style: "short" })).toBe("11/22/26");
    expect(formatDate("2026-11-22", "en-AU", { style: "short" })).toBe("22/11/26");
    expect(formatDate("2026-01-01", "en-US")).toBe("Jan 1, 2026");
    expect(formatDate("2026-12-07", "es-ES")).toBe("7 dic 2026");
  });

  it("shows instants in the property's time zone", () => {
    // 23:30 UTC on 6 Dec is already 7 Dec in Sydney.
    expect(formatDate("2026-12-06T23:30:00Z", "en-AU", { timezone: "Australia/Sydney" })).toBe("7 Dec 2026");
    expect(formatDate("2026-12-06T23:30:00Z", "en-US", { timezone: "America/Los_Angeles" })).toBe("Dec 6, 2026");
    expect(formatDate("not a date", "en-US")).toBe("not a date");
  });

  it("describes the date pattern for field hints", () => {
    expect(datePatternHint("es-ES")).toBe("DD/MM/YYYY");
    expect(datePatternHint("en-US")).toBe("MM/DD/YYYY");
    expect(datePatternHint("de-DE")).toBe("DD.MM.YYYY");
  });
});

describe("localeFor", () => {
  it("prefers the stored locale, then the country, then the jurisdiction's country", () => {
    expect(localeFor({ locale: "en-ES", countryCode: "ES" })).toBe("en-ES");
    expect(localeFor({ locale: null, countryCode: "ES" })).toBe("es-ES");
    expect(localeFor({ locale: null, countryCode: null, jurisdictionCode: "US-CA" })).toBe("en-US");
    expect(localeFor({ jurisdictionCode: "XX-1" })).toBe(FALLBACK_LOCALE);
    expect(localeFor(null)).toBe(FALLBACK_LOCALE);
  });

  it("ignores a stored value that is not a usable locale", () => {
    expect(localeFor({ locale: "nonsense", countryCode: "FR" })).toBe("fr-FR");
  });
});

describe("formatters", () => {
  it("binds one property's locale and time zone", () => {
    const f = propertyFormatter({ locale: null, countryCode: "ES", timezone: "Europe/Madrid" });
    expect(f.locale).toBe("es-ES");
    expect(plain(f.money(65000, "EUR"))).toBe("650,00 €");
    expect(f.date("2026-12-07")).toBe("7 dic 2026");
  });

  it("formats a workspace's money by the locale of the properties holding that currency", () => {
    const w = workspaceFormatter([
      { id: "a", currency: "EUR", countryCode: "ES", locale: null },
      { id: "b", currency: "USD", countryCode: "US", locale: null },
    ]);
    expect(plain(w.money(123450, "EUR"))).toBe("1234,50 €");
    expect(w.money(123450, "USD")).toBe("$1,234.50");
    expect(w.date("2026-12-07", "b")).toBe("Dec 7, 2026");
    expect(w.date("2026-12-07")).toBe("7 dic 2026"); // first property
    expect(w.forProperty("b").locale).toBe("en-US");
  });

  it("falls back to the platform default with no properties", () => {
    const w = workspaceFormatter([]);
    expect(w.locale).toBe(FALLBACK_LOCALE);
    expect(w.money(100, "AUD")).toBe("$1.00");
  });
});
