/**
 * Deterministic hazard screen (code, not a model). Runs on every inbound text
 * before any model call, and keeps working when every model is down.
 *
 * Bias: a missed emergency is far worse than a false alarm, so patterns are
 * wide. English and Spanish are both screened (tenants text in either), on
 * text with accents removed, so "calefaccion" matches "calefacción". The only thing filtered out is a smoke alarm chirping for a battery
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

const COLD = /(^|\s)-\d+|\b(freez\w*|below zero|minus \d+|snow\w*|ic(e|y)|frost\w*|so cold|really cold|very cold)\b|\b(hace (mucho |muchisimo )?frio|congel\w*|helad\w*|bajo cero|nieva|nevando|nevad\w*|que frio|un frio)\b/;

// Spanish (accent-free; see normalise). "llama" alone is left out: it also means "call".
const ES = {
  selfHarm:
    /\b(voy a|me voy a|quiero|pienso en|pensando en|ganas de) (matarme|suicidarme|quitarme la vida|hacerme dano|lastimarme|cortarme)\b|\b(suicidarme|quitarme la vida|autolesion\w*)\b|\b(me )?quiero morir(me)?\b|\bno quiero (vivir|seguir( viviendo)?|estar aqui|existir)\b|\bacabar con (todo|mi vida)\b|\bmejor muert[oa]\b|\bno tengo (razones|motivos|ganas) (para|de) vivir\b/,
  violence:
    /\bamenaz\w*( con)? (matar|pegar|hacer dano|apunalar|disparar)|\bme (ha|han|esta|estan)? ?(amenazad\w*|amenazando|pegad\w*|pegando|golpead\w*|atacad\w*|agredid\w*)\b|\bme (va|van) a (matar|pegar|hacer dano)\b|\b(pistola|arma|cuchillo|navaja)\b|\b(han )?entrado a robar\b|\bhay alguien (en|dentro de) (mi|la|el|nuestra|nuestro) (casa|piso|habitacion|apartamento)\b|\bladron(es)?\b|\bintrus[oa]s?\b|\bviolencia (domestica|de genero)\b|\bmaltrat\w*/,
  fire: /\b(fuego|incendio|en llamas|llamas|humo|humareda|ardiendo|quemandose|se quema|se esta quemando)\b/,
  smokeAlarmBattery: /\b(pila|bateria|pitido|pita)\b/,
  gas: /\b(huele|olor|fuga|escape|sale)\b.*\bgas\b|\bgas\b.*\b(huele|olor|fuga|escape|sale|saliendo)\b|\bhuevos? podridos?\b/,
  carbonMonoxide: /\bmonoxido( de carbono)?\b|\bdetector de (co|monoxido)\b/,
  electrical:
    /\bchispa\w*\b|\bcables? (pelad\w*|suelt\w*|expuest\w*|al aire)\b|\b(calambre|descarga electrica|electrocut\w*)\b|\b(enchufe|interruptor|cuadro( electrico)?|toma de corriente) (echa humo|quemad\w*|derretid\w*|muy caliente|hace ruido)\b/,
  flooding:
    /\binund\w*|\brevent\w*|\b(tuberia|cano)s? (rota|rotas|reventad\w*)\b|\bse ha roto (una|la) (tuberia|cano)\b|\bagua (por todas partes|a chorros|saliendo a chorros|por el techo|entrando)\b|\btecho (gotea|se cae|se esta cayendo|se ha caido)\b|\baguas (negras|residuales)\b|\bdesbord\w*/,
  noHeat: /\b(sin calefaccion|no (hay|funciona la|tengo|tenemos) calefaccion|la calefaccion no (funciona|va|enciende)|la caldera no (funciona|va|enciende)|sin caldera)\b/,
};

