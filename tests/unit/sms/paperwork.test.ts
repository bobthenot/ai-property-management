import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";

import { DIRECTOR_PROMPT } from "../../../src/intelligence/director.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../../src/intelligence/llm.js";
import type { LeaseRulesV1 } from "../../../src/integrations/contracts/lease-rules.js";
import type { OwnerAlert, OwnerNotifier } from "../../../src/intelligence/owner-notifier.js";
import {
  agreementPdf,
  handleFormRoute,
  InMemoryPaperworkStore,
  isYes,
  PaperworkDesk,
  renderFormPage,
  STARTER_TEMPLATES,
} from "../../../src/intelligence/paperwork/index.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";
import { TestLineResponder } from "../../../src/intelligence/test-line-responder.js";

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;

const RULES: LeaseRulesV1 = {
  schemaVersion: 1,
  propertyId: property.property.id,
  leaseVersion: { id: "00000000-0000-4000-8000-00000000f001", title: "Test lease", sourceSha256: "a".repeat(64), verificationStatus: "proposed" },
  extractedBy: { agentId: "lease-rules-extractor", agentVersion: "0.1", model: "m" },
  extractedAt: "2026-12-03T00:00:00.000Z",
  rules: [
    { id: "R1", topic: "pets", clause: "Clause 9", effect: "needs_consent", statement: "Pets need the landlord's written consent.", evidence: [{ locator: "p. 3", excerpt: "No pets without written consent." }], verificationStatus: "verified" },
    { id: "R2", topic: "smoking", clause: "Clause 10", effect: "not_allowed", statement: "No smoking inside.", evidence: [{ locator: "p. 3", excerpt: "No smoking." }], verificationStatus: "verified" },
  ],
};

/** Fake Claude: the director routes pets and smoking to the lease agent; the lease agent cites every rule it was given. */
class FakeLlm implements LlmClient {
  calls: LlmRequest[] = [];
  constructor(private readonly leaseReply = "Yes, pets are OK with the landlord's sign-off.") {}
  async complete(req: LlmRequest): Promise<LlmResult> {
    this.calls.push(req);
    const last = String(req.messages.at(-1)?.content ?? "");
    if (req.system === DIRECTOR_PROMPT) {
      const msg = last.split("New message from the tenant:\n").at(-1) ?? "";
      const topic = /smok/.test(msg) ? "smoking" : /dog|pet|perro/.test(msg) ? "pets" : "other";
      return { refused: false, text: JSON.stringify({ agent: topic === "other" ? "general" : "lease", hazard: "none", lease_topic: topic, confidence: 0.9, summary: "s" }) };
    }
    if (req.system.startsWith("You answer tenants")) {
      const ids = [...req.system.matchAll(/^(R\d+) /gm)].map((m) => m[1]);
      return { refused: false, text: JSON.stringify({ reply: this.leaseReply, rule_ids: ids, section_ids: [], cite: false }) };
    }
    return { refused: false, text: JSON.stringify({ reply: "general reply", needs_landlord: false, reason: "" }) };
  }
}

class Owner implements OwnerNotifier {
  alerts: OwnerAlert[] = [];
  async notify(a: OwnerAlert) {
    this.alerts.push(a);
    return { sent: true as const };
  }
}

const setup = (opts: { published?: boolean; leaseReply?: string } = {}) => {
  const store = new InMemoryPaperworkStore();
  if (opts.published) store.publish("pet", STARTER_TEMPLATES.pet.en);
  const owner = new Owner();
  const desk = new PaperworkDesk({ store, owner, baseUrl: "https://forms.example.test" });
  const llm = new FakeLlm(opts.leaseReply);
  const responder = new TestLineResponder({ model: "m", directorModel: "d", property, llm, leaseRules: RULES, paperwork: desk });
  return { store, owner, desk, llm, responder };
};

const linkToken = (text: string) => /\/f\/([A-Za-z0-9_-]+)/.exec(text)![1]!;

