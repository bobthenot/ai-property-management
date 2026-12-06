import { tenancy } from "@/modules/records";

/** Human display of an extracted or confirmed term value. */
export function displayTermValue(value: tenancy.ExtractedTermLike["value"] | undefined): string {
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") return tenancy.formatMoney({ amountMinor: value.amount_minor, currency: value.currency });
  if (typeof value === "number") return String(value);
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function describeRent(r: tenancy.RentTerms): string {
  const due = typeof r.dueDay === "number" ? `due on day ${r.dueDay} of each month` : `due every ${r.dueDay.charAt(0).toUpperCase()}${r.dueDay.slice(1)}`;
  return `${tenancy.formatMoney(r.amount)} ${r.frequency}, ${due}`;
}

export function describeState(s: tenancy.TenancyState): string {
  switch (s.state) {
    case "upcoming":
      return `Starts ${s.startsOn}`;
    case "fixed_term":
      return `Fixed term · ends ${s.endsOn} (${s.daysRemaining} days)`;
    case "periodic":
      return s.basis === "agreement" ? "Periodic agreement" : `Periodic since ${s.since} (fixed term ended)`;
    case "fixed_term_ended_unresolved":
      return `Fixed term ended ${s.endedOn} · decision needed`;
    case "notice_given":
      return `Notice given by ${s.givenBy} · ends ${s.endsOn}`;
    case "ended":
      return `Ended ${s.on}`;
  }
}
