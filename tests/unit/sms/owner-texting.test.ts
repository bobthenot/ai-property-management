import { describe, expect, it } from "vitest";

import { OwnerDesk, alertDue, parseOwnerText, type DecideStatus, type HandoffInput, type OwnerItem, type OwnerStore } from "../../../src/intelligence/owner/index.js";

describe("parseOwnerText", () => {
  it("reads YES and NO with a code", () => {
    expect(parseOwnerText("YES 4821")).toEqual({ kind: "decide", decisions: [{ decision: "approve", code: "4821" }] });
    expect(parseOwnerText("no 0042")).toEqual({ kind: "decide", decisions: [{ decision: "reject", code: "0042" }] });
    expect(parseOwnerText("Yes, 4821")).toEqual({ kind: "decide", decisions: [{ decision: "approve", code: "4821" }] });
    expect(parseOwnerText("sí 4821")).toEqual({ kind: "decide", decisions: [{ decision: "approve", code: "4821" }] });
    expect(parseOwnerText("DONE 1111")).toEqual({ kind: "decide", decisions: [{ decision: "done", code: "1111" }] });
  });

  it("reads several answers in one text", () => {
    expect(parseOwnerText("yes 1234 no 5678")).toEqual({
      kind: "decide",
      decisions: [
        { decision: "approve", code: "1234" },
        { decision: "reject", code: "5678" },
      ],
    });
  });

  it("never takes a bare yes as a decision", () => {
    expect(parseOwnerText("yes")).toEqual({ kind: "needs_code", decision: "approve" });
    expect(parseOwnerText("ok go ahead")).toEqual({ kind: "needs_code", decision: "approve" });
    expect(parseOwnerText("nope")).toEqual({ kind: "needs_code", decision: "reject" });
    // A number in a sentence is not a code.
    expect(parseOwnerText("the plumber said 1215 is fine")).toEqual({ kind: "unknown" });
    expect(parseOwnerText("yes 48210")).toEqual({ kind: "needs_code", decision: "approve" });
  });

  it("keeps the owner's own words for REPLY", () => {
    expect(parseOwnerText("REPLY 4821 Sure, three weeks is fine. Yes 1234 is not a code here.")).toEqual({
      kind: "reply",
      code: "4821",
      text: "Sure, three weeks is fine. Yes 1234 is not a code here.",
    });
    expect(parseOwnerText("reply 4821")).toEqual({ kind: "reply", code: "4821", text: "" });
  });

  it("reads the other commands", () => {
    expect(parseOwnerText("LIST")).toEqual({ kind: "list" });
    expect(parseOwnerText("what's open?")).toEqual({ kind: "list" });
    expect(parseOwnerText("menu")).toEqual({ kind: "help" });
    expect(parseOwnerText("pause")).toEqual({ kind: "pause" });
    expect(parseOwnerText("Resume")).toEqual({ kind: "resume" });
    expect(parseOwnerText("LINK 123456")).toEqual({ kind: "link", code: "123456" });
    expect(parseOwnerText("123456")).toEqual({ kind: "link", code: "123456" });
  });
});

describe("alertDue", () => {
  const base = { status: "notified" as const, urgency: "routine" as const, alertCount: 1, backupAlertedAt: null };
  const at = (iso: string) => new Date(iso);

  it("texts a new item at once", () => {
    expect(alertDue({ ...base, status: "open", alertCount: 0, ownerAlertedAt: null, firstAlertedAt: null }, at("2026-12-10T00:00:00Z"), false)).toBe("owner");
  });

  it("reminds daily for routine items, every 2 hours for today, up to 3 texts", () => {
    const sent = { ...base, ownerAlertedAt: "2026-12-10T00:00:00Z", firstAlertedAt: "2026-12-10T00:00:00Z" };
    expect(alertDue(sent, at("2026-12-10T23:00:00Z"), false)).toBeNull();
    expect(alertDue(sent, at("2026-12-11T00:00:00Z"), false)).toBe("owner");
    expect(alertDue({ ...sent, urgency: "today" }, at("2026-12-10T02:00:00Z"), false)).toBe("owner");
    expect(alertDue({ ...sent, alertCount: 3 }, at("2026-12-11T01:00:00Z"), false)).toBeNull();
  });

  it("brings in the backup once the owner has been silent long enough", () => {
    const sent = { ...base, alertCount: 3, ownerAlertedAt: "2026-12-11T00:00:00Z", firstAlertedAt: "2026-12-10T00:00:00Z" };
    expect(alertDue(sent, at("2026-12-12T00:00:00Z"), true)).toBe("backup");
    expect(alertDue(sent, at("2026-12-12T00:00:00Z"), false)).toBeNull();
    expect(alertDue({ ...sent, backupAlertedAt: "2026-12-12T00:00:00Z" }, at("2026-12-13T00:00:00Z"), true)).toBeNull();
  });

  it("never texts about a closed item", () => {
    expect(alertDue({ ...base, status: "closed", ownerAlertedAt: null, firstAlertedAt: null }, at("2026-12-10T00:00:00Z"), true)).toBeNull();
  });
});