const HAZARDS: [signal: string, kind: SafetyKind, test: (t: string) => boolean][] = [
  [
    "self_harm",
    "self_harm",
    (t) =>
      /\b(kill|killing|hurt|hurting|harm|harming|cut|cutting) myself\b|\bsuicid\w*|\bend (it all|my life|things)\b|\bdon'?t want to (be alive|live|exist|be here anymore)\b|\b(want|going) to die\b|\bbetter off dead\b|\bno reason to live\b|\btake my (own )?life\b|\bself[- ]?harm\w*/.test(t) || ES.selfHarm.test(t),
  ],
  [
    "violence",
    "violence",
    (t) =>
      /\bthreaten\w* (to )?(kill|hurt|attack|stab|shoot|beat)\b|\bthreatening me\b|\b(attack|assault|stabb?|shoot)(ed|ing|s)? (me|us|him|her|them|my)\b|\b(gun|knife|weapon)\b|\b(hit|beat|beating|punched|choking) (me|us|my)\b|\bbr(oke|eaking|eak) in(to)?\b|\bbreak-?in\b|\bintruder\b|\bsomeone('s| is)? (in|inside|trying to get into) (my|the|our) (house|home|flat|apartment|room|unit)\b|\b(kill|hurt) (me|you|him|her|them)\b|\bdomestic (violence|abuse)\b/.test(t) || ES.violence.test(t),
  ],
  [
    "fire_or_smoke",
    "fire_or_smoke",
    (t) => {
      if (!/\b(fire|flames?|smoke|smoking|burning|on fire)\b/.test(t) && !ES.fire.test(t)) return false;
      // A smoke alarm chirping for its battery is a repair, not a fire.
      const batteryOnly =
        (/\b(chirp\w*|low battery|battery)\b/.test(t) || ES.smokeAlarmBattery.test(t)) &&
        !/\b(fire|flames?|smoke (is )?(coming|everywhere|filling|pouring)|smoky|burning|fuego|incendio|llamas|ardiendo|sale humo|hay humo)\b/.test(t);
      return !batteryOnly;
    },
  ],
  [
    "gas_smell",
    "gas",
    (t) =>
      /\bgas\b.*\b(smell\w*|leak\w*|odou?r|hiss\w*|stink\w*)|\b(smell\w*|leak\w*|odou?r|hiss\w*|stink\w*)\b.*\bgas\b|\brotten eggs?\b|\bsulph?f?ur\b/.test(t) || ES.gas.test(t),
  ],
  [
    "carbon_monoxide",
    "carbon_monoxide",
    (t) => /\bcarbon monoxide\b|\bco\b.{0,25}\b(alarm|detector|sensor|monitor)\b|\b(alarm|detector|sensor|monitor)\b.{0,25}\bco\b/.test(t) || ES.carbonMonoxide.test(t),
  ],
  [
    "electrical_danger",
    "electrical",
    (t) =>
      /\bspark\w*\b|\b(exposed|live|bare|loose|hanging) wires?\b|\belectric(al)? shock\b|\bshocked me\b|\belectrocut\w*|\b(outlet|socket|plug|switch|panel|fuse ?box) (is )?(melt\w*|scorch\w*|hot|buzz\w*)\b/.test(t) || ES.electrical.test(t),
  ],
  [
    "flooding",
    "flooding",
    (t) =>
      /\bflood\w*|\bburst\b|\bpipe\w* (has |have )?(burst|broke\w*|explod\w*|split)\b|\bwater (is )?(pouring|everywhere|gushing|spraying|coming (in|through|from|out))\b|\b(ceiling|roof) (is )?(leak\w*|collaps\w*|cav\w*|drip\w*|falling)\b|\bsewage\b|\bsewer\b|\boverflow\w*/.test(t) || ES.flooding.test(t),
  ],
  [
    "no_heat_in_cold",
    "no_heat_in_cold",
    (t) =>
      (/\bno (heat|heating)\b|\b(heat|heating|heater|boiler|furnace)\b.{0,20}\b(not working|broken|broke|out|off|died|dead|stopped|won'?t (turn on|work|start))\b/.test(t) || ES.noHeat.test(t)) && COLD.test(t),
  ],
];

/** Lowercase, strip accents, straighten quotes, squash whitespace. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function hazardSignals(text: string): string[] {
  const t = normalise(text);
  return HAZARDS.filter(([, , test]) => test(t)).map(([s]) => s);
}

const SPANISH_WORDS = /\b(hay|el|la|los|las|del|que|mi|mis|por|para|esta|estoy|tengo|tenemos|muy|ayuda|casa|piso|con|una|pero|porque|aqui|ahora|vecino|cocina|bano|agua|fuego|humo|huele|olor|quiero|calefaccion|frio|alguien|hola|gracias|cuando|donde|como|puedo|puede|necesito|de|se|es|un|lo|le)\b/g;

/** Whether a text reads as Spanish (two or more common Spanish words). Picks the language of fixed replies. */
export function looksSpanish(text: string): boolean {
  return (normalise(text).match(SPANISH_WORDS) ?? []).length >= 2;
}

export function looksLikeHazard(text: string): boolean {
  return hazardSignals(text).length > 0;
}

const KIND_OF_SIGNAL = new Map<string, SafetyKind>(HAZARDS.map(([s, k]) => [s, k]));

/** A signal from this code screen (not from the director model). */
export function isHazardSignal(signal: string): boolean {
  return KIND_OF_SIGNAL.has(signal);
}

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
