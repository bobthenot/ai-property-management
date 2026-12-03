import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { maintenanceProposalV1 } from "../../../src/integrations/contracts/maintenance-proposal.js";
import { DIRECTOR_PROMPT } from "../../../src/intelligence/director.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../../src/intelligence/llm.js";
import {
  MAINTENANCE_PROMPT,
  indexPlaces,
  mergeIntake,
  missingRequired,
  newIntake,
  urgencyFromText,
} from "../../../src/intelligence/maintenance/index.js";
import type { MediaRef } from "../../../src/integrations/channels/types.js";
import { HttpMediaFetcher, InMemoryPhotoStore, downloadPhotos, sniffImageType, visionImages, type MediaFetcher } from "../../../src/intelligence/maintenance/photos.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";
import { TestLineResponder } from "../../../src/intelligence/test-line-responder.js";

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;
const BATHROOM_A = "00000000-0000-4000-8000-0000000000a3";
const KITCHEN = "00000000-0000-4000-8000-0000000000a4";
const FRIDGE = "00000000-0000-4000-8000-0000000000d1";

const BLANK = {
  reply: "",
  turn_kind: "details",
  language: "en",
  summary: "",
  category: "other",
  space_ids: [] as string[],
  asset_ids: [] as string[],
  location_text: "",
  since: "",
  worsening: "unknown",
  entry_permission: "unknown",
  pets: "",
  preferred_times: "",
  suggested_urgency: "routine",
};
type Out = Partial<typeof BLANK>;

/** Director sends everything to maintenance; the maintenance model answers from a script, one entry per call. */
class ScriptedLlm implements LlmClient {
  calls: LlmRequest[] = [];
  constructor(private readonly script: (Out | "refuse")[]) {}
  async complete(req: LlmRequest): Promise<LlmResult> {
    this.calls.push(req);
    if (req.system === DIRECTOR_PROMPT) {
      return { refused: false, text: JSON.stringify({ agent: "maintenance", hazard: "none", lease_topic: "other", confidence: 0.9, summary: "s" }) };
    }
    if (req.system.startsWith(MAINTENANCE_PROMPT.slice(0, 60))) {
      const next = this.script.shift() ?? {};
      if (next === "refuse") return { refused: true };
      return { refused: false, text: JSON.stringify({ ...BLANK, ...next }) };
    }
    throw new Error("unexpected prompt");
  }
  push(o: Out) {
    this.script.push(o);
  }
  maintenanceSystems() {
    return this.calls.filter((c) => c.system.startsWith(MAINTENANCE_PROMPT.slice(0, 60))).map((c) => c.system);
  }
}

const make = (llm: LlmClient) => new TestLineResponder({ model: "m", directorModel: "d", property, llm });
const LEAK = { summary: "Slow leak under the basin in the private bathroom", category: "plumbing", space_ids: [BATHROOM_A] };

