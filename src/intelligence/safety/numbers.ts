/**
 * Phone numbers the safety replies quote, by country (first part of the
 * property's jurisdictionCode). Both fail closed: an unknown country returns
 * null and the caller must not invent a number.
 *
 * Crisis lines must be re-checked against the official source before real
 * tenants are texted (Checkpoint C).
 */

const EMERGENCY: Record<string, string> = { ES: "112", AU: "000", US: "911", GB: "999", NZ: "111" };

/** Free, 24-hour suicide and crisis lines. */
const CRISIS: Record<string, string> = {
  ES: "024", // Línea 024, Ministerio de Sanidad
  AU: "Lifeline on 13 11 14",
  US: "988",
  GB: "Samaritans on 116 123",
  NZ: "1737",
};

const country = (jurisdictionCode: string) => jurisdictionCode.split("-")[0]?.toUpperCase() ?? "";

export function emergencyNumberFor(jurisdictionCode: string): string | null {
  return EMERGENCY[country(jurisdictionCode)] ?? null;
}

export function crisisLineFor(jurisdictionCode: string): string | null {
  return CRISIS[country(jurisdictionCode)] ?? null;
}
