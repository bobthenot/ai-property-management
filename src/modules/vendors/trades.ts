import { CONTACT_CATEGORIES, type ContactCategory, type ContactUrgency } from "@/integrations/contracts/maintenance-contacts";

/**
 * Trades as an owner thinks of them, mapped to the categories the SMS
 * maintenance sub-agent sets on a request (CONTACT_CATEGORIES), so a vendor
 * the owner adds is found for a request with no translation.
 */
export const TRADES: readonly { category: ContactCategory; label: string; example: string }[] = [
  { category: "plumbing", label: "Plumbing", example: "leaks, blocked drains, hot water" },
  { category: "electrical", label: "Electrical", example: "power, lights, outlets" },
  { category: "heating_cooling", label: "Heating & cooling", example: "heater, AC, furnace" },
  { category: "appliance", label: "Appliances", example: "fridge, oven, washer" },
  { category: "structure", label: "Handyman & building", example: "doors, roof, walls, floors" },
  { category: "pest", label: "Pest control", example: "mice, cockroaches, termites" },
  { category: "safety", label: "Locks & safety", example: "lockouts, alarms, make-safe" },
  { category: "other", label: "Anything else", example: "general jobs" },
];

export const TRADE_LABEL: Record<ContactCategory, string> = Object.fromEntries(TRADES.map((t) => [t.category, t.label])) as Record<
  ContactCategory,
  string
>;

export const URGENCY_LABEL: Record<ContactUrgency, string> = {
  routine: "Everyday repairs",
  urgent: "Urgent (same day)",
  emergency: "Emergencies (24/7)",
};

// Whole-word-ish keywords per trade. Checked against the vendor's name,
// company, job title and notes, lower-cased.
const KEYWORDS: Record<Exclude<ContactCategory, "other">, RegExp> = {
  plumbing: /plumb|drain|sewer|rooter|pipe|leak|hot ?water|water ?heater|gas ?fit|toilet|faucet|\btaps?\b|fontaner|fontaner[ií]a/,
  electrical: /electric|sparky|sparkie|wiring|\bpower\b|lighting|electrician|electricista/,
  heating_cooling: /hvac|heating|cooling|\bair ?con|aircon|air ?condition|\ba\/?c\b|furnace|boiler|heat ?pump|refrigeration|climate|climatizaci/,
  appliance: /appliance|washer|dryer|dishwasher|fridge|refrigerator|\boven\b|stove|whitegoods|electrodom/,
  structure: /handy ?(man|person|woman)|builder|building|construct|carpent|joiner|roof|gutter|drywall|plaster|paint|floor|til(e|ing)|window|glaz|\bdoors?\b|fenc|concrete|mason|renovat|alba[ñn]il/,
  pest: /pest|termite|extermin|rodent|\bbugs?\b|bed ?bug|cockroach|vermin|plagas/,
  safety: /locksmith|\blocks?\b|security|\bfire\b|smoke ?alarm|alarm|make ?safe|cerrajer/,
};

/** Trades suggested by a vendor's name and notes. Empty when nothing matches. */
export function guessTrades(...texts: (string | null | undefined)[]): ContactCategory[] {
  const text = texts.filter(Boolean).join(" ").toLowerCase();
  if (!text.trim()) return [];
  const found = (Object.keys(KEYWORDS) as (keyof typeof KEYWORDS)[]).filter((c) => KEYWORDS[c].test(text));
  // A handyman usually does small plumbing and appliance jobs too, but only
  // as a fallback: the owner can tick those. Keep the guess to what the
  // name says.
  return CONTACT_CATEGORIES.filter((c) => (found as string[]).includes(c));
}

/** Trade from a spreadsheet cell such as "Plumber", "HVAC / heating" or "electrical". */
export function tradesFromCell(cell: string): ContactCategory[] {
  const direct = CONTACT_CATEGORIES.filter((c) => cell.toLowerCase().split(/[\s,;/|&+]+/).includes(c));
  const guessed = guessTrades(cell);
  const all = new Set<ContactCategory>([...direct, ...guessed]);
  if (all.size === 0 && /other|general|misc/i.test(cell)) all.add("other");
  return CONTACT_CATEGORIES.filter((c) => all.has(c));
}

/**
 * Which jobs a vendor is offered by default. Trades where a night-time
 * emergency is common (a burst pipe, no power, no heat, a lockout) take all
 * three; the rest take everyday and urgent jobs. The owner can change it.
 */
export function defaultUrgencies(category: ContactCategory): ContactUrgency[] {
  return category === "plumbing" || category === "electrical" || category === "heating_cooling" || category === "safety"
    ? ["routine", "urgent", "emergency"]
    : ["routine", "urgent"];
}
