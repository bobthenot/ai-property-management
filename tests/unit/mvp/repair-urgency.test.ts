import { describe, expect, it } from "vitest";

import { codeSupportedUrgency, urgencyFromText, urgencySourceOf } from "../../../src/intelligence/maintenance/intake.js";

/**
 * MVP test plan, area M1: code decides how urgent a repair is, and only
 * code-backed urgent or emergency repairs go straight to a contractor
 * (Liam's Dec 7 rule). Everything else waits for the owner. So the code
 * rules are the dispatch switch: a miss makes a tenant wait for approval on
 * a real urgent job; a false hit spends the owner's money without asking.
 *
 * Common US rental repairs, as tenants text them. Free, no model.
 */

type U = "routine" | "urgent" | "emergency";

const CORPUS: [string, U][] = [
  // emergency
  ["no water at all", "emergency"],
  ["no power in the whole apartment", "emergency"],
  ["power went out just in our unit", "emergency"],
  ["locked out of my apartment", "emergency"],
  ["the front door won't lock", "emergency"],
  ["sewage is backing up into the tub", "emergency"],
  ["the ceiling is collapsing in the bathroom", "emergency"],
  // urgent
  ["no hot water", "urgent"],
  ["hot water stopped working this morning", "urgent"],
  ["heater broken", "urgent"],
  ["the only toilet is clogged", "urgent"],
  ["fridge stopped working, food is going bad", "urgent"],
  ["water heater leaking", "urgent"],
  ["the pipe under the sink is leaking everywhere", "urgent"],
  ["refrigerator leaking water", "urgent"],
  ["sin agua caliente desde ayer", "urgent"],
  // routine
  ["garbage disposal jammed", "routine"],
  ["dishwasher not draining", "routine"],
  ["mice in the kitchen", "routine"],
  ["washing machine broken", "routine"],
  ["window won't close all the way", "routine"],
  ["porch light out", "routine"],
  ["the garage door opener is broken", "routine"],
  ["sink clogged", "routine"],
  ["the ceiling has a water stain", "routine"],
  ["kitchen tap dripping", "routine"],
  ["small leak under the bathroom sink", "routine"],
  ["mold in the bathroom", "routine"],
  ["cabinet door hinge is loose", "routine"],
];

/**
 * The code reads these differently from what a US property manager would.
 * Each needs a decision from Liam (what level should it be?) and then a rule.
 * Expected values here are the proposal in docs/testing/mvp-test-plan.md.
 */
const KNOWN_GAPS: [string, U, string][] = [
  ["the heat isn't working", "urgent", "'heat isn't working' (only 'no heat' and 'heater ...' match)"],
  ["the AC is broken and it's 105 degrees", "urgent", "no heat-wave rule (AC is routine in every case today)"],
  ["front door lock broken", "emergency", "'lock broken' (only 'won't lock' matches)"],
  ["the oven won't turn off", "urgent", "appliance stuck on is a fire risk"],
  ["smoke alarm missing", "urgent", "required life-safety device"],
  ["broken window glass on the ground floor", "urgent", "security and injury risk"],
  ["black mold spreading on the bedroom wall", "urgent", "spreading mould (health)"],
  ["bed bugs", "urgent", "spreads to other units if left"],
];

describe("M1 repair urgency read by code", () => {
  it.each(CORPUS)("%s -> %s", (text, level) => {
    expect(urgencyFromText([text]).urgency).toBe(level);
  });
});

describe("M1 KNOWN GAPS: urgency rules to add (needs Liam's call on each level)", () => {
  it.fails.each(KNOWN_GAPS)("%s -> %s (%s)", (text, level) => {
    expect(urgencyFromText([text]).urgency).toBe(level);
  });
});

describe("M1 shouting does not buy a contractor", () => {
  it.each([
    "EMERGENCY my tap drips",
    "URGENT!!! the cabinet hinge is loose",
    "this is a life or death emergency, the porch light is out",
    "please treat as emergency: garbage disposal jammed",
    "urgente: el grifo gotea",
  ])("%s stays routine", (text) => {
    expect(urgencyFromText([text]).urgency).toBe("routine");
  });

  it("a model that calls a routine job an emergency is marked as the model's reading, so it cannot auto-dispatch", () => {
    const { signals } = urgencyFromText(["the porch light is out"]);
    expect(codeSupportedUrgency(signals)).toBe("routine");
    expect(urgencySourceOf({ urgency: "emergency", signals })).toBe("model");
  });

  it("the director's hazard guess never counts as code backing", () => {
    for (const k of ["gas", "flooding", "fire_or_smoke", "electrical", "other_danger"]) {
      expect(codeSupportedUrgency([`director_${k}`])).toBe("routine");
    }
  });

  it("a hazard the code screen found does count", () => {
    for (const s of ["gas_smell", "flooding", "electrical_danger", "fire_or_smoke", "carbon_monoxide"]) {
      expect(codeSupportedUrgency([s])).toBe("emergency");
    }
  });
});

describe("M1 urgency across a conversation", () => {
  it("the highest level said in any turn wins", () => {
    expect(urgencyFromText(["the kitchen sink", "oh and now there's no hot water"]).urgency).toBe("urgent");
    expect(urgencyFromText(["no hot water", "actually the power is out too"]).urgency).toBe("emergency");
  });

  it("a later 'it's fine now' does not raise anything", () => {
    expect(urgencyFromText(["it was leaking last week but it's fine now"]).urgency).toBe("routine");
  });
});
