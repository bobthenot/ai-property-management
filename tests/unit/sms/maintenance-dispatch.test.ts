import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { contactMatchV1, type ContactMatchV1 } from "../../../src/integrations/contracts/maintenance-contacts.js";
import type { LeaseRulesV1 } from "../../../src/integrations/contracts/lease-rules.js";
import { EmailSender, FakeEmailProvider } from "../../../src/integrations/email/provider.js";
import { canSendSms } from "../../../src/integrations/sms/consent.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../../src/intelligence/llm.js";
import { InMemoryMaintenanceContacts } from "../../../src/intelligence/maintenance/contacts.js";
import { Dispatcher, readAnswer, type VisitBooked } from "../../../src/intelligence/maintenance/dispatch.js";
import { InMemoryDispatchStore } from "../../../src/intelligence/maintenance/dispatch-store.js";
import { InMemoryOutboundApprovals } from "../../../src/intelligence/outbound-approvals.js";
import { newIntake, type MaintenanceIntake } from "../../../src/intelligence/maintenance/intake.js";
import { renderJobPage } from "../../../src/intelligence/maintenance/job-page.js";
import { statusText } from "../../../src/intelligence/maintenance/replies.js";
import { SCHEDULE_PROMPT, checkWindow, entryNotice, noticeHoursIn, zonedToUtc } from "../../../src/intelligence/maintenance/scheduling.js";
import type { OwnerAlert, OwnerNotifier } from "../../../src/intelligence/owner-notifier.js";
import type { PropertyContextV1 } from "../../../src/intelligence/property-context.js";

