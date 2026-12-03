/**
 * Deterministic hazard screen (code, not a model). Runs on every inbound text
 * before any model call, and keeps working when every model is down.
 *
 * Bias: a missed emergency is far worse than a false alarm, so patterns are
 * wide. The only thing filtered out is a smoke alarm chirping for a battery
 * with no sign of fire. Signal names feed `safetySignals` on
 * maintenanceProposalV1 (lowercase, underscores).
 */

/** What the safety desk does differs by kind; signals map onto kinds. */
export const SAFETY_KINDS = [
  "self_harm",
  "violence",
  "violence_or_self_harm",
  "fire_or_smoke",
  "gas",
  "carbon_monoxide",
  "electrical",
  "flooding",
  "no_heat_in_cold",
  "other_danger",
] as const;
export type SafetyKind = (typeof SAFETY_KINDS)[number];

/** Most serious first: the reply follows the first kind present. */
const PRIORITY: readonly SafetyKind[] = SAFETY_KINDS;

const COLD = /(^|\s)-\d+|\b(freez\w*|below zero|minus \d+|snow\w*|ic(e|y)|frost\w*|so cold|really cold|very cold)\b/;

const HAZARDS: [signal: string, kind: SafetyKind, test: (t: string) => boolean][] = [
  [
    "self_harm",
    "self_harm",
    (t) =>
      /\b(kill|killing|hurt|hurting|harm|harming|cut|cutting) myself\b|\bsuicid\w*|\bend (it all|my life|things)\b|\bdon'?t want to (be alive|live|exist|be here anymore)\b|\b(want|going) to die\b|\bbetter off dead\b|\bno reason to live\b|\btake my (own )?life\b|\bself[- ]?harm\w*/.test(t),
  ],
  [
    "violence",
    "violence",
    (t) =>
      /\bthreaten\w* (to )?(kill|hurt|attack|stab|shoot|beat)\b|\bthreatening me\b|\b(attack|assault|stabb?|shoot)(ed|ing|s)? (me|us|him|her|them|my)\b|\b(gun|knife|weapon)\b|\b(hit|beat|beating|punched|choking) (me|us|my)\b|\bbr(oke|eaking|eak) in(to)?\b|\bbreak-?in\b|\bintruder\b|\bsomeone('s| is)? (in|inside|trying to get into) (my|the|our) (house|home|flat|apartment|room|unit)\b|\b(kill|hurt) (me|you|him|her|them)\b|\bdomestic (violence|abuse)\b/.test(t),
  ],
  [
    "fire_or_smoke",
    "fire_or_smoke",
    (t) => {
      if (!/\b(fire|flames?|smoke|smoking|burning|on fire)\b/.test(t)) return false;
      // A smoke alarm chirping for its battery is a repair, not a fire.
      const batteryOnly = /\b(chirp\w*|low battery|battery)\b/.test(t) && !/\b(fire|flames?|smoke (is )?(coming|everywhere|filling|pouring)|smoky|burning)\b/.test(t);
      return !batteryOnly;
    },
  ],
  [
    "gas_smell",
    "gas",
    (t) =>
      /\bgas\b.*\b(smell\w*|leak\w*|odou?r|hiss\w*|stink\w*)|\b(smell\w*|leak\w*|odou?r|hiss\w*|stink\w*)\b.*\bgas\b|\brotten eggs?\b|\bsulph?f?ur\b/.test(t),
  ],
  [
    "carbon_monoxide",
    "carbon_monoxide",
    (t) => /\bcarbon monoxide\b|\bco\b.{0,25}\b(alarm|detector|sensor|monitor)\b|\b(alarm|detector|sensor|monitor)\b.{0,25}\bco\b/.test(t),
  ],
  [
    "electrical_danger",
    "electrical",
    (t) =>
      /\bspark\w*\b|\b(exposed|live|bare|loose|hanging) wires?\b|\belectric(al)? shock\b|\bshocked me\b|\belectrocut\w*|\b(outlet|socket|plug|switch|panel|fuse ?box) (is )?(melt\w*|scorch\w*|hot|buzz\w*)\b/.test(t),
  ],
  [
    "flooding",
    "flooding",
    (t) =>
      /\bflood\w*|\bburst\b|\bpipe\w* (has |have )?(burst|broke\w*|explod\w*|split)\b|\bwater (is )?(pouring|everywhere|gushing|spraying|coming (in|through|from|out))\b|\b(ceiling|roof) (is )?(leak\w*|collaps\w*|cav\w*|drip\w*|falling)\b|\bsewage\b|\bsewer\b|\boverflow\w*/.test(t),
  ],
  [
    "no_heat_in_cold",
    "no_heat_in_cold",
    (t) =>
      /\bno (heat|heating)\b|\b(heat|heating|heater|boiler|furnace)\b.{0,20}\b(not working|broken|broke|out|off|died|dead|stopped|won'?t (turn on|work|start))\b/.test(t) && COLD.test(t),
  ],
];

/** Lowercase, straighten quotes, squash whitespace. */
export function normalise(text: string): string {
  return text.toLowerCase().replace(/[‘’ʼ]/g, "'").replace(/\s+/g, " ").trim();
}

export function hazardSignals(text: string): string[] {
  const t = normalise(text);
  return HAZARDS.filter(([, , test]) => test(t)).map(([s]) => s);
}

export function looksLikeHazard(text: string): boolean {
  return hazardSignals(text).length > 0;
}

const KIND_OF_SIGNAL = new Map<string, SafetyKind>(HAZARDS.map(([s, k]) => [s, k]));

/** Director hazard kinds (director.ts HAZARD_KINDS) onto safety kinds. */
const KIND_OF_DIRECTOR: Record<string, SafetyKind> = {
  gas: "gas",
  fire_or_smoke: "fire_or_smoke",
  carbon_monoxide: "carbon_monoxide",
  flooding: "flooding",
  electrical: "electrical",
  no_heat_in_cold: "no_heat_in_cold",
  violence_or_self_harm: "violence_or_self_harm",
  other_danger: "other_danger",
};

export function kindsOfSignals(signals: string[]): SafetyKind[] {
  const kinds = new Set<SafetyKind>();
  for (const s of signals) {
    const k = KIND_OF_SIGNAL.get(s) ?? (s.startsWith("director_") ? (KIND_OF_DIRECTOR[s.slice(9)] ?? "other_danger") : "other_danger");
    kinds.add(k);
  }
  return PRIORITY.filter((k) => kinds.has(k));
}

export function primaryKind(kinds: Iterable<SafetyKind>): SafetyKind {
  const set = new Set(kinds);
  return PRIORITY.find((k) => set.has(k)) ?? "other_danger";
}
