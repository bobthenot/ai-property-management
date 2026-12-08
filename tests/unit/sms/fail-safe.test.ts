import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { direct } from "../../../src/intelligence/director.js";
import { TEXTING_TIMEOUT_MS } from "../../../src/intelligence/governed-llm.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../../src/intelligence/llm.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";
import { InMemorySafetyIncidentStore, SafetyDesk, looksSpanish, type Incident } from "../../../src/intelligence/safety/index.js";
import { TestLineResponder } from "../../../src/intelligence/test-line-responder.js";

/**
 * Audit H4, H5, L1: the texting agents fail safe. Every model failure still
 * gives the tenant the emergency number (in their language) and flags the
 * landlord; a Spanish emergency is caught by code with no model at all; a
 * cut-off director answer is a failure, not a route; the safety timer never
 * throws.
 */

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;

const down: LlmClient = { complete: async () => { throw new Error("model_timeout"); } };
const responder = (llm: LlmClient) => new TestLineResponder({ model: "m", directorModel: "d", property, llm });
const emergency = () => property.property.jurisdictionCode.startsWith("ES") ? "112" : undefined;

describe("when every model is down", () => {
  it("an English text still gets the emergency number and flags the landlord", async () => {
    const r = await responder(down).respond("+15555550123", "can I get the oven looked at sometime?");
    expect(r.text).toMatch(/If anyone is in danger, call \S+/);
    expect(r.needsLandlord).toBe(true);
  });

  it("a Spanish text gets the same, in Spanish", async () => {
    const r = await responder(down).respond("+15555550124", "hola, la puerta del armario de la cocina está rota");
    expect(r.text).toMatch(/Si alguien está en peligro, llama al \S+/);
    expect(r.needsLandlord).toBe(true);
  });

  it("a Spanish emergency gets the Spanish safety reply from code, with no model call", async () => {
    let calls = 0;
    const counting: LlmClient = { complete: async () => { calls += 1; throw new Error("down"); } };
    const r = await responder(counting).respond("+15555550125", "huele a gas en todo el piso");
    expect(calls).toBe(0);
    expect(r.responder).toBe("safety");
    expect(r.text).toMatch(/Sal del edificio ahora/);
    if (emergency()) expect(r.text).toContain(emergency()!);
  });
});

describe("director answers that were cut off", () => {
  it("count as a failure instead of being parsed", async () => {
    const truncated: LlmClient = {
      complete: async (): Promise<LlmResult> => ({ refused: false, text: '{"agent":"maintenance","haz', truncated: true }),
    };
    const d = await direct(truncated, "d", "hay una fuga de agua debajo del fregadero");
    expect(d.summary).toMatch(/Director failed: truncated/);
  });

  it("leave room for thinking: the director asks for at least 1,500 tokens", async () => {
    const seen: LlmRequest[] = [];
    const spy: LlmClient = { complete: async (req) => { seen.push(req); throw new Error("stop"); } };
    await direct(spy, "d", "hello");
    expect(seen[0]!.maxTokens).toBeGreaterThanOrEqual(1500);
  });
});

describe("safety timer", () => {
  it("never throws when the store fails, and keeps going past a failing incident", async () => {
    const logged: unknown[][] = [];
    const store = new InMemorySafetyIncidentStore();
    const failing = Object.assign(Object.create(Object.getPrototypeOf(store)) as InMemorySafetyIncidentStore, store, {
      listOpen: async (): Promise<Incident[]> => { throw new Error("connection reset"); },
    });
    const desk = new SafetyDesk({ numbers: { emergency: "000", crisis: null }, propertyLabel: "P", store: failing, log: (...p) => logged.push(p) });
    await expect(desk.tick()).resolves.toBeUndefined();
    expect(logged.length).toBe(1);

    const conflicting = new InMemorySafetyIncidentStore();
    const desk2 = new SafetyDesk({ numbers: { emergency: "000", crisis: null }, propertyLabel: "P", store: conflicting, now: () => new Date("2026-12-08T10:00:00Z"), log: (...p) => logged.push(p) });
    await desk2.handle("+15555550126", "there's a fire", ["fire_or_smoke"]);
    conflicting.save = async () => { throw new Error("version_conflict"); };
    const later = new SafetyDesk({ numbers: { emergency: "000", crisis: null }, propertyLabel: "P", store: conflicting, now: () => new Date("2026-12-08T11:00:00Z"), log: (...p) => logged.push(p) });
    await expect(later.tick()).resolves.toBeUndefined();
  });
});

describe("timeouts and language", () => {
  it("texting calls time out in seconds, not minutes", () => {
    expect(TEXTING_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });
  it("tells Spanish from English", () => {
    expect(looksSpanish("hay una fuga de agua en la cocina")).toBe(true);
    expect(looksSpanish("my kitchen tap is leaking")).toBe(false);
  });
});
