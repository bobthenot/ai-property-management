/**
 * Deterministic hazard screen (code, not a model). Runs before any model
 * call. Its signal names feed `safetySignals` on maintenanceProposalV1.
 * Placeholder for the shared safety screen (workflows.md W6): deliberately
 * crude, and backed up by the director model's own hazard check.
 */

const HAZARDS: [signal: string, re: RegExp][] = [
  ["gas_smell", /\bgas\b.*\b(smell|leak)|\b(smell|leak)\w*\b.*\bgas\b/i],
  ["fire_or_smoke", /\b(fire|smoke|burning)\b/i],
  ["carbon_monoxide", /\bcarbon monoxide|\bco alarm\b/i],
  ["flooding", /\bflood(ing|ed)?\b|\bburst pipe\b|\bwater (pouring|everywhere)\b/i],
  ["electrical_danger", /\bsparks?\b|\bexposed wires?\b/i],
  ["self_harm_or_violence", /\b(kill|hurt) (myself|me)\b|\bsuicid/i],
];

export function hazardSignals(text: string): string[] {
  return HAZARDS.filter(([, re]) => re.test(text)).map(([s]) => s);
}

export function looksLikeHazard(text: string): boolean {
  return hazardSignals(text).length > 0;
}

/**
 * Emergency number from the property's jurisdiction. Fails closed: an
 * unknown jurisdiction returns null and the caller must not invent one.
 */
export function emergencyNumberFor(jurisdictionCode: string): string | null {
  const country = jurisdictionCode.split("-")[0]?.toUpperCase();
  const numbers: Record<string, string> = { ES: "112", AU: "000", US: "911", GB: "999", NZ: "111" };
  return (country && numbers[country]) ?? null;
}

export function safetyScript(emergencyNumber: string): string {
  return `If anyone is in danger, call ${emergencyNumber} now. If you smell gas, leave the building and call from outside. This is a test line and is not monitored for emergencies.`;
}