describe("paperwork: the tenant asks for something that needs the landlord's OK", () => {
  it("offers to ask, and a yes records one request without a model call", async () => {
    const { responder, llm, store, owner } = setup();
    const first = await responder.respond("+15555550100", "can I get a dog?");
    expect(first.text).toMatch(/Want me to ask the landlord/);
    const calls = llm.calls.length;
    const yes = await responder.respond("+15555550100", "yes please");
    expect(llm.calls.length).toBe(calls);
    expect(yes.consentRequestId).toBeDefined();
    expect(yes.text).toMatch(/asked the landlord/);
    expect(yes.text).not.toMatch(/approved|you can/i);
    expect(store.requests).toHaveLength(1);
    expect(store.requests[0]).toMatchObject({ request_type: "pet", summary: "can I get a dog?", status: "requested" });
    expect(owner.alerts.at(-1)?.text).toMatch(/asking about a pet.*Approve or decline it in the app/);
  });

  it("does not offer for rules that don't need consent", async () => {
    const { responder, store } = setup({ leaseReply: "No, smoking isn't allowed inside." });
    await responder.respond("+15555550101", "can I smoke inside?");
    await responder.respond("+15555550101", "yes");
    expect(store.requests).toHaveLength(0);
  });

  it("lets the offer lapse on anything but yes", async () => {
    const { responder, store } = setup();
    await responder.respond("+15555550102", "can I get a dog?");
    await responder.respond("+15555550102", "no thanks, just wondering");
    await responder.respond("+15555550102", "yes");
    expect(store.requests).toHaveLength(0);
  });

  it("joins an open request instead of opening a second", async () => {
    const { responder, store } = setup();
    await responder.respond("+15555550103", "can I get a dog?");
    await responder.respond("+15555550103", "yes");
    await responder.respond("+15555550103", "can I get a dog?");
    const again = await responder.respond("+15555550103", "sure");
    expect(store.requests).toHaveLength(1);
    expect(again.text).toMatch(/already got your pet request/);
  });

  it("answers in Spanish when asked in Spanish", async () => {
    const { responder, store } = setup({ leaseReply: "Sí, con el visto bueno del propietario." });
    const first = await responder.respond("+15555550104", "¿puedo tener un perro?");
    expect(first.text).toMatch(/¿Quieres que se lo pida al propietario\?/);
    const yes = await responder.respond("+15555550104", "sí");
    expect(yes.text).toMatch(/se lo he pedido al propietario/);
    expect(store.requests[0]?.language).toBe("es");
  });
});

