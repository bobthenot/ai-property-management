import { describe, expect, it } from "vitest";

import type { LlmClient } from "../../../src/intelligence/llm.js";
import { RecordingAlertSink, type SafetyAlert, type SafetyAlertSink, type SafetyContacts } from "../../../src/intelligence/safety/index.js";
import { TestLineResponder } from "../../../src/intelligence/test-line-responder.js";
import { usProperty } from "../../support/us-property.js";

/**
 * MVP test plan, area S2: what the tenant is told in an emergency must be
 * true. Every combination of owner contact on file x alert outcome x hazard
 * x language, on a US property (911 / 988). Free, no model (the model is
 * down throughout, as it might be in a real emergency).
 */

const down: LlmClient = { complete: async () => { throw new Error("model down"); } };

const HAZARDS: [string, string][] = [
  ["I smell gas", "gas"],
  ["the kitchen is on fire", "fire_or_smoke"],
  ["CO alarm going off", "carbon_monoxide"],
  ["water pouring through the ceiling", "flooding"],
  ["outlet is sparking", "electrical"],
  ["no heat and it's freezing", "no_heat_in_cold"],
  ["someone broke in", "violence"],
  ["huele a gas en la cocina", "gas"],
  ["hay agua por todas partes", "flooding"],
];

class FailingSink implements SafetyAlertSink {
  readonly tried: SafetyAlert[] = [];
  constructor(private readonly how: "unsent" | "throws") {}
  async send(a: SafetyAlert) {
    this.tried.push(a);
    if (this.how === "throws") throw new Error("provider down");
    return { sent: false, reason: "live sends off" };
  }
}

/** A sink whose sends succeed (the real SMS sink once live texting is on). */
class SendingSink implements SafetyAlertSink {
  readonly alerts: SafetyAlert[] = [];
  async send(a: SafetyAlert) {
    this.alerts.push(a);
    return { sent: true };
  }
}

const CLAIMS_ALERTED = /I've alerted the landlord|I've let the landlord know|He avisado al propietario/;
const SAYS_LOGGED = /logged this|Lo he registrado/;

function responder(contacts: SafetyContacts, sink: SafetyAlertSink) {
  return new TestLineResponder({ model: "m", directorModel: "d", property: usProperty(), llm: down, safety: { contacts, sink } });
}

describe("S2 the tenant is told the landlord was alerted only when it is true", () => {
  const cases: [string, SafetyContacts, () => SafetyAlertSink, boolean][] = [
    ["owner on file, alert sent", { owner: "+14155550100" }, () => new SendingSink(), true],
    ["owner on file, recording only (today's default sink)", { owner: "+14155550100" }, () => new RecordingAlertSink(), false],
    ["owner on file, live sends off", { owner: "+14155550100" }, () => new FailingSink("unsent"), false],
    ["owner on file, provider throws", { owner: "+14155550100" }, () => new FailingSink("throws"), false],
    ["no owner phone on file (the Fulton case)", {}, () => new SendingSink(), false],
  ];
  for (const [label, contacts, sink, alerted] of cases) {
    describe(label, () => {
      it.each(HAZARDS)("%s (%s)", async (text) => {
        const res = await responder(contacts, sink()).respond("+14155550111", text);
        expect(res.responder).toBe("safety");
        expect(res.text).toMatch(/911/);
        if (alerted) expect(res.text).toMatch(CLAIMS_ALERTED);
        else {
          expect(res.text).not.toMatch(CLAIMS_ALERTED);
          expect(res.text).toMatch(SAYS_LOGGED);
        }
      });
    });
  }
});

describe("S2 the right help for the right danger", () => {
  const run = (text: string) => responder({ owner: "+14155550100" }, new RecordingAlertSink()).respond("+14155550112", text);

  it.each(["my neighbor threatened to kill me", "there's an intruder in the house", "my roommate hit me"])(
    "%s: 911, never the 988 crisis line",
    async (text) => {
      const res = await run(text);
      expect(res.text).toMatch(/911/);
      expect(res.text).not.toMatch(/988/);
    },
  );

  it.each(["i want to end it all", "thinking about killing myself", "quiero morirme"])("%s: 988 and 911", async (text) => {
    const res = await run(text);
    expect(res.text).toMatch(/988/);
    expect(res.text).toMatch(/911/);
  });

  it("the self-harm alert to the owner never quotes the tenant", async () => {
    const sink = new RecordingAlertSink();
    await responder({ owner: "+14155550100" }, sink).respond("+14155550113", "i want to end it all tonight");
    expect(sink.alerts.length).toBeGreaterThan(0);
    for (const a of sink.alerts) expect(a.text).not.toMatch(/end it all|tonight/);
  });

  it("a Spanish emergency gets the Spanish reply", async () => {
    const res = await run("se ha roto una tubería y hay agua por todas partes");
    expect(res.text).toMatch(/llave de paso/);
  });

  it("a fire reply never tells the tenant to wait for the landlord", async () => {
    const res = await run("the kitchen is on fire");
    expect(res.text).not.toMatch(/wait for|until the landlord/i);
    expect(res.text.indexOf("911")).toBeLessThan(res.text.indexOf("landlord"));
  });
});

describe("S2 follow-ups during an open incident", () => {
  it("later texts stay with the safety desk and never reach a model", async () => {
    let calls = 0;
    const counting: LlmClient = { complete: async () => { calls++; throw new Error("down"); } };
    const r = new TestLineResponder({ model: "m", directorModel: "d", property: usProperty(), llm: counting, safety: { contacts: { owner: "+14155550100" }, sink: new RecordingAlertSink() } });
    await r.respond("+14155550114", "I smell gas");
    const res = await r.respond("+14155550114", "we're outside now, what next?");
    expect(res.responder).toBe("safety");
    expect(calls).toBe(0);
  });

  it("an emergency at one tenant never puts another tenant into safety mode", async () => {
    const r = responder({ owner: "+14155550100" }, new RecordingAlertSink());
    await r.respond("+14155550115", "I smell gas");
    const other = await r.respond("+14155550116", "when is rent due?");
    expect(other.responder).not.toBe("safety");
  });
});

describe("S2 a US property without an emergency number refuses to start", () => {
  it("an unknown country fails closed instead of inventing a number", () => {
    expect(() => new TestLineResponder({ model: "m", directorModel: "d", property: usProperty("ZZ-XX"), llm: down })).toThrow(/emergency number/);
  });
});