describe("maintenance intake: code decides when a request is complete", () => {
  it("asks for entry permission in a private room before logging", async () => {
    const llm = new ScriptedLlm([
      { ...LEAK, reply: "Sorry to hear that. Can someone go in while you're out? Any pets?" },
      { ...LEAK, entry_permission: "yes", pets: "a cat" },
    ]);
    const bot = make(llm);
    const first = await bot.respond("+1", "the sink in my bathroom is leaking");
    expect(first.proposal).toBeUndefined();
    expect(first.maintenance?.status).toBe("collecting");
    expect(first.text).toContain("go in");

    const second = await bot.respond("+1", "yes that's fine, we have a cat");
    expect(second.responder).toBe("maintenance");
    expect(second.maintenance?.status).toBe("logged");
    expect(second.text).toMatch(/^Thanks, I've logged this for the landlord \(ref [0-9A-F]{6}\)\./);
    expect(maintenanceProposalV1.safeParse(second.proposal).success).toBe(true);
    expect(second.proposal).toMatchObject({ category: "plumbing", reportedSpaceIds: [BATHROOM_A], responsibility: "not_assessed" });
    expect(second.proposal?.safetySignals).toContain("water_leak");
    expect(second.maintenance).toMatchObject({ entryPermission: "yes", pets: "a cat", urgency: "urgent" });
  });

  it("logs a shared-kitchen problem without asking to enter", async () => {
    const llm = new ScriptedLlm([{ summary: "Fridge in the shared kitchen not cooling", category: "appliance", space_ids: [KITCHEN], asset_ids: [FRIDGE] }]);
    const r = await make(llm).respond("+1", "the fridge in the kitchen isn't cold");
    expect(r.maintenance?.status).toBe("logged");
    expect(r.proposal).toMatchObject({ reportedSpaceIds: [KITCHEN], reportedAssetIds: [FRIDGE] });
    expect(r.maintenance?.signals).toContain("fridge_not_cooling");
  });

  it("needs visit times when entry is refused", () => {
    const places = indexPlaces(property);
    const { intake } = mergeIntake(newIntake(), { summary: "leak", space_ids: [BATHROOM_A], entry_permission: "no" }, places);
    expect(missingRequired(intake, places)).toEqual(["times"]);
    const done = mergeIntake(intake, { preferred_times: "weekday mornings" }, places).intake;
    expect(missingRequired(done, places)).toEqual([]);
  });

  it("never sends a reply that claims the request is logged before it is", async () => {
    const llm = new ScriptedLlm([{ ...LEAK, reply: "All logged! Someone will come tomorrow." }]);
    const r = await make(llm).respond("+1", "bathroom sink leaking");
    expect(r.maintenance?.status).toBe("collecting");
    expect(r.text).toBe("Can someone go in if you're not home? Any pets?");
  });

  it("keeps only real ids, in the right list", () => {
    const places = indexPlaces(property);
    const { intake } = mergeIntake(newIntake(), { summary: "x", space_ids: [FRIDGE, "made-up", KITCHEN], asset_ids: [KITCHEN, FRIDGE] }, places);
    expect(intake.spaceIds).toEqual([KITCHEN]);
    expect(intake.assetIds).toEqual([FRIDGE]);
  });

  it("never lets an unknown erase something already known", () => {
    const places = indexPlaces(property);
    const a = mergeIntake(newIntake(), { summary: "leak", since: "Monday", entry_permission: "yes", category: "plumbing" }, places).intake;
    const b = mergeIntake(a, { summary: "", since: "", entry_permission: "unknown", category: "other" }, places).intake;
    expect(b).toMatchObject({ summary: "leak", since: "Monday", entryPermission: "yes", category: "plumbing" });
  });

  it("shows the model what is known and what is still needed", async () => {
    const llm = new ScriptedLlm([{ ...LEAK, since: "Monday" }, {}]);
    const bot = make(llm);
    await bot.respond("+1", "bathroom sink leaking since monday");
    await bot.respond("+1", "hmm");
    const sys = llm.maintenanceSystems()[1] ?? "";
    expect(sys).toContain("since: Monday");
    expect(sys).toContain("STILL NEEDED: whether someone may go in");
    expect(sys).toContain("Is it plugged in");
  });
});

describe("maintenance intake: photos", () => {
  it("attaches a texted photo as evidence without leaking its URL", async () => {
    const llm = new ScriptedLlm([{ ...LEAK }, { ...LEAK, entry_permission: "yes" }]);
    const bot = make(llm);
    await bot.respond("+1", "bathroom sink leaking");
    const r = await bot.respond("+1", "yes you can go in", [{ url: "https://media.example/secret-123.jpg", contentType: "image/jpeg" }]);
    expect(r.proposal?.evidenceRefs).toHaveLength(1);
    expect(r.proposal?.evidenceRefs[0]).toMatch(/^evidence:sms_media\/[0-9a-f]{32}$/);
    expect(JSON.stringify(r.proposal)).not.toContain("media.example");
    expect(r.text).not.toContain("text a photo");
    expect(llm.calls.at(-1)?.messages.at(-1)?.content).toContain("[Tenant sent 1 photo]");
  });
});

describe("maintenance intake: after the request is logged", () => {
  const logged = () => new ScriptedLlm([{ summary: "Fridge not cooling", category: "appliance", space_ids: [KITCHEN], asset_ids: [FRIDGE] }]);

  it("answers 'any update?' from code, with no new proposal", async () => {
    const llm = logged();
    const bot = make(llm);
    const first = await bot.respond("+1", "fridge in the kitchen is broken");
    (llm as unknown as { script: Out[] }).script.push({ turn_kind: "status_question", reply: "It's booked for Friday!" });
    const r = await bot.respond("+1", "any update?");
    expect(r.proposal).toBeUndefined();
    expect(r.text).toContain(`ref ${first.maintenance!.requestId.replace(/-/g, "").slice(0, 6).toUpperCase()}`);
    expect(r.text).not.toContain("Friday");
  });

  it("revises the same request when the tenant adds details", async () => {
    const llm = logged();
    const bot = make(llm);
    const first = await bot.respond("+1", "fridge in the kitchen is broken");
    (llm as unknown as { script: Out[] }).script.push({ summary: "Fridge not cooling", category: "appliance", space_ids: [KITCHEN], asset_ids: [FRIDGE], since: "Sunday night" });
    const r = await bot.respond("+1", "it started sunday night");
    expect(r.text).toMatch(/^Thanks, I've added that to your request/);
    expect(r.proposal?.correlationId).toBe(first.proposal?.correlationId);
    expect(r.proposal?.idempotencyKey).not.toBe(first.proposal?.idempotencyKey);
    expect(r.maintenance?.version).toBe(2);
  });

  it("revises a logged request when a photo arrives, even if the model calls it a status question", async () => {
    const llm = logged();
    const bot = make(llm);
    const first = await bot.respond("+1", "fridge in the kitchen is broken");
    (llm as unknown as { script: Out[] }).script.push({ turn_kind: "status_question" });
    const r = await bot.respond("+1", "", [{ url: "https://media.example/p.jpg", contentType: "image/jpeg" }]);
    expect(r.text).toMatch(/^Thanks, I've added that to your request/);
    expect(r.proposal?.evidenceRefs).toHaveLength(1);
    expect(r.proposal?.correlationId).toBe(first.proposal?.correlationId);
    expect(r.maintenance?.version).toBe(2);
  });

  it("starts a new request for a different problem", async () => {
    const llm = logged();
    const bot = make(llm);
    const first = await bot.respond("+1", "fridge in the kitchen is broken");
    (llm as unknown as { script: Out[] }).script.push({ turn_kind: "new_problem", ...LEAK, reply: "Can someone go in? Any pets?" });
    const r = await bot.respond("+1", "also my bathroom sink is leaking");
    expect(r.maintenance?.requestId).not.toBe(first.maintenance?.requestId);
    expect(r.maintenance?.status).toBe("collecting");
    expect(r.maintenance?.signals).not.toContain("fridge_not_cooling");
  });
});

describe("maintenance intake: urgency and safety", () => {
  it("marks an open repair emergency when the hazard screen fires, and keeps the safety reply", async () => {
    const llm = new ScriptedLlm([{ ...LEAK }]);
    const bot = make(llm);
    await bot.respond("+1", "bathroom sink leaking");
    const r = await bot.respond("+1", "now there's water everywhere");
    expect(r.responder).toBe("safety");
    // The safety desk's per-hazard reply goes out, and follow-ups stay with it while the incident is open.
    expect(r.text).toMatch(/call 112/);
    expect(r.maintenance).toMatchObject({ urgency: "emergency" });
    expect(r.maintenance?.signals).toContain("flooding");
  });

  it("never copies a personal-crisis signal onto a repair", async () => {
    const llm = new ScriptedLlm([{ ...LEAK }, {}]);
    const bot = make(llm);
    await bot.respond("+1", "bathroom sink leaking");
    const next = await bot.respond("+1", "i want to kill myself");
    expect(next.responder).toBe("safety");
    expect(next.maintenance?.signals.join(",")).not.toMatch(/self_harm|violence/);
    expect(next.maintenance?.urgency).not.toBe("emergency");
  });

  it("logs an emergency once it knows what and where, without waiting for access details", async () => {
    const llm = new ScriptedLlm([{ summary: "Building front door won't lock", category: "structure", location_text: "building front door", reply: "Can someone go in while you're out?" }]);
    const r = await make(llm).respond("+1", "the front door won't lock, the bolt doesn't move");
    expect(r.maintenance).toMatchObject({ status: "logged", urgency: "emergency" });
    expect(r.proposal?.safetySignals).toContain("security_lock");
    expect(r.text).toMatch(/If anyone is in danger, call 112\.$/);
  });

  it("answers a when-or-cost question in the fixed confirmation", async () => {
    const llm = new ScriptedLlm([{ summary: "Kitchen tap dripping", category: "plumbing", space_ids: [KITCHEN] }]);
    const r = await make(llm).respond("+1", "kitchen tap keeps dripping. when is someone coming and do I have to pay?");
    expect(r.maintenance?.status).toBe("logged");
    expect(r.text).toContain("will text you the visit time once it's booked");
    expect(r.text).toContain("The landlord will confirm any costs.");
  });

  it("keeps long replies under the limit by whole sentences, keeping the question", async () => {
    const long = `${"Thanks for the details on that. ".repeat(12)}Which room is it in?`;
    const r = await make(new ScriptedLlm([{ summary: "Light broken", category: "electrical", reply: long }])).respond("+1", "the light is broken");
    expect(r.text.length).toBeLessThanOrEqual(320);
    expect(r.text.endsWith("Which room is it in?")).toBe(true);
  });

  it("lets the model raise urgency but never lower the rules table", async () => {
    const llm = new ScriptedLlm([{ summary: "No hot water", category: "plumbing", space_ids: [KITCHEN], suggested_urgency: "routine" }]);
    const r = await make(llm).respond("+1", "there's no hot water in the kitchen");
    expect(r.maintenance?.urgency).toBe("urgent");
    expect(r.text).toContain("marked it urgent");
  });

  it.each([
    ["there's no hot water", "urgent", "no_hot_water"],
    ["the front door won't lock", "emergency", "security_lock"],
    ["I'm locked out", "emergency", "security_lock"],
    ["no power in the whole flat", "emergency", "no_power"],
    ["the toilet is blocked", "urgent", "toilet_unusable"],
    ["sin agua caliente desde ayer", "urgent", "no_hot_water"],
    ["la nevera no enfría", "urgent", "fridge_not_cooling"],
    ["the tap is dripping a bit", "routine", undefined],
    ["a cupboard door is loose", "routine", undefined],
  ])("rules table: %s", (text, urgency, signal) => {
    const r = urgencyFromText([text]);
    expect(r.urgency).toBe(urgency);
    if (signal) expect(r.signals).toContain(signal);
    else expect(r.signals).toEqual([]);
  });
});

describe("maintenance intake: language and failures", () => {
  it("confirms in Spanish when the tenant writes in Spanish", async () => {
    const llm = new ScriptedLlm([{ language: "es", summary: "Fridge not cooling", category: "appliance", space_ids: [KITCHEN], asset_ids: [FRIDGE] }]);
    const r = await make(llm).respond("+1", "la nevera de la cocina no funciona");
    expect(r.text).toMatch(/^Gracias, he registrado la incidencia/);
  });

  it("falls back safely when the model refuses", async () => {
    const r = await make(new ScriptedLlm(["refuse"])).respond("+1", "bathroom sink leaking");
    expect(r.text).toBe("Sorry, I can't help with that by text. The landlord will follow up.");
    expect(r.proposal).toBeUndefined();
  });
});

// ------------------------------------------------------------------ photos, dispatch hand-off, visit

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic", "latin1"), Buffer.alloc(4)]);

class Fetcher implements MediaFetcher {
  constructor(private readonly files: Record<string, Buffer>) {}
  async fetch(m: MediaRef) {
    const bytes = this.files[m.url];
    if (!bytes) throw new Error("media download failed: HTTP 404");
    return { bytes, contentType: m.contentType };
  }
}

describe("photos: download, look, store", () => {
  it("sniffs the real type from the bytes", () => {
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(HEIC)).toBe("image/heic");
    expect(sniffImageType(Buffer.from("<html>not an image</html>"))).toBeNull();
  });

  it("keeps real images, reports the rest, and shows Claude only the types it reads", async () => {
    const media = [
      { url: "https://m.example/a.jpg", contentType: "image/jpeg" },
      { url: "https://m.example/b.heic", contentType: "image/heic" },
      { url: "https://m.example/c.jpg", contentType: "image/jpeg" },
      { url: "https://m.example/gone.jpg", contentType: "image/jpeg" },
      { url: "https://m.example/v.mp4", contentType: "video/mp4" },
    ];
    const { photos, failures } = await downloadPhotos(media, new Fetcher({ "https://m.example/a.jpg": JPEG, "https://m.example/b.heic": HEIC, "https://m.example/c.jpg": Buffer.from("text") }));
    expect(photos.map((p) => p.mediaType)).toEqual(["image/jpeg", "image/heic"]);
    expect(failures).toEqual(["not a supported image", "media download failed: HTTP 404"]);
    expect(visionImages(photos)).toEqual([{ mediaType: "image/jpeg", data: JPEG.toString("base64") }]);
  });

  it("downloads over https only, retrying with the key on 401", async () => {
    const seen: (string | undefined)[] = [];
    const fetchImpl = (async (_u: URL, init: RequestInit) => {
      const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
      seen.push(auth);
      return auth ? new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg" } }) : new Response("", { status: 401 });
    }) as unknown as typeof fetch;
    const f = new HttpMediaFetcher({ bearerToken: "k", fetchImpl });
    expect((await f.fetch({ url: "https://m.example/a.jpg", contentType: "image/jpeg" })).bytes).toEqual(JPEG);
    expect(seen).toEqual([undefined, "Bearer k"]);
    await expect(f.fetch({ url: "http://m.example/a.jpg", contentType: "image/jpeg" })).rejects.toThrow(/https/);
    const big = new HttpMediaFetcher({ maxBytes: 4, fetchImpl: (async () => new Response(JPEG)) as unknown as typeof fetch });
    await expect(big.fetch({ url: "https://m.example/a.jpg", contentType: "image/jpeg" })).rejects.toThrow(/too large/);
  });

  it("passes the photo to the model, stores it once the request exists, and hands the logged request to dispatch once", async () => {
    const llm = new ScriptedLlm([
      { ...LEAK, reply: "Can someone go in while you're out? Any pets?" },
      { ...LEAK, entry_permission: "yes", pets: "none" },
      { turn_kind: "status_question" },
    ]);
    const photoStore = new InMemoryPhotoStore();
    const saved: string[] = [];
    const logged: string[] = [];
    const bot = new TestLineResponder({
      model: "m",
      directorModel: "d",
      property,
      llm,
      mediaFetcher: new Fetcher({ "https://m.example/leak.jpg": JPEG }),
      photoStore,
      maintenanceRecords: { save: async (_c, i) => void saved.push(i.status), recordProposal: async () => undefined },
      dispatcher: { onLogged: async (i, tenant) => void logged.push(`${i.requestId}:${tenant}`) },
    });
    await bot.respond("+1", "bathroom sink leaking", [{ url: "https://m.example/leak.jpg", contentType: "image/jpeg" }]);
    const call = llm.calls.find((c) => c.images?.length);
    expect(call?.images?.[0]).toEqual({ mediaType: "image/jpeg", data: JPEG.toString("base64") });
    expect(saved).toEqual(["collecting"]);
    const requestId = [...photoStore.photos.keys()][0];
    expect(requestId).toBeDefined();
    expect(photoStore.photos.get(requestId!)).toHaveLength(1);
    expect(logged).toEqual([]);

    const done = await bot.respond("+1", "yes go in, no pets");
    expect(done.text).toContain("I'm arranging the repair now and will text you the visit time once it's booked.");
    expect(logged).toEqual([`${requestId}:+1`]);

    const status = await bot.respond("+1", "any update?");
    expect(status.text).toContain("I'll text you the visit time once it's booked");
    expect(logged).toHaveLength(1);

    await bot.noteVisit("+1", requestId!, { start: "2099-01-01T09:00:00Z", end: "2099-01-01T11:00:00Z", who: "Ana Plumbing", when: "Thursday 1 January, between 10:00 and 12:00" });
    llm.push({ turn_kind: "status_question" });
    expect((await bot.respond("+1", "when are they coming?")).text).toContain("Ana Plumbing is coming Thursday 1 January");
  });

  it("tells the owner when the tenant can't do the booked time", async () => {
    const llm = new ScriptedLlm([{ ...LEAK, entry_permission: "yes", pets: "none" }]);
    const alerts: string[] = [];
    const bot = new TestLineResponder({ model: "m", directorModel: "d", property, llm, ownerNotifier: { notify: async (a) => (alerts.push(a.kind), { sent: true }) } });
    const r = await bot.respond("+1", "bathroom sink leaking, go in any time, no pets");
    await bot.noteVisit("+1", r.maintenance!.requestId, { start: "2099-01-01T09:00:00Z", end: "2099-01-01T11:00:00Z", who: "Ana", when: "Thursday" });
    const clash = await bot.respond("+1", "sorry I can't do Thursday, can we reschedule?");
    expect(clash.text).toContain("told the landlord that time doesn't work");
    expect(alerts).toEqual(["maintenance_visit_clash"]);
  });
});