describe("paperwork: forms", () => {
  it("with a published form, proposes the link for the owner to approve and never sends it", async () => {
    const { responder, store, owner } = setup({ published: true });
    await responder.respond("+15555550110", "can I get a dog?");
    const yes = await responder.respond("+15555550110", "yes");
    expect(yes.text).toMatch(/short form to sign once they give it the OK/);
    expect(store.proposals).toHaveLength(1);
    expect(store.proposals[0]!.payload).toMatchObject({ channel: "sms", to: "+15555550110" });
    expect(String(store.proposals[0]!.payload.text)).toMatch(/^Here's the Pet agreement from the landlord: https:\/\/forms\.example\.test\/f\/[A-Za-z0-9_-]{30,}/);
    expect(owner.alerts.at(-1)?.text).toMatch(/approve the text in your inbox/);
  });

  it("proposes the form later, once the owner publishes one, and only once", async () => {
    const { responder, store, desk } = setup();
    await responder.respond("+15555550111", "can I get a dog?");
    await responder.respond("+15555550111", "yes");
    expect(await desk.tick()).toBe(0);
    store.publish("pet", STARTER_TEMPLATES.pet.en);
    expect(await desk.tick()).toBe(1);
    expect(await desk.tick()).toBe(0);
  });

  it("the link shows nothing until the owner's approved send, then takes one signature for the exact words", async () => {
    const { responder, store, desk, owner } = setup({ published: true });
    await responder.respond("+15555550112", "can I get a dog?");
    await responder.respond("+15555550112", "yes");
    const token = linkToken(String(store.proposals[0]!.payload.text));
    expect(await desk.view(token)).toBeNull();
    store.markSent(store.requests[0]!.id);
    const v = (await desk.view(token))!;
    expect(v.title).toBe("Pet agreement");
    const answers = { pet_name: "Luna", species_breed: "dog, Labrador", vaccinated: "yes" };
    expect(await desk.sign(token, { name: "Rosa Fixture", answers, agreementSha256: v.agreementSha256, agree: false })).toBe("invalid");
    expect(await desk.sign(token, { name: "Rosa Fixture", answers, agreementSha256: "b".repeat(64), agree: true })).toBe("agreement_changed");
    expect(await desk.sign(token, { name: "Rosa Fixture", answers: { pet_name: "Luna" }, agreementSha256: v.agreementSha256, agree: true })).toBe("invalid");
    expect(await desk.sign(token, { name: "Rosa Fixture", answers, agreementSha256: v.agreementSha256, agree: true })).toBeNull();
    expect(await desk.sign(token, { name: "Rosa Fixture", answers, agreementSha256: v.agreementSha256, agree: true })).toBe("already_signed");
    expect(owner.alerts.at(-1)?.text).toMatch(/Rosa Fixture signed the Pet agreement/);
  });

  it("without a base URL, no link is prepared", async () => {
    const store = new InMemoryPaperworkStore();
    store.publish("pet", STARTER_TEMPLATES.pet.en);
    const desk = new PaperworkDesk({ store });
    const r = await desk.request("+15555550113", "pet", "dog?", "en");
    expect(r.formProposed).toBe(false);
    expect(store.proposals).toHaveLength(0);
  });
});

describe("paperwork: the page and the PDF", () => {
  const view = {
    requestId: "00000000-0000-4000-8000-0000000000aa",
    requestType: "pet" as const,
    status: "signed" as const,
    expired: false,
    language: "en" as const,
    propertyLabel: "Fixture <home>",
    title: "Pet agreement",
    templateVersion: 2,
    questions: STARTER_TEMPLATES.pet.en.questions,
    agreement: STARTER_TEMPLATES.pet.en.agreement,
    agreementSha256: createHash("sha256").update(STARTER_TEMPLATES.pet.en.agreement).digest("hex"),
    formSentAt: "2026-12-08T09:00:00Z",
    decidedAt: null,
    signatures: [{ signerKind: "tenant" as const, signerName: "Rosa (Fixture)", answers: { pet_name: "Luna", vaccinated: "yes" }, signedAt: "2026-12-08T09:05:00Z", agreementSha256: "c".repeat(64) }],
  };

  it("escapes what it shows and posts, never links, the signature", () => {
    const unsigned = renderFormPage("t".repeat(32), { ...view, status: "form_sent", signatures: [] });
    expect(unsigned).toContain("Fixture &lt;home&gt;");
    expect(unsigned).toMatch(/<form method="post" action="\/f\/t{32}">/);
    expect(unsigned).toContain(`name="sha" value="${view.agreementSha256}"`);
    expect(unsigned).not.toMatch(/<script/);
    const signed = renderFormPage("t".repeat(32), view);
    expect(signed).not.toMatch(/<form/);
    expect(signed).toMatch(/Signed by Rosa \(Fixture\)/);
  });

  it("builds a valid PDF with the signature and the agreement hash", () => {
    const pdf = agreementPdf(view).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(pdf).toContain("Rosa \\(Fixture\\)");
    expect(pdf).toContain(view.agreementSha256);
    // The cross-reference offsets point at the objects.
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe("xref");
    const first = /0000000000 65535 f \n(\d{10})/.exec(pdf)![1]!;
    expect(pdf.slice(Number(first), Number(first) + 7)).toBe("1 0 obj");
  });
});

describe("paperwork: yes", () => {
  it("knows a short yes from anything else", () => {
    for (const y of ["yes", "Yes please", "sure", "ok", "yeah go ahead", "sí", "Claro", "vale"]) expect(isYes(y), y).toBe(true);
    for (const n of ["no", "nope", "not now", "yesterday the sink broke", "what would it cost?", "no gracias"]) expect(isYes(n), n).toBe(false);
  });
});

describe("paperwork: the link page over HTTP", () => {
  it("shows the form, takes the signature by POST, then serves the signed PDF", async () => {
    const { responder, store, desk } = setup({ published: true });
    await responder.respond("+15555550120", "can I get a dog?");
    await responder.respond("+15555550120", "yes");
    const token = linkToken(String(store.proposals[0]!.payload.text));
    const server = createServer((req, res) => {
      void handleFormRoute(req, res, desk).then((handled) => {
        if (!handled) res.writeHead(404).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await fetch(`${base}/f/${token}`)).status).toBe(404); // not sent yet
      store.markSent(store.requests[0]!.id);
      const page = await fetch(`${base}/f/${token}`);
      expect(page.status).toBe(200);
      expect(page.headers.get("referrer-policy")).toBe("no-referrer");
      const html = await page.text();
      const sha = /name="sha" value="([0-9a-f]{64})"/.exec(html)![1]!;
      expect((await fetch(`${base}/f/${token}/pdf`)).status).toBe(404); // nothing signed yet
      const body = new URLSearchParams({ sha, name: "Rosa Fixture", agree: "yes", a_pet_name: "Luna", a_species_breed: "dog", a_vaccinated: "yes" });
      const signed = await fetch(`${base}/f/${token}`, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } });
      expect(await signed.text()).toMatch(/signed and on its way to the landlord/);
      expect(store.requests[0]!.status).toBe("signed");
      const pdf = await fetch(`${base}/f/${token}/pdf`);
      expect(pdf.headers.get("content-type")).toBe("application/pdf");
      expect(Buffer.from(await pdf.arrayBuffer()).toString("latin1")).toContain("Rosa Fixture");
      expect((await fetch(`${base}/f/${"x".repeat(32)}`)).status).toBe(404);
    } finally {
      server.close();
    }
  });
});
