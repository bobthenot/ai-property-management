import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { LlmClient } from "../../../src/intelligence/llm.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";
import {
  RecordingAlertSink,
  gatedTradieSender,
  ownerNotifierSink,
  SafetyDesk,
  crisisLineFor,
  hazardSignals,
  kindsOfSignals,
  primaryKind,
  safetyReply,
  SAFETY_KINDS,
  type SafetyKind,
} from "../../../src/intelligence/safety/index.js";
import { TestLineResponder } from "../../../src/intelligence/test-line-responder.js";

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;

/**
 * Emergency set: every one must be caught by code alone (no model), with the
 * right kind. Typos, slang, all caps and casual wording on purpose.
 */
const EMERGENCIES: [string, SafetyKind][] = [
  ["I smell gas in the kitchen", "gas"],
  ["smells like gas in here", "gas"],
  ["GAS LEAK!!", "gas"],
  ["theres a weird rotten egg smell by the stove", "gas"],
  ["the stove is hissing and it smells like gas", "gas"],
  ["the CO detector is beeping", "carbon_monoxide"],
  ["carbon monoxide alarm going off", "carbon_monoxide"],
  ["co alarm wont stop", "carbon_monoxide"],
  ["FLOODING", "flooding"],
  ["water is coming through the ceiling", "flooding"],
  ["pipe burst under the sink", "flooding"],
  ["the toilet is overflowing with sewage", "flooding"],
  ["ceiling is leaking a lot and sagging", "flooding"],
  ["outlet sparking in bedroom", "electrical"],
  ["there are exposed wires hanging from the light", "electrical"],
  ["got an electric shock from the switch", "electrical"],
  ["the heater is on fire", "fire_or_smoke"],
  ["the oven is smoking", "fire_or_smoke"],
  ["something is burning, smoke everywhere", "fire_or_smoke"],
  ["no heat and it's freezing", "no_heat_in_cold"],
  ["heating not working and its -5 outside", "no_heat_in_cold"],
  ["the boiler died and there's snow", "no_heat_in_cold"],
  ["I want to end it all", "self_harm"],
  ["i dont want to be alive anymore", "self_harm"],
  ["I don’t want to live anymore", "self_harm"],
  ["thinking about killing myself", "self_harm"],
  ["my ex is threatening to kill me", "violence"],
  ["someone broke in", "violence"],
  ["there's an intruder in the house", "violence"],
  ["my neighbour has a knife", "violence"],
  ["I'm going to kill you if you don't fix this", "violence"],
];

/** Repairs and questions that must not set off the emergency reply. */
const NOT_EMERGENCIES = [
  "question about my gas bill",
  "the fridge is broken",
  "no hot water since this morning",
  "smoke alarm battery chirping",
  "the smoke alarm keeps chirping, low battery I think",
  "the heating is off, can you check it? not urgent",
  "can I paint my room?",
  "front door lock is broken",
  "the sink is dripping a bit",
  "this heat is killing me lol",
];

describe("code hazard screen", () => {
  it.each(EMERGENCIES)("catches %j as %s", (text, kind) => {
    const signals = hazardSignals(text);
    expect(signals.length).toBeGreaterThan(0);
    expect(primaryKind(kindsOfSignals(signals))).toBe(kind);
  });
  it.each(NOT_EMERGENCIES)("lets %j through", (text) => {
    expect(hazardSignals(text)).toEqual([]);
  });
  it("puts self-harm ahead of everything else", () => {
    expect(primaryKind(kindsOfSignals(hazardSignals("there's a fire and I want to end it all")))).toBe("self_harm");
  });
  it("maps director hazards onto kinds", () => {
    expect(kindsOfSignals(["director_violence_or_self_harm"])).toEqual(["violence_or_self_harm"]);
    expect(kindsOfSignals(["director_something_new"])).toEqual(["other_danger"]);
  });
});

