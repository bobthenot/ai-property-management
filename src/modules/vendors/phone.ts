/**
 * Phone numbers as owners type them ("(213) 555-0100", "0412 345 678",
 * "612 34 56 78") into the international form the database stores (E.164,
 * "+12135550100"). The country is the owner's property country, so a local
 * number needs no country code.
 *
 * Calling codes and the trunk prefix ("0" dialled before a local number) for
 * the countries we expect owners in; other countries need the "+" form.
 */
const CALLING: Record<string, { code: string; trunk?: string }> = {
  US: { code: "1" }, CA: { code: "1" }, PR: { code: "1" },
  AU: { code: "61", trunk: "0" }, NZ: { code: "64", trunk: "0" }, GB: { code: "44", trunk: "0" }, IE: { code: "353", trunk: "0" },
  ES: { code: "34" }, PT: { code: "351" }, FR: { code: "33", trunk: "0" }, IT: { code: "39" }, DE: { code: "49", trunk: "0" },
  NL: { code: "31", trunk: "0" }, BE: { code: "32", trunk: "0" }, CH: { code: "41", trunk: "0" }, AT: { code: "43", trunk: "0" },
  MX: { code: "52" }, ZA: { code: "27", trunk: "0" }, SG: { code: "65" }, IN: { code: "91", trunk: "0" },
};

const E164 = /^\+[1-9]\d{6,14}$/;

/** E.164, or null when the number cannot be read for that country. */
export function toE164(raw: string, countryCode: string): string | null {
  const trimmed = raw.trim().replace(/\s*(ext\.?|x|#)\s*\d+$/i, "");
  if (!trimmed) return null;
  let digits = trimmed.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (digits.startsWith("+")) {
    const n = `+${digits.slice(1).replace(/\+/g, "")}`;
    return E164.test(n) ? n : null;
  }
  digits = digits.replace(/\+/g, "");
  const country = CALLING[countryCode.toUpperCase()];
  if (!country) return null;
  if (country.code === "1") {
    if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
    return digits.length === 10 ? `+1${digits}` : null;
  }
  // Already includes the country code without "+", e.g. "61412345678".
  if (digits.startsWith(country.code) && digits.length >= country.code.length + 8) {
    const n = `+${digits}`;
    return E164.test(n) ? n : null;
  }
  if (country.trunk && digits.startsWith(country.trunk)) digits = digits.slice(country.trunk.length);
  if (digits.length < 6) return null;
  const n = `+${country.code}${digits}`;
  return E164.test(n) ? n : null;
}

/** "+12135550100" -> "+1 213 555 0100"; other numbers as "+61 412 345 678". */
export function formatPhone(e164: string): string {
  if (/^\+1\d{10}$/.test(e164)) return `+1 ${e164.slice(2, 5)} ${e164.slice(5, 8)} ${e164.slice(8)}`;
  const digits = e164.slice(1);
  const codes = new Set(Object.values(CALLING).map((c) => c.code));
  const code = [3, 2, 1].map((n) => digits.slice(0, n)).find((c) => codes.has(c));
  if (!code) return e164;
  return `+${code} ${digits.slice(code.length).replace(/(\d{3})(?=\d{3,})/g, "$1 ")}`;
}