/** Just enough of the store for the desk's own behaviour; the database rules are tested in pgTAP. */
class FakeStore implements OwnerStore {
  items: OwnerItem[] = [];
  codes = new Map<string, string>();   // code -> item id
  decisions: { code: string; decision: string; text?: string }[] = [];
  paused = false;
  async sender(phone: string) {
    return phone === "+15550000900" ? { ownerPhoneId: "p1", userId: "u1", role: "owner" as const, status: "active" as const, name: "Owner", locked: false } : null;
  }
  async confirmPhone() {
    return { status: "no_enrolment" as const };
  }
  async setPhoneStatus(_id: string, status: "active" | "paused") {
    this.paused = status === "paused";
  }
  async approvers() {
    return [{ ownerPhoneId: "p1", phone: "+15550000900", role: "owner", status: this.paused ? ("paused" as const) : ("active" as const) }];
  }
  async open(input: HandoffInput) {
    const item: OwnerItem = {
      id: `i${this.items.length + 1}`, kind: input.kind, summary: input.summary, urgency: input.urgency ?? "routine", status: "open",
      conversationId: input.conversationId ?? null, contactAddress: input.contactAddress ?? null, subjectKind: null, subjectId: null,
      tenantPromise: null, ownerAlertedAt: null, firstAlertedAt: null, backupAlertedAt: null, alertCount: 0,
      createdAt: new Date().toISOString(), actionKind: null, actionText: null, actionTo: null,
    };
    this.items.push(item);
    return { created: true, item };
  }
  async syncApprovals() {
    return 0;
  }
  async openItems() {
    return this.items.filter((i) => i.status === "open" || i.status === "notified");
  }
  async issueCode(itemId: string) {
    const code = String(1000 + this.codes.size);
    this.codes.set(code, itemId);
    return { code, expiresAt: "2026-12-13T00:00:00Z" };
  }
  async recordAlert(itemId: string, _r: "owner" | "backup", sent: boolean) {
    const i = this.items.find((x) => x.id === itemId)!;
    if (sent) Object.assign(i, { status: "notified", alertCount: i.alertCount + 1, ownerAlertedAt: new Date().toISOString(), firstAlertedAt: i.firstAlertedAt ?? new Date().toISOString() });
  }
  async decide(_p: string, code: string, decision: "approve" | "reject" | "reply" | "done", text?: string): Promise<DecideStatus> {
    this.decisions.push({ code, decision, ...(text ? { text } : {}) });
    const item = this.items.find((i) => i.id === this.codes.get(code));
    if (!item) return { status: "bad_code", attemptsLeft: 4 };
    item.status = "closed";
    return { status: "ok", decision, item };
  }
  async item(id: string) {
    return this.items.find((i) => i.id === id)!;
  }
  async close() {}
}

describe("OwnerDesk", () => {
  const setup = () => {
    const store = new FakeStore();
    const texts: { to: string; body: string }[] = [];
    let decided = 0;
    const desk = new OwnerDesk({
      store,
      propertyLabel: "Elm St",
      send: async (to, body) => {
        texts.push({ to, body });
        return { sent: true };
      },
      onDecided: async () => {
        decided += 1;
      },
    });
    return { store, texts, desk, decided: () => decided };
  };

  it("leaves texts from other numbers to the tenant agents", async () => {
    const { desk } = setup();
    expect(await desk.handle("+15550000300", "my sink is leaking")).toEqual({ handled: false });
    expect(await desk.handle("+15550000300", "123456")).toEqual({ handled: false });
  });

  it("texts a hand-off at once with a code, and only says sent when it was", async () => {
    const { desk, texts } = setup();
    const h = await desk.handoff({ kind: "lease_question", summary: "Maria asks if a friend can stay three weeks", conversationId: "c1", contactAddress: "+15550000300" });
    expect(h).toMatchObject({ saved: true, sent: true });
    expect(texts[0]!.body).toBe("Elm St: Maria asks if a friend can stay three weeks. To answer them, text REPLY 1000 and your message and I'll send it as you wrote it. Or DONE 1000 if you've sorted it.");
  });

  it("reports not sent when no owner phone could be texted", async () => {
    const store = new FakeStore();
    const desk = new OwnerDesk({ store, propertyLabel: "Elm St", send: async () => ({ sent: false, reason: "not on the allowed list" }) });
    expect(await desk.handoff({ kind: "general", summary: "Tenant wants to talk to the owner" })).toMatchObject({ saved: true, sent: false });
  });

  it("passes the owner's words through untouched and runs the send step", async () => {
    const { desk, store, decided } = setup();
    await desk.handoff({ kind: "lease_question", summary: "Friend staying?", conversationId: "c1", contactAddress: "+15550000300" });
    const r = await desk.handle("+15550000900", "REPLY 1000 Sure, that's fine!");
    expect(r.reply).toBe("Got it. Sending them your message now.");
    expect(store.decisions).toEqual([{ code: "1000", decision: "reply", text: "Sure, that's fine!" }]);
    expect(decided()).toBe(1);
  });

  it("asks for the code on a bare yes, and decides nothing", async () => {
    const { desk, store } = setup();
    const r = await desk.handle("+15550000900", "yes");
    expect(r.reply).toMatch(/^Which one\? Reply YES with the 4-digit code/);
    expect(store.decisions).toEqual([]);
  });

  it("lists what's waiting, most urgent first", async () => {
    const { desk } = setup();
    await desk.handoff({ kind: "general", summary: "Tenant asks about parking" });
    await desk.handoff({ kind: "general", summary: "Smoke alarm beeping", urgency: "emergency" });
    const r = await desk.handle("+15550000900", "LIST");
    expect(r.reply).toBe("2 waiting on you:\n1) URGENT Smoke alarm beeping. DONE 1002\n2) Tenant asks about parking. DONE 1003");
  });

  it("pausing stops routine alerts but not emergencies", async () => {
    const { desk, texts } = setup();
    await desk.handle("+15550000900", "PAUSE");
    await desk.handoff({ kind: "general", summary: "Tenant asks about parking" });
    expect(texts).toHaveLength(0);
    await desk.handoff({ kind: "general", summary: "Water pouring through the ceiling", urgency: "emergency" });
    expect(texts[0]!.body).toMatch(/^URGENT, Elm St: Water pouring/);
  });
});