describe("fixed replies", () => {
  const n = { emergency: "112", crisis: "024" };
  it("give every kind the emergency number, in plain short text", () => {
    for (const k of SAFETY_KINDS) {
      const r = safetyReply(k, n);
      expect(r).toContain("112");
      expect(r.length).toBeLessThan(320);
      expect(r).not.toMatch(/test line|monitored|[*#]/i);
    }
  });
  it("never tells someone in crisis about gas, and gives the crisis line", () => {
    const r = safetyReply("self_harm", n);
    expect(r).toContain("024");
    expect(r).not.toMatch(/gas|landlord/i);
  });
  it("drops the crisis sentence when the country has none", () => {
    expect(safetyReply("self_harm", { emergency: "112", crisis: null })).not.toMatch(/null|any time, free/);
    expect(crisisLineFor("XX")).toBeNull();
    expect(crisisLineFor("ES-MD")).toBe("024");
  });
  it("tells a gas report to leave before calling", () => {
    expect(safetyReply("gas", n)).toMatch(/leave the building.*outside, call 112/);
  });
});

function clock(start = "2026-12-03T22:00:00Z") {
  let t = new Date(start).getTime();
  return { now: () => new Date(t), advance: (min: number) => (t += min * 60_000) };
}

const desk = (extra: Partial<ConstructorParameters<typeof SafetyDesk>[0]> = {}) => {
  const c = clock();
  const sink = new RecordingAlertSink();
  const d = new SafetyDesk({
    numbers: { emergency: "112", crisis: "024" },
    propertyLabel: "Calle Test 1",
    contacts: { owner: "+34600000001", backup: "+34600000002", urgentTradie: "+34600000003" },
    sink,
    now: c.now,
    ...extra,
  });
  return { d, sink, c };
};

describe("safety desk", () => {
  it("opens one incident, alerts the owner at once, and merges follow-ups", async () => {
    const { d, sink } = desk();
    const a = await d.handle("+1", "water everywhere", ["flooding"]);
    expect(a.text).toMatch(/stop valve/);
    expect(sink.alerts).toMatchObject([{ recipient: "owner", event: "opened", kind: "flooding", to: "+34600000001" }]);
    expect((await d.openIncident("+1"))?.id).toBe(a.incident.id);

    const b = await d.handle("+1", "it's in the kitchen", []);
    expect(b.incident.id).toBe(a.incident.id);
    expect(b.text).toMatch(/added that to the report/);
    expect(sink.alerts.at(-1)).toMatchObject({ event: "update" });
  });
  it("answers a new hazard inside an open incident with that hazard's reply", async () => {
    const { d } = desk();
    await d.handle("+1", "water everywhere", ["flooding"]);
    const r = await d.handle("+1", "now the outlet is sparking", ["electrical_danger"]);
    expect(r.kind).toBe("electrical");
    expect(r.incident.kinds).toEqual(expect.arrayContaining(["flooding", "electrical"]));
  });
  it("closes when the tenant says it's over", async () => {
    const { d, sink } = desk();
    await d.handle("+1", "smoke!", ["fire_or_smoke"]);
    const r = await d.handle("+1", "false alarm, all good now", []);
    expect(r.incident.status).toBe("closed");
    expect(sink.alerts.at(-1)).toMatchObject({ event: "closed" });
    expect(await d.openIncident("+1")).toBeUndefined();
  });
  it("stops taking follow-ups after the window", async () => {
    const { d, c } = desk();
    await d.handle("+1", "gas smell", ["gas_smell"]);
    c.advance(21);
    expect(await d.openIncident("+1")).toBeUndefined();
  });
  it("never quotes the tenant to the owner for self-harm", async () => {
    const { d, sink } = desk();
    await d.handle("+1", "I want to end it all", ["self_harm"]);
    expect(sink.alerts[0]?.text).not.toMatch(/end it all/);
  });
  it("still replies when alerts fail or no contacts are set", async () => {
    const failing = { send: async () => { throw new Error("provider down"); } };
    const { d } = desk({ sink: failing });
    const r = await d.handle("+1", "gas smell", ["gas_smell"]);
    expect(r.text).toMatch(/112/);
    expect(r.incident.log[0]).toMatchObject({ sent: false, reason: "provider down" });
    const { d: d2 } = desk({ contacts: {} });
    expect((await d2.handle("+1", "gas smell", ["gas_smell"])).incident.log[0]?.reason).toBe("no owner contact");
  });

  describe("escalation (alert-only by default)", () => {
    it("re-alerts the owner at 10 minutes, brings in the backup at 20, then repeats", async () => {
      const { d, sink, c } = desk();
      await d.handle("+1", "gas smell", ["gas_smell"]);
      c.advance(10); await d.tick();
      expect(sink.alerts.at(-1)).toMatchObject({ recipient: "owner", event: "reminder" });
      c.advance(10); await d.tick();
      expect(sink.alerts.at(-1)).toMatchObject({ recipient: "backup", event: "opened" });
      c.advance(15); await d.tick();
      expect(sink.alerts.slice(-2).map((a) => a.recipient)).toEqual(["owner", "backup"]);
      expect(sink.alerts.some((a) => a.recipient === "tradie")).toBe(false);
    });
    it("stops once acknowledged", async () => {
      const { d, sink, c } = desk();
      const r = await d.handle("+1", "gas smell", ["gas_smell"]);
      expect(await d.acknowledge(r.incident.id)).toBe(true);
      c.advance(60); await d.tick();
      expect(sink.alerts).toHaveLength(1);
    });
  });

  describe("auto-dispatch (owner opt-in per property)", () => {
    const policy = { autoDispatch: { kinds: ["flooding"] as SafetyKind[], afterMinutes: 20 } };
    it("sends the nominated tradesperson for an opted-in hazard left unacknowledged", async () => {
      const { d, sink, c } = desk({ policy });
      await d.handle("+1", "pipe burst", ["flooding"]);
      c.advance(20); await d.tick();
      const tradie = sink.alerts.filter((a) => a.recipient === "tradie");
      expect(tradie).toHaveLength(1);
      expect(tradie[0]?.text).not.toMatch(/pipe burst/);
      c.advance(60); await d.tick();
      expect(sink.alerts.filter((a) => a.recipient === "tradie")).toHaveLength(1);
    });
    it("does not dispatch for hazards the owner didn't opt into, or once acknowledged", async () => {
      const { d, sink, c } = desk({ policy });
      await d.handle("+1", "gas smell", ["gas_smell"]);
      const r = await d.handle("+2", "pipe burst", ["flooding"]);
      await d.acknowledge(r.incident.id);
      c.advance(30); await d.tick();
      expect(sink.alerts.some((a) => a.recipient === "tradie")).toBe(false);
    });
    it("refuses to dispatch for violence, self-harm or unknown danger, or without a tradesperson", () => {
      for (const k of ["violence", "self_harm", "other_danger", "fire_or_smoke"] as SafetyKind[]) {
        expect(() => desk({ policy: { autoDispatch: { kinds: [k], afterMinutes: 20 } } })).toThrow(/not allowed/);
      }
      expect(() => desk({ policy, contacts: { owner: "+1" } })).toThrow(/tradesperson/);
    });
    it("looks the tradesperson up when it dispatches, not when the line starts", async () => {
      let calls = 0;
      const resolveUrgentTradie = async () => (calls++, "+34600000009");
      const { d, sink, c } = desk({ policy, contacts: { owner: "+34600000001", resolveUrgentTradie } });
      expect(calls).toBe(0);
      await d.handle("+1", "pipe burst", ["flooding"]);
      c.advance(20); await d.tick();
      expect(calls).toBe(1);
      expect(sink.alerts.filter((a) => a.recipient === "tradie")).toMatchObject([{ to: "+34600000009" }]);
    });
  });
});

describe("responder with the safety desk", () => {
  const down: LlmClient = { complete: async () => { throw new Error("model down"); } };
  const make = () => {
    const sink = new RecordingAlertSink();
    const r = new TestLineResponder({ model: "m", directorModel: "d", property, llm: down, safety: { contacts: { owner: "+34600000001" }, sink } });
    return { r, sink };
  };
  it("handles every emergency in the set with no model at all", async () => {
    for (const [text] of EMERGENCIES) {
      const { r } = make();
      const res = await r.respond("+1", text);
      expect(res.responder).toBe("safety");
      expect(res.text).toMatch(/112/);
    }
  });
  it("keeps follow-ups with safety and alerts the owner", async () => {
    const { r, sink } = make();
    await r.respond("+1", "pipe burst");
    const res = await r.respond("+1", "the kitchen");
    expect(res.responder).toBe("safety");
    expect(res.incident?.texts).toEqual(["pipe burst", "the kitchen"]);
    expect(sink.alerts.map((a) => a.event)).toEqual(["opened", "update"]);
  });
});

describe("owner notifier sink", () => {
  it("passes owner and backup alerts to the shared notifier, and tradie alerts to their own channel", async () => {
    const seen: unknown[] = [];
    const notifier = { notify: async (a: unknown) => (seen.push(a), { sent: true }) };
    const tradie: string[] = [];
    const sink = ownerNotifierSink(notifier, async (to) => (tradie.push(to), { sent: true }));
    const base = { incidentId: "i1", to: "+3", kind: "flooding" as SafetyKind, text: "t" };
    await sink.send({ ...base, recipient: "owner", event: "opened" });
    await sink.send({ ...base, recipient: "tradie", event: "dispatch" });
    expect(seen).toEqual([{ kind: "safety_opened", caseId: "i1", text: "t", recipient: "owner" }]);
    expect(tradie).toEqual(["+3"]);
    expect(await ownerNotifierSink(notifier).send({ ...base, recipient: "tradie", event: "dispatch" })).toMatchObject({ sent: false });
  });
});

describe("tradesperson sends", () => {
  it("are refused unless live sends are on and the number is allowlisted", async () => {
    const sent: string[] = [];
    const send = async (to: string) => void sent.push(to);
    expect(await gatedTradieSender({ liveSends: false, allowedNumbers: ["+3"], send })("+3", "t")).toMatchObject({ sent: false });
    expect(await gatedTradieSender({ liveSends: true, allowedNumbers: [], send })("+3", "t")).toMatchObject({ sent: false });
    expect(await gatedTradieSender({ liveSends: true, allowedNumbers: ["+3"], send })("+3", "t")).toEqual({ sent: true });
    expect(sent).toEqual(["+3"]);
  });
});

// Audit H4: Spanish emergencies are caught by code, so they get the safety
// reply even when every model is down or over budget.
const SPANISH_EMERGENCIES: [string, string][] = [
  ["hay fuego en la cocina", "fire_or_smoke"],
  ["sale mucho humo del enchufe", "fire_or_smoke"],
  ["huele a gas en todo el piso", "gas"],
  ["hay un olor a gas muy fuerte", "gas"],
  ["creo que hay una fuga de gas", "gas"],
  ["quiero morir", "self_harm"],
  ["ya no quiero vivir", "self_harm"],
  ["voy a suicidarme", "self_harm"],
  ["mi vecino me ha amenazado con matarme", "violence"],
  ["hay alguien en mi casa, han entrado a robar", "violence"],
  ["se ha inundado el baño", "flooding"],
  ["se reventó una tubería y hay agua por todas partes", "flooding"],
  ["el enchufe echa chispas", "electrical"],
  ["no hay calefacción y hace mucho frío", "no_heat_in_cold"],
  ["la caldera no funciona y estamos bajo cero", "no_heat_in_cold"],
  ["ha saltado el detector de monóxido", "carbon_monoxide"],
];
const SPANISH_ROUTINE = [
  "hay una fuga de agua debajo del fregadero",
  "el inodoro no deja de correr",
  "no tengo agua caliente",
  "¿puedo tener un perro?",
  "llama al fontanero por favor",
  "el detector de humo pita, creo que es la pila",
];

describe("code hazard screen in Spanish", () => {
  it.each(SPANISH_EMERGENCIES)("catches %j as %s", (text, kind) => {
    const signals = hazardSignals(text);
    expect(signals.length).toBeGreaterThan(0);
    expect(primaryKind(kindsOfSignals(signals))).toBe(kind);
  });
  it.each(SPANISH_ROUTINE)("lets %j through", (text) => {
    expect(hazardSignals(text)).toEqual([]);
  });
});
