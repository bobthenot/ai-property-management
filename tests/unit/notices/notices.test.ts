import { describe, expect, it } from "vitest";

import { executeApprovedActions, fakeSender } from "../../../src/intelligence/action-executor.js";
import type { OutboundActionV1, OutboundApprovals } from "../../../src/intelligence/outbound-approvals.js";
import { fillTemplate, hasBlanks, holdUntil, NOTICE_TEMPLATES, templateFor } from "../../../src/modules/notice-templates/index.js";

describe("notice templates (plan 9)", () => {
  it("fill every language and leave blanks visible", () => {
    const t = templateFor("water_off")!;
    expect(fillTemplate(t, "en", { date: "Tue 14 March", time: "9am to 12pm" })).toBe(
      "Hi, a heads-up from your landlord: the water will be off on Tue 14 March, 9am to 12pm, for repair work. Sorry for the hassle. Any questions, just text me.",
    );
    expect(fillTemplate(t, "es", { date: "mar 14 de marzo", time: "de 9 a 12" })).toContain("el agua estará cortada el mar 14 de marzo, de 9 a 12");
    expect(hasBlanks(fillTemplate(t, "en", { date: "Tue" }))).toBe(true);
  });
  it("fit in a text and never mention the lease or a clause", () => {
    for (const t of NOTICE_TEMPLATES) {
      for (const lang of ["en", "es"] as const) {
        expect(t.text[lang].length).toBeLessThan(320);
        expect(t.text[lang]).not.toMatch(/clause|cláusula|pursuant/i);
      }
    }
  });
  it("say a copy of a tenancy notice is for the tenant's records, with how it was served", () => {
    expect(templateFor("tenancy_notice_copy")!.text.en).toMatch(/for your records.*formal notice was sent \{how\}/);
  });
});

describe("quiet hours", () => {
  const tz = "Europe/Madrid";
  it("sends routine notices in the day straight away", () => {
    const at = new Date("2027-03-10T10:00:00Z"); // 11:00 in Madrid
    expect(holdUntil(at, tz, false)).toEqual(at);
  });
  it("holds routine notices written at night until 8 am", () => {
    expect(holdUntil(new Date("2027-03-10T21:30:00Z"), tz, false).toISOString()).toBe("2027-03-11T07:00:00.000Z"); // 22:30 -> 08:00 CET
    expect(holdUntil(new Date("2027-03-11T04:00:00Z"), tz, false).toISOString()).toBe("2027-03-11T07:00:00.000Z"); // 05:00 -> 08:00
  });
  it("never holds urgent notices", () => {
    const at = new Date("2027-03-10T23:00:00Z");
    expect(holdUntil(at, tz, true)).toEqual(at);
  });
});

describe("the executor and held notices", () => {
  const action = (sendAfter: string): OutboundActionV1 => ({
    id: "00000000-0000-4000-8000-0000000000a1",
    property_id: "00000000-0000-4000-8000-0000000000b1",
    kind: "tenant_notice",
    subject_kind: "notice_recipient",
    subject_id: "00000000-0000-4000-8000-0000000000c1",
    payload: { channel: "sms", to: "+15555550901", text: "Water off tomorrow 9 to 12.", sendAfter },
    payload_sha256: "a".repeat(64),
    summary: "Notice",
    status: "approved",
    execution_key: "00000000-0000-4000-8000-0000000000d1",
    expires_at: "2027-03-12T00:00:00Z",
  });
  function approvals(a: OutboundActionV1): OutboundApprovals {
    return {
      approved: async () => [a],
      begin: async (x: OutboundActionV1) => ({ ...x, status: "executing" as const }),
      finish: async () => undefined,
    } as unknown as OutboundApprovals;
  }
  it("waits until the hold-until time", async () => {
    const send = fakeSender();
    const r = await executeApprovedActions({ approvals: approvals(action("2027-03-11T07:00:00Z")), send, provider: "fake", now: () => new Date("2027-03-10T22:00:00Z") });
    expect(r.skipped).toHaveLength(1);
    expect(send.sink).toHaveLength(0);
  });
  it("sends the approved text once the time has come", async () => {
    const send = fakeSender();
    const r = await executeApprovedActions({ approvals: approvals(action("2027-03-11T07:00:00Z")), send, provider: "fake", now: () => new Date("2027-03-11T07:01:00Z") });
    expect(r.confirmed).toHaveLength(1);
    expect(send.sink[0]).toMatchObject({ to: "+15555550901", text: "Water off tomorrow 9 to 12." });
  });
});
