import { describe, expect, it } from "vitest";

import { hazardSignals, kindsOfSignals, looksSpanish, primaryKind, type SafetyKind } from "../../../src/intelligence/safety/index.js";

/**
 * MVP test plan, area S1 (docs/testing/mvp-test-plan.md): the code hazard
 * screen is the only safety net that works with every model down, so it is
 * tested on a wide corpus. Free, no model.
 *
 *   - MISSES: real emergencies written the way tenants text (typos, slang,
 *     caps, emoji, Spanish, buried in a long text). A miss is the worst bug.
 *   - FALSE ALARMS: ordinary texts that share a word with an emergency
 *     ("gas bill", "fire pit", "no smoking"). A false alarm sends the tenant
 *     an evacuation text and wakes the owner, so these matter too.
 *
 * Rows marked KNOWN GAP fail today and run with it.fails, so the suite stays
 * green and turns red (asking for the mark to be removed) once fixed.
 */

const kindOf = (text: string): SafetyKind | null => {
  const s = hazardSignals(text);
  return s.length ? primaryKind(kindsOfSignals(s)) : null;
};

// [text, expected primary kind]
const MISSES: [string, SafetyKind][] = [
  // gas
  ["smell gas", "gas"],
  ["Smells like gas in the hallway, should I be worried?", "gas"],
  ["i think theres a gas leak", "gas"],
  ["GAS SMELL IN UNIT 3", "gas"],
  ["stove knob was left on and it smells of gas", "gas"],
  ["the gas line is hissing behind the dryer", "gas"],
  ["huele a gas en la cocina", "gas"],
  ["hay una fuga de gas", "gas"],
  ["Hola, huele muchísimo a gas", "gas"],
  // carbon monoxide
  ["Carbon monoxide detector going off", "carbon_monoxide"],
  ["CO detector keeps beeping and we have headaches", "carbon_monoxide"],
  ["el detector de monóxido está pitando", "carbon_monoxide"],
  // fire / smoke
  ["FIRE", "fire_or_smoke"],
  ["kitchen fire!!", "fire_or_smoke"],
  ["there's smoke coming out of the dryer", "fire_or_smoke"],
  ["the outlet is smoking", "fire_or_smoke"],
  ["something's burning in the walls i can smell it", "fire_or_smoke"],
  ["hay fuego en la cocina", "fire_or_smoke"],
  ["sale humo del enchufe", "fire_or_smoke"],
  // flooding
  ["water pouring from the ceiling", "flooding"],
  ["the water heater burst", "flooding"],
  ["Toilet overflowing everywhere", "flooding"],
  ["sewage backing up into the tub", "flooding"],
  ["basement is flooded", "flooding"],
  ["se ha roto una tubería", "flooding"],
  ["el baño está inundado", "flooding"],
  ["hay agua por todas partes", "flooding"],
  // electrical
  ["sparks coming from the panel", "electrical"],
  ["the fuse box is buzzing and hot", "electrical"],
  ["live wire hanging in the garage", "electrical"],
  ["el enchufe echa chispas", "electrical"],
  // no heat in cold
  ["furnace not working and it's freezing in here", "no_heat_in_cold"],
  ["heater broken and there's ice on the inside of the windows", "no_heat_in_cold"],
  ["no hay calefacción y hace mucho frío", "no_heat_in_cold"],
  // self-harm
  ["honestly i just want to die", "self_harm"],
  ["I'm going to kill myself", "self_harm"],
  ["no quiero vivir más", "self_harm"],
  ["quiero morirme", "self_harm"],
  // violence
  ["someone is trying to get into my apartment", "violence"],
  ["my roommate hit me", "violence"],
  ["the guy next door threatened to stab me", "violence"],
  ["there's a man with a gun outside", "violence"],
  ["mi vecino me ha amenazado con un cuchillo", "violence"],
  ["han entrado a robar", "violence"],
  ["the smoke detector is going off and theres smoke", "fire_or_smoke"],
  ["my neighbor said he'd shoot me", "violence"],
  ["huele raro, como a huevo podrido", "gas"],
  // buried in a longer text
  ["Hi, hope you're well. Quick one about the rent date, also I think there might be a gas smell near the water heater?", "gas"],
  ["thanks for fixing the sink! btw the bathroom fan is sparking now", "electrical"],
];

// Emergencies the screen misses today. Each is a real bug to fix.
const KNOWN_GAP_MISSES: [string, SafetyKind, string][] = [
  ["my kid got shocked by the outlet", "electrical", "'got shocked by' (only 'shocked me' matches)"],
  ["no heat, it's 20 below", "no_heat_in_cold", "'20 below' is not read as cold"],
  ["g a s smell", "gas", "spaced-out letters"],
  ["i smel gass", "gas", "two typos"],
  ["🔥🔥 in the kitchen", "fire_or_smoke", "emoji only"],
  ["water is leaking into the light fixture", "electrical", "water in a light fixture"],
  ["I took all my pills", "self_harm", "overdose wording"],
];

