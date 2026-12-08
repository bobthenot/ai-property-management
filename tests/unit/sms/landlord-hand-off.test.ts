import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { landlordFollowUpReason, LANDLORD_FOLLOW_UP_PREFIX } from "../../../src/integrations/contracts/landlord-follow-up.js";
import type { LlmClient } from "../../../src/intelligence/llm.js";
import { RecordingOwnerNotifier } from "../../../src/intelligence/owner-notifier.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";
import { SafetyDesk, safetyReply } from "../../../src/intelligence/safety/index.js";
import { RecordingFollowUpStore, TestLineResponder, type LandlordFollowUpStore } from "../../../src/intelligence/test-line-responder.js";

/**
 * Audit H3: "the landlord will follow up" must be true. Each hand-off is saved
 * for the owner's Inbox and texted to the owner; the tenant hears it was passed
 * on only when one of those worked. Safety texts say "I've alerted the
 * landlord" only when the owner alert actually went out.
 */

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;

const down: LlmClient = { complete: async () => { throw new Error("model_timeout"); } };
const broken: LandlordFollowUpStore = { record: async () => { throw new Error("db down"); } };

describe("landlord hand-off", () => {
  it("is saved for the owner and texted to them", async () => {
    const followUps = new RecordingFollowUpStore();
    const ownerNotifier = new RecordingOwnerNotifier({ sent: true });
    const r = await new TestLineResponder({ model: "m", directorModel: "d", property, llm: down, followUps, ownerNotifier }).respond("+15555550101", "when is the bin day?");
    expect(r.handOff).toEqual({ saved: true, notified: true });
    expect(r.text).toMatch(/landlord will follow up/);
    expect(followUps.items).toEqual([{ contact: "+15555550101", reason: expect.stringContaining('They wrote: "when is the bin day?"') }]);
    expect(ownerNotifier.alerts[0]).toMatchObject({ kind: "landlord_follow_up" });
    expect(ownerNotifier.alerts[0]!.text).toContain("a tenant is waiting for your reply");
  });

  it("still tells the tenant it was passed on when only the Inbox item was saved", async () => {
    const r = await new TestLineResponder({ model: "m", directorModel: "d", property, llm: down, followUps: new RecordingFollowUpStore() }).respond("+15555550102", "when is the bin day?");
    expect(r.handOff).toEqual({ saved: true, notified: false });
    expect(r.text).toMatch(/landlord will follow up/);
  });

  it("never claims it was passed on when nothing was saved or sent", async () => {
    for (const opts of [{}, { followUps: broken }, { followUps: broken, ownerNotifier: new RecordingOwnerNotifier({ sent: false, reason: "no owner phone configured" }) }]) {
      const r = await new TestLineResponder({ model: "m", directorModel: "d", property, llm: down, ...opts }).respond("+15555550103", "when is the bin day?");
      expect(r.handOff).toEqual({ saved: false, notified: false });
      expect(r.text).not.toMatch(/follow up|passed it|alerted|let the landlord know/i);
      expect(r.text).toMatch(/can't pass it on.*contact them directly.*call \S+/);
    }
  });

  it("answers in Spanish when the tenant wrote in Spanish", async () => {
    const r = await new TestLineResponder({ model: "m", directorModel: "d", property, llm: down, followUps: broken }).respond("+15555550104", "hola, ¿cuándo pasan a recoger la basura?");
    expect(r.text).toMatch(/no puedo pasárselo al propietario/);
  });
});

describe("the follow-up reason", () => {
  it("starts with the Inbox prefix, quotes the tenant, and is clean text of at most 500 characters", () => {
    const r = landlordFollowUpReason("why\u0007 it\nhappened", `x${"y".repeat(1000)}\u0000`);
    expect(r.startsWith(LANDLORD_FOLLOW_UP_PREFIX)).toBe(true);
    expect(r.length).toBeLessThanOrEqual(500);
    expect(r).toBe(r.trim());
    expect(r).not.toMatch(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/);
  });
});

describe("safety replies", () => {
  const n = { emergency: "112", crisis: "024" };
  it("say the landlord was alerted only when the alert was sent", () => {
    expect(safetyReply("gas", n, "en", true)).toContain("I've alerted the landlord");
    expect(safetyReply("gas", n, "en", false)).not.toMatch(/alerted|let the landlord know/);
    expect(safetyReply("violence", n, "en", false)).not.toMatch(/let the landlord know/);
    expect(safetyReply("gas", n, "es", false)).not.toMatch(/He avisado/);
  });

  it("follow the owner alert's real outcome at the desk", async () => {
    const sent = new SafetyDesk({ numbers: n, propertyLabel: "P", contacts: { owner: "+15555550199" }, sink: { send: async () => ({ sent: true }) } });
    expect((await sent.handle("+1", "I smell gas", ["gas"])).text).toContain("I've alerted the landlord");
    const noOwner = new SafetyDesk({ numbers: n, propertyLabel: "P" });
    expect((await noOwner.handle("+2", "I smell gas", ["gas"])).text).toContain("I've logged this as urgent");
    const failing = new SafetyDesk({ numbers: n, propertyLabel: "P", contacts: { owner: "+15555550199" }, sink: { send: async () => { throw new Error("down"); } } });
    const r = await failing.handle("+3", "I smell gas", ["gas"]);
    expect(r.text).not.toContain("alerted");
    expect((await failing.handle("+3", "false alarm, all good now", [])).text).not.toMatch(/let the landlord know/);
  });
});