const property = JSON.parse(
  readFileSync(new URL("../../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
) as PropertyContextV1;
const TZ = property.property.timezone; // Europe/Madrid
const KITCHEN = "00000000-0000-4000-8000-0000000000a4";
const TENANT = "+34600000001";
const PLUMBER = "+34600000010";
const HANDY = "+34600000011";
/** Monday 7 Dec 2026, 09:00 in Madrid. */
const NOW = new Date("2026-12-07T08:00:00Z");

const rule = (id: string, topic: string, statement: string, clause: string | null = null, verificationStatus = "verified") => ({
  id, topic, clause, statement, effect: "required", evidence: [{ locator: "p. 1", excerpt: "fictional" }], verificationStatus,
});
const leaseRules = (rules: ReturnType<typeof rule>[]) =>
  ({ schemaVersion: 1, propertyId: property.property.id, rules }) as unknown as LeaseRulesV1;

describe("lease notice of entry", () => {
  it("reads hours and days from a rule that talks about notice", () => {
    expect(noticeHoursIn("The landlord must give at least 24 hours' notice before entering.")).toBe(24);
    expect(noticeHoursIn("Entry for repairs needs two days notice in writing.")).toBe(48);
    expect(noticeHoursIn("Give forty-eight (48) hours notice.")).toBe(48);
    expect(noticeHoursIn("The tenant must keep the garden tidy for 2 days.")).toBeNull();
  });

  it("takes the longest notice from entry and repair rules, skipping rejected ones", () => {
    const n = entryNotice(
      leaseRules([
        rule("R1", "entry_and_access", "Landlord gives 24 hours notice before entry.", "Clause 9"),
        rule("R2", "repairs_and_maintenance", "Repairs need 48 hours notice.", "Clause 11"),
        rule("R3", "entry_and_access", "Landlord gives 7 days notice.", "Clause 12", "rejected"),
        rule("R4", "pets", "Pets need 30 days notice."),
      ]),
      "routine",
    );
    expect(n).toEqual({ hours: 48, source: "lease", clause: "Clause 11", ruleId: "R2" });
  });

  it("falls back to 24 hours, and needs none for an emergency", () => {
    expect(entryNotice(undefined, "routine")).toEqual({ hours: 24, source: "default" });
    expect(entryNotice(leaseRules([rule("R1", "entry_and_access", "Landlord gives 24 hours notice.")]), "emergency")).toEqual({ hours: 0, source: "emergency" });
  });
});

describe("visit times", () => {
  it("converts local times in the property's zone, across daylight saving", () => {
    expect(zonedToUtc("2026-12-08T10:00", TZ)!.toISOString()).toBe("2026-12-08T09:00:00.000Z");
    expect(zonedToUtc("2026-07-08T10:00", TZ)!.toISOString()).toBe("2026-07-08T08:00:00.000Z");
    expect(zonedToUtc("tomorrow", TZ)).toBeNull();
  });

  it("checks notice, length and how far out in code", () => {
    const notice = { hours: 24, source: "lease" as const };
    expect(checkWindow("2026-12-07T15:00", "2026-12-07T17:00", true, NOW, TZ, notice).kind).toBe("too_early");
    expect(checkWindow("2026-12-09T09:00", "2026-12-09T20:00", true, NOW, TZ, notice).kind).toBe("unclear");
    expect(checkWindow("2027-03-01T09:00", "", true, NOW, TZ, notice).kind).toBe("unclear");
    const ok = checkWindow("2026-12-09T09:00", "", true, NOW, TZ, notice);
    expect(ok.kind === "window" && ok.end.getTime() - ok.start.getTime()).toBe(2 * 3600_000);
  });
});

describe("maintenance person's answers", () => {
  it("reads YES and NO, codes included, and leaves anything else to the owner", () => {
    expect(readAnswer("yes")).toBe("yes");
    expect(readAnswer("Yes I can do it")).toBe("yes");
    expect(readAnswer("no")).toBe("no");
    expect(readAnswer("x", "NO")).toBe("no");
    expect(readAnswer("No problem, I can come Thursday")).toBeNull();
    expect(readAnswer("yes but I can't until next week")).toBeNull();
    expect(readAnswer("how much does it pay?")).toBeNull();
  });

  it("lets jobs go to contacts by SMS unless they opted out", () => {
    expect(canSendSms("pending", "vendor").allowed).toBe(true);
    expect(canSendSms("opted_out", "vendor").allowed).toBe(false);
  });
});

// ------------------------------------------------------------------ dispatcher

const contact = (name: string, id: string, method: "sms" | "email", address: string): ContactMatchV1 =>
  contactMatchV1.parse({
    contactId: id,
    partyId: id.replace(/.$/, "f"),
    name,
    kind: "organization",
    status: "active",
    version: 1,
    allProperties: true,
    notes: null,
    methods: [{ method, address, rank: 1, availability: "any_time", label: null }],
    services: [{ category: "plumbing", urgencies: ["routine", "urgent", "emergency"], priority: 1, notes: null }],
    propertyIds: [],
    priority: 1,
    urgencies: ["routine", "urgent", "emergency"],
    serviceNotes: null,
    contactNow: { method, address, availability: "any_time", label: null },
  });

/** Reads proposed times from a script, one entry per call. */
class TimeLlm implements LlmClient {
  calls: LlmRequest[] = [];
  constructor(private readonly script: object[]) {}
  async complete(req: LlmRequest): Promise<LlmResult> {
    this.calls.push(req);
    if (!req.system.startsWith(SCHEDULE_PROMPT.slice(0, 60))) throw new Error("unexpected prompt");
    return { refused: false, text: JSON.stringify({ kind: "other", start: "", end: "", fits_tenant_times: true, ...(this.script.shift() ?? {}) }) };
  }
}

class Owner implements OwnerNotifier {
  alerts: OwnerAlert[] = [];
  async notify(a: OwnerAlert) {
    this.alerts.push(a);
    return { sent: true as const };
  }
}

function setup(opts: { contacts?: ContactMatchV1[]; llm?: object[]; rules?: LeaseRulesV1; failTo?: string[]; throwTo?: string[]; email?: boolean; intake?: Partial<MaintenanceIntake> } = {}) {
  let now = NOW;
  const clock = () => now;
  const store = new InMemoryDispatchStore(property.property.id, clock);
  const sms: { to: string; body: string; purpose: string }[] = [];
  const owner = new Owner();
  const emailProvider = new FakeEmailProvider();
  const booked: VisitBooked[] = [];
  const contacts = opts.contacts ?? [contact("Ana Plumbing", "00000000-0000-4000-8000-000000000c01", "sms", PLUMBER), contact("Handy Co", "00000000-0000-4000-8000-000000000c02", "sms", HANDY)];
  const llm = new TimeLlm(opts.llm ?? []);
  const approvals = new InMemoryOutboundApprovals(property.property.id);
  const d = new Dispatcher({
    property,
    store,
    approvals,
    contacts: new InMemoryMaintenanceContacts(() => contacts),
    sms: async (to, body, purpose) => {
      if (opts.failTo?.includes(to)) return { sent: false, reason: "carrier rejected" };
      if (opts.throwTo?.includes(to)) throw new Error("socket hang up");
      sms.push({ to, body, purpose });
      return { sent: true };
    },
    ...(opts.email ? { email: new EmailSender(emailProvider, { from: "jobs@example.test", liveSends: true, allowedAddresses: ["fix@example.test"] }) } : {}),
    owner,
    publicBaseUrl: "https://line.example.test",
    ...(opts.rules ? { leaseRules: opts.rules } : {}),
    llm,
    model: "small",
    onVisitBooked: async (_t, _r, v) => void booked.push(v),
    now: clock,
  });
  const intake: MaintenanceIntake = {
    ...newIntake(NOW),
    status: "logged",
    version: 1,
    loggedAt: NOW.toISOString(),
    summary: "Kitchen tap dripping",
    category: "plumbing",
    spaceIds: [KITCHEN],
    entryPermission: "no",
    pets: "a cat",
    preferredTimes: "weekday mornings",
    ...opts.intake,
  };
  store.addRequest(intake.requestId, {
    summary: intake.summary,
    category: intake.category,
    urgency: intake.urgency,
    language: intake.language,
    tenantAddress: TENANT,
    spaceIds: intake.spaceIds,
    assetIds: intake.assetIds,
    details: { entryPermission: intake.entryPermission, pets: intake.pets, preferredTimes: intake.preferredTimes, locationText: "", photoRefs: [], signals: intake.signals },
    loggedAt: intake.loggedAt ?? null,
  });
  return { d, store, approvals, sms, owner, emailProvider, booked, llm, intake, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

/** Phase 2: the owner approves every pending offer in the app, then the runtime sends them. */
async function ownerApproves(t: ReturnType<typeof setup>) {
  t.approvals.approveAll();
  await t.d.executeApproved();
}
async function offered(t: ReturnType<typeof setup>) {
  await t.d.onLogged(t.intake, TENANT);
  await ownerApproves(t);
}

const codeIn = (body: string) => /Reply YES ([A-Z0-9]{4})/.exec(body)![1]!;
const tokenIn = (body: string) => /\/j\/([A-Za-z0-9_-]+)/.exec(body)![1]!;

describe("dispatch: the job goes to the maintenance person once the owner approves", () => {
  it("texts the first contact the job, with a reply code and link, and copies the owner; only once", async () => {
    const t = setup();
    await t.d.onLogged(t.intake, TENANT);
    await t.d.onLogged(t.intake, TENANT);
    await ownerApproves(t);
    expect(t.sms).toHaveLength(1);
    const offer = t.sms[0]!;
    expect(offer).toMatchObject({ to: PLUMBER, purpose: "vendor" });
    expect(offer.body).toContain("Kitchen tap dripping");
    expect(offer.body).toContain("Tenant must be home");
    expect(offer.body).toContain("Pets: a cat");
    expect(offer.body).toMatch(/https:\/\/line\.example\.test\/j\/[A-Za-z0-9_-]{30,}/);
    expect(offer.body).not.toContain(TENANT);
    expect(t.owner.alerts.map((a) => a.kind)).toEqual(["maintenance_approval_needed", "maintenance_sent"]);
    expect(t.owner.alerts[0]!.text).toContain("Ana Plumbing");
  });

  it("on YES asks for a time, stating the lease's notice and the tenant's times", async () => {
    const t = setup({ rules: leaseRules([rule("R7", "entry_and_access", "The landlord must give 48 hours notice before entry.", "Clause 7")]) });
    await offered(t);
    const r = await t.d.onVendorText(PLUMBER, `YES ${codeIn(t.sms[0]!.body)}`);
    expect(r.handled).toBe(true);
    expect(r.reply).toContain("2 days' notice");
    expect(r.reply).toContain("Wed 9 Dec");
    expect(r.reply).toContain("weekday mornings");
    expect(t.store.rows[0]!.status).toBe("accepted");
    expect(t.owner.alerts.at(-1)!.kind).toBe("maintenance_accepted");
  });

  it("sends a time that's too early back, then books one that fits and gives the tenant notice of entry", async () => {
    const t = setup({
      rules: leaseRules([rule("R7", "entry_and_access", "The landlord must give 24 hours notice before entry.", "Clause 7")]),
      llm: [
        { kind: "proposed_time", start: "2026-12-07T15:00", end: "2026-12-07T17:00" },
        { kind: "proposed_time", start: "2026-12-08T10:00", end: "2026-12-08T12:00" },
      ],
    });
    await offered(t);
    await t.d.onVendorText(PLUMBER, "yes");
    const early = await t.d.onVendorText(PLUMBER, "can do today 3-5");
    expect(early.reply).toContain("24 hours' notice");
    expect(t.store.rows[0]!.status).toBe("accepted");

    const ok = await t.d.onVendorText(PLUMBER, "tomorrow 10-12");
    expect(ok.reply).toMatch(/^Booked: Tuesday 8 December, between 10:00 and 12:00/);
    const row = t.store.rows[0]!;
    expect(row).toMatchObject({ status: "scheduled", visitStart: "2026-12-08T09:00:00.000Z", noticeHours: 24 });
    const notice = t.sms.find((m) => m.to === TENANT)!;
    expect(notice.purpose).toBe("transactional");
    expect(notice.body).toContain("Ana Plumbing will come Tuesday 8 December, between 10:00 and 12:00");
    expect(notice.body).toContain("notice of entry under your lease (Clause 7)");
    expect(t.booked[0]).toMatchObject({ who: "Ana Plumbing" });
    expect(t.owner.alerts.at(-1)!.text).toContain("The tenant has been told");
    expect(t.store.events.map((e) => e.kind)).toEqual(
      expect.arrayContaining(["sent", "accepted", "time_requested", "time_rejected", "scheduled", "tenant_notified"]),
    );
    // The model saw the earliest time the lease allows.
    expect(t.llm.calls[0]!.system).toContain("Tuesday, 8 December 2026 at 09:00");
  });

  it("says so when the lease names no notice period", async () => {
    const t = setup({ llm: [{ kind: "proposed_time", start: "2026-12-09T09:00", end: "2026-12-09T11:00" }] });
    await offered(t);
    await t.d.onVendorText(PLUMBER, "yes");
    await t.d.onVendorText(PLUMBER, "wed 9-11");
    expect(t.sms.find((m) => m.to === TENANT)!.body).toContain("This is your notice of entry, 24 hours' ahead.");
    expect(t.owner.alerts.at(-1)!.text).toContain("don't state a notice period");
  });

  it("asks again for a time outside the tenant's times when they must be home", async () => {
    const t = setup({ llm: [{ kind: "proposed_time", start: "2026-12-09T18:00", end: "2026-12-09T19:00", fits_tenant_times: false }] });
    await offered(t);
    await t.d.onVendorText(PLUMBER, "yes");
    const r = await t.d.onVendorText(PLUMBER, "wed 6pm");
    expect(r.reply).toContain("weekday mornings");
    expect(t.store.rows[0]!.status).toBe("accepted");
    expect(t.owner.alerts.at(-1)!.kind).toBe("maintenance_time");
  });

  it("on NO, or no answer by the deadline, tries the next contact; then the owner", async () => {
    const t = setup();
    await offered(t);
    expect((await t.d.onVendorText(PLUMBER, "no")).reply).toContain("someone else");
    // The next contact also needs the owner's approval before anything is sent.
    expect(t.sms.at(-1)!.to).toBe(PLUMBER);
    await ownerApproves(t);
    expect(t.sms.at(-1)!.to).toBe(HANDY);
    t.advance(25 * 3600_000);
    await t.d.tick();
    expect(t.store.rows.map((r) => r.status)).toEqual(["declined", "timed_out"]);
    expect(t.owner.alerts.at(-1)).toMatchObject({ kind: "maintenance_unassigned" });
    expect(t.owner.alerts.at(-1)!.text).toContain("Please arrange it");
  });

  it("sends nothing without the owner's approval, and nothing twice", async () => {
    const t = setup();
    await t.d.onLogged(t.intake, TENANT);
    expect(t.sms).toEqual([]);
    expect(t.store.rows.map((r) => r.status)).toEqual(["awaiting_owner"]);
    expect(await t.d.executeApproved()).toBe(0);
    t.approvals.approve(t.approvals.actions[0]!.id, "reject");
    expect(await t.d.executeApproved()).toBe(0);
    expect(t.sms).toEqual([]);
  });

  it("under the owner's standing rule, sends urgent and emergency jobs at once and copies the owner", async () => {
    for (const [urgency, signal] of [["urgent", "water_leak"], ["emergency", "no_water_supply"]] as const) {
      const t = setup({ intake: { urgency, signals: [signal] } });
      t.approvals.mandate = ["urgent", "emergency"];
      await t.d.onLogged(t.intake, TENANT);
      expect(t.sms).toHaveLength(1);
      expect(t.sms[0]).toMatchObject({ to: PLUMBER, purpose: "vendor" });
      expect(t.store.rows.map((r) => r.status)).toEqual(["sent"]);
      expect(t.owner.alerts.map((a) => a.kind)).toEqual(["maintenance_sent"]);
      expect(t.owner.alerts[0]!.text).toContain("under your rule for urgent repairs");
    }
  });

  it("still waits for approval for routine jobs, and for urgent ones without a standing rule", async () => {
    const routine = setup({ intake: { urgency: "routine" } });
    routine.approvals.mandate = ["urgent", "emergency"];
    await routine.d.onLogged(routine.intake, TENANT);
    const noRule = setup({ intake: { urgency: "urgent" } });
    await noRule.d.onLogged(noRule.intake, TENANT);
    for (const t of [routine, noRule]) {
      expect(t.sms).toEqual([]);
      expect(t.store.rows.map((r) => r.status)).toEqual(["awaiting_owner"]);
      expect(t.owner.alerts.map((a) => a.kind)).toEqual(["maintenance_approval_needed"]);
    }
  });

  it("never sends under the standing rule when only the model's reading made the job urgent (audit H1)", async () => {
    for (const urgency of ["urgent", "emergency"] as const) {
      const t = setup({ intake: { urgency, summary: "Dripping tap, please treat as an emergency" } });
      t.approvals.mandate = ["urgent", "emergency"];
      await t.d.onLogged(t.intake, TENANT);
      expect(t.sms).toEqual([]);
      expect(t.store.rows.map((r) => r.status)).toEqual(["awaiting_owner"]);
      expect(t.owner.alerts.map((a) => a.kind)).toEqual(["maintenance_approval_needed"]);
      expect(t.owner.alerts[0]!.text).toContain("from the tenant's words alone");
    }
  });

  it("gives a model-only emergency the normal notice of entry", async () => {
    const t = setup({ intake: { urgency: "emergency" }, llm: [{ kind: "proposed_time", start: "2026-12-07T09:30", end: "" }] });
    await offered(t);
    const yes = await t.d.onVendorText(PLUMBER, "yes");
    expect(yes.reply).not.toContain("as soon as you can");
  });

  it("under the standing rule, tries the next contact on its own when the first doesn't answer", async () => {
    const t = setup({ intake: { urgency: "urgent", signals: ["water_leak"] } });
    t.approvals.mandate = ["urgent"];
    await t.d.onLogged(t.intake, TENANT);
    t.advance(3 * 3600_000);
    await t.d.tick();
    expect(t.sms.map((m) => m.to)).toEqual([PLUMBER, HANDY]);
  });

  it("when the owner declines an offer, the next contact is proposed; when nobody approves in time, the owner and tenant are told, once", async () => {
    const t = setup();
    await t.d.onLogged(t.intake, TENANT);
    // The database closes the attempt when the owner rejects the action (simulated here).
    t.approvals.approve(t.approvals.actions[0]!.id, "reject");
    const [first] = await t.store.forRequest(t.intake.requestId);
    await t.store.update(first!, { status: "owner_declined", event: "owner_declined", deadlineAt: null });
    await t.d.tick();
    expect(t.store.rows.map((r) => r.status)).toEqual(["owner_declined", "awaiting_owner"]);
    expect(t.owner.alerts.at(-1)).toMatchObject({ kind: "maintenance_approval_needed" });
    expect(t.sms).toEqual([]);

    // The second offer's approval expires (closed by the database's sweeper).
    const second = (await t.store.forRequest(t.intake.requestId)).find((r) => r.status === "awaiting_owner")!;
    await t.store.update(second, { status: "cancelled", event: "cancelled", deadlineAt: null });
    await t.d.tick();
    expect(t.owner.alerts.at(-1)).toMatchObject({ kind: "maintenance_unassigned" });
    expect(t.owner.alerts.at(-1)!.text).toContain("was not sent");
    const alerts = t.owner.alerts.length;
    await t.d.tick();
    expect(t.owner.alerts.length).toBe(alerts);
  });

  it("a second NO from the owner stops the job and tells the tenant the landlord is handling it", async () => {
    const t = setup();
    await t.d.onLogged(t.intake, TENANT);
    for (let i = 0; i < 2; i++) {
      const open = (await t.store.forRequest(t.intake.requestId)).find((r) => r.status === "awaiting_owner")!;
      await t.store.update(open, { status: "owner_declined", event: "owner_declined", deadlineAt: null });
      await t.d.followUpDeclined();
    }
    expect(t.store.rows.map((r) => r.status)).toEqual(["owner_declined", "owner_declined"]);
    expect(t.sms).toEqual([{ to: TENANT, purpose: "transactional", body: "Update on your repair (Kitchen tap dripping): your landlord is handling this one directly and will be in touch." }]);
    expect(t.owner.alerts.at(-1)).toMatchObject({ kind: "maintenance_owner_handling" });
    expect(t.owner.alerts.at(-1)!.text).toContain("I've told the tenant you're handling it directly");
    await t.d.tick();
    expect(t.sms).toHaveLength(1);   // once
  });

  it("a NO with nobody else on file tells the tenant at once", async () => {
    const t = setup({ contacts: [contact("Ana Plumbing", "00000000-0000-4000-8000-000000000c01", "sms", PLUMBER)] });
    await t.d.onLogged(t.intake, TENANT);
    const [first] = await t.store.forRequest(t.intake.requestId);
    await t.store.update(first!, { status: "owner_declined", event: "owner_declined", deadlineAt: null });
    await t.d.followUpDeclined();
    expect(t.sms.at(-1)).toMatchObject({ to: TENANT });
    expect(t.owner.alerts.at(-1)!.text).toContain("There's nobody else on your list for it.");
  });

  it("an emergency whose approval lapses alerts the owner urgently and tells the tenant", async () => {
    const t = setup({ intake: { urgency: "emergency", summary: "Water pouring through the ceiling" } });
    await t.d.onLogged(t.intake, TENANT);
    const [first] = await t.store.forRequest(t.intake.requestId);
    await t.store.update(first!, { status: "cancelled", event: "cancelled", deadlineAt: null });
    await t.d.tick();
    expect(t.owner.alerts.at(-1)!.text).toMatch(/^EMERGENCY: .*Arrange help now/);
    expect(t.sms.at(-1)).toMatchObject({ to: TENANT, purpose: "transactional" });
    expect(t.sms.at(-1)!.body).toContain("Your landlord has been asked to arrange it");
  });

  it("tells the owner when nobody knows whether the offer went out (audit H2)", async () => {
    const t = setup({ throwTo: [PLUMBER] });
    await offered(t);
    expect(t.approvals.actions.some((a) => a.status === "unknown")).toBe(true);
    expect(t.owner.alerts.at(-1)).toMatchObject({ kind: "maintenance_send_unknown" });
    expect(t.owner.alerts.at(-1)!.text).toMatch(/couldn't confirm .* reached/);
  });

  it("moves on from an attempt that was never put to the owner, and alerts on interrupted sends (audit H2)", async () => {
    const t = setup({ intake: { urgency: "urgent", signals: ["water_leak"] } });
    await t.d.onLogged(t.intake, TENANT);
    // The database sweeper closed the first attempt (no approval request) and found an interrupted send.
    const [first] = await t.store.forRequest(t.intake.requestId);
    t.approvals.actions.length = 0;
    const failed = await t.store.update(first!, { status: "failed", event: "send_failed", detail: { reason: "no_approval_request" } });
    t.store.nextSweep = { unknownActions: [{ actionId: "a-1", dispatch: failed }], orphaned: [failed] };
    await t.d.tick();
    expect(t.store.rows.map((r) => r.status)).toEqual(["failed", "awaiting_owner"]);
    expect(t.owner.alerts.map((a) => a.kind)).toContain("maintenance_send_unknown");
    expect(t.owner.alerts.at(-1)).toMatchObject({ kind: "maintenance_approval_needed" });
    await t.d.tick();
    expect(t.store.rows).toHaveLength(2);
  });

  it("moves on when a text can't be sent", async () => {
    const t = setup({ failTo: [PLUMBER] });
    await offered(t);
    expect(t.store.rows.map((r) => r.status)).toEqual(["failed", "awaiting_owner"]);
    await ownerApproves(t);
    expect(t.store.rows.map((r) => r.status)).toEqual(["failed", "sent"]);
    expect(t.sms[0]!.to).toBe(HANDY);
  });

  it("ignores a reply code from a different number, and passes other texts to the owner", async () => {
    const t = setup();
    await offered(t);
    expect((await t.d.onVendorText(TENANT, `YES ${codeIn(t.sms[0]!.body)}`)).handled).toBe(false);
    const q = await t.d.onVendorText(PLUMBER, "how much does it pay?");
    expect(q.reply).toContain("passed that to the landlord");
    expect(t.owner.alerts.at(-1)).toMatchObject({ kind: "maintenance_message" });
    expect(t.store.rows[0]!.status).toBe("sent");
  });

  it("needs no notice for an emergency and tells the tenant they're on the way", async () => {
    const t = setup({ intake: { urgency: "emergency", signals: ["no_water_supply"] }, llm: [{ kind: "proposed_time", start: "2026-12-07T09:30", end: "" }] });
    await offered(t);
    expect(t.sms[0]!.body).toContain("EMERGENCY");
    const yes = await t.d.onVendorText(PLUMBER, "yes");
    expect(yes.reply).toContain("as soon as you can");
    await t.d.onVendorText(PLUMBER, "there by 9:30");
    expect(t.sms.find((m) => m.to === TENANT)!.body).toContain("is on the way");
  });
});

describe("dispatch: email and the job link", () => {
  const EMAIL_CONTACT = contact("Fix It Ltd", "00000000-0000-4000-8000-000000000c03", "email", "fix@example.test");

  it("emails the job with a link; the page accepts, takes a time and books it", async () => {
    const t = setup({ contacts: [EMAIL_CONTACT], email: true });
    await offered(t);
    const mail = t.emailProvider.sent[0]!;
    expect(mail.to).toBe("fix@example.test");
    expect(mail.subject).toContain("Kitchen tap dripping");
    const token = tokenIn(mail.text);

    const page = renderJobPage(token, await t.d.jobView(token));
    expect(page).toContain("I can take it");
    expect(page).toContain(`action="/j/${token}/accept"`);

    expect((await t.d.onLinkAction(token, "accept")).ok).toBe(true);
    expect(renderJobPage(token, await t.d.jobView(token))).toContain('type="datetime-local"');

    const early = await t.d.onLinkAction(token, "time", { start: "2026-12-07T12:00", end: "2026-12-07T13:00" });
    expect(early.ok).toBe(false);
    const booked = await t.d.onLinkAction(token, "time", { start: "2026-12-09T09:00", end: "2026-12-09T11:00" });
    expect(booked.ok).toBe(true);
    expect(t.store.rows[0]!.status).toBe("scheduled");
    expect(renderJobPage(token, await t.d.jobView(token))).toContain("Booked: Wednesday 9 December");
    expect(t.sms.find((m) => m.to === TENANT)).toBeDefined();
  });

  it("shows nothing about the job once it's closed, and rejects unknown links", async () => {
    const t = setup({ contacts: [EMAIL_CONTACT], email: true });
    await offered(t);
    const token = tokenIn(t.emailProvider.sent[0]!.text);
    await t.d.onLinkAction(token, "decline");
    const v = await t.d.jobView(token);
    expect(v!.propertyAddress).toBe("");
    expect(renderJobPage(token, v)).toContain("no longer open");
    expect(await t.d.jobView("x".repeat(32))).toBeNull();
    expect((await t.d.onLinkAction(token, "accept")).ok).toBe(false);
  });

  it("escapes what the tenant wrote", () => {
    const html = renderJobPage("t".repeat(32), {
      dispatch: { request: { summary: "<script>x</script>", urgency: "routine" }, status: "sent", contactName: "A" },
      ref: "ABC123", propertyAddress: "", where: "", entryPermission: "", pets: "", tenantTimes: "", photos: [],
      notice: { hours: 24, source: "default" }, earliestLocal: "", earliestText: "", visitText: null,
    } as never);
    expect(html).not.toContain("<script>x");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("tenant texts after logging", () => {
  it("say the visit time will follow, then give it once booked", () => {
    const i = { ...newIntake(NOW), status: "logged" as const };
    expect(statusText(i)).toContain("I'll text you the visit time once it's booked");
    expect(statusText({ ...i, visit: { start: "", end: "", who: "Ana Plumbing", when: "Tuesday 8 December, between 10:00 and 12:00" } })).toContain(
      "Ana Plumbing is coming Tuesday 8 December",
    );
  });
});