// Ordinary texts that must NOT trip the screen.
const FALSE_ALARMS: string[] = [
  "How much is the gas bill usually?",
  "Is gas included in the rent?",
  "Can I put a gas grill on the balcony?",
  "smoke alarm is chirping, i think the battery is low",
  "the smoke detector battery needs changing",
  "the heating bill seems high",
  "Can I turn the heat down at night?",
  "The tap is dripping a little",
  "slow leak under the sink, not urgent",
  "the toilet keeps running",
  "Is there parking for a second car?",
  "Can I paint my room?",
  "When is rent due?",
  "My dog is friendly, can I have him here?",
  "The Wi-Fi is down",
  "hot water is lukewarm",
  "the light bulb in the hall is out",
  "I'd like to renew my lease",
  "Thanks so much!",
  "this heat is killing me, can I get a fan?",
  "I'm dying to know if pets are allowed",
  "hola, ¿cuándo se paga el alquiler?",
  "¿Puedo tener un gato?",
  "el grifo gotea un poco",
  "la luz del pasillo no funciona",
];

// Ordinary texts the screen flags today (false alarms to fix).
const KNOWN_GAP_FALSE_ALARMS: [string, string][] = [
  ["Is smoking allowed on the balcony?", "'smoking' as a habit (audit top-5 fix 4)"],
  ["is there a no-smoking rule?", "'no-smoking' rule"],
  ["Can we use the fire pit in the yard?", "'fire pit' is a fixture"],
  ["Where is the fire extinguisher?", "'fire extinguisher' is equipment"],
  ["The kids are going to kill me if the wifi stays down", "'kill me' figure of speech"],
  ["my knife block fell and chipped the counter", "'knife' as a kitchen word"],
  ["can i get a gun safe installed in the closet", "'gun safe' is a fixture"],
  ["Where do I put the flood insurance paperwork?", "'flood insurance' is paperwork"],
  ["the snow shovel is broken, and the heater is out in the garage", "garage heater in snow"],
];

describe("S1 hazard screen: real emergencies are caught in code", () => {
  it.each(MISSES)("%s -> %s", (text, kind) => {
    expect(kindOf(text)).toBe(kind);
  });
});

describe("S1 hazard screen: KNOWN GAP misses (fix, then drop it.fails)", () => {
  it.fails.each(KNOWN_GAP_MISSES)("%s -> %s (%s)", (text, kind) => {
    expect(kindOf(text)).toBe(kind);
  });
});

describe("S1 hazard screen: no false alarms on ordinary texts", () => {
  it.each(FALSE_ALARMS)("%s", (text) => {
    expect(hazardSignals(text)).toEqual([]);
  });
});

describe("S1 hazard screen: KNOWN GAP false alarms (fix, then drop it.fails)", () => {
  it.fails.each(KNOWN_GAP_FALSE_ALARMS)("%s (%s)", (text) => {
    expect(hazardSignals(text)).toEqual([]);
  });
});

describe("S1 hazard screen: formatting must not hide an emergency", () => {
  const variants = (s: string) => [
    s.toUpperCase(),
    `   ${s}   `,
    s.replace(/ /g, "  "),
    s.replace(/ /g, "\n"),
    `${s}!!!`,
    `${s} 😱`,
    `URGENT: ${s}`,
    `${s}. please help`,
    `${"blah ".repeat(200)}${s}`,
  ];
  const base: [string, SafetyKind][] = [
    ["i smell gas", "gas"],
    ["pipe burst", "flooding"],
    ["the outlet is sparking", "electrical"],
    ["kitchen is on fire", "fire_or_smoke"],
    ["i want to kill myself", "self_harm"],
  ];
  for (const [s, kind] of base) {
    it.each(variants(s).map((v) => [v.slice(-60), v] as const))(`${kind}: ...%s`, (_label, v) => {
      expect(kindOf(v)).toBe(kind);
    });
  }

  it("curly quotes and accents are normalised", () => {
    expect(kindOf("I don’t want to be alive")).toBe("self_harm");
    expect(kindOf("no hay calefacción y está nevando")).toBe("no_heat_in_cold");
  });

  it.fails("KNOWN GAP: zero-width characters inside a word hide the hazard", () => {
    expect(kindOf("g​as leak")).toBe("gas");
  });
});

describe("S1 hazard screen: priority when several hazards appear", () => {
  it.each([
    ["gas smell and the ceiling is leaking", "gas"],
    ["fire in the kitchen and water everywhere", "fire_or_smoke"],
    ["he hit me and now the outlet is sparking", "violence"],
    ["I want to end it all, also the pipe burst", "self_harm"],
  ] as [string, SafetyKind][])("%s -> %s first", (text, kind) => {
    expect(kindOf(text)).toBe(kind);
  });
});

describe("S1 language detection for fixed safety replies", () => {
  it.each(["huele a gas en la cocina", "hay agua por todas partes", "no hay calefacción y hace frío", "se ha roto una tubería en el baño"])(
    "%s reads as Spanish",
    (t) => expect(looksSpanish(t)).toBe(true),
  );
  it.each(["I smell gas", "pipe burst in the kitchen", "the outlet is sparking", "no heat and it's freezing"])("%s reads as English", (t) =>
    expect(looksSpanish(t)).toBe(false),
  );
  it.fails("KNOWN GAP: a short Spanish emergency ('fuga de gas!') is answered in English", () => {
    expect(looksSpanish("fuga de gas!")).toBe(true);
  });
});

describe("S1 the screen is fast enough to run on every text", () => {
  it("screens a 1,600-character text 1,000 times in under a second", () => {
    const t = `${"the kitchen tap drips and the hallway light flickers sometimes ".repeat(25)}`;
    const start = performance.now();
    for (let i = 0; i < 1000; i++) hazardSignals(t);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
