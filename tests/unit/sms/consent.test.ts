import { describe, expect, it } from "vitest";
import { canSendSms, consentFromInbound, currentStatus, type ConsentEvent } from "../../../src/integrations/sms/consent.js";

const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 0, m));
const ev = (status: "opted_in" | "opted_out", m: number): ConsentEvent => ({ phone: "+1", status, method: "keyword", at: at(m) });

describe("consent", () => {
  it("starts pending and follows the latest event", () => {
    expect(currentStatus([])).toBe("pending");
    expect(currentStatus([ev("opted_out", 2), ev("opted_in", 1)])).toBe("opted_out");
  });

  it("allows nothing but confirmations and requested codes before consent", () => {
    expect(canSendSms("pending", "reply").allowed).toBe(false);
    expect(canSendSms("pending", "proactive").allowed).toBe(false);
    expect(canSendSms("pending", "keyword_confirmation").allowed).toBe(true);
    expect(canSendSms("pending", "one_time_code").allowed).toBe(true);
  });

  it("blocks everything after STOP except the confirmation, safety included", () => {
    for (const p of ["reply", "safety", "transactional", "proactive", "one_time_code"] as const) {
      expect(canSendSms("opted_out", p).allowed).toBe(false);
    }
    expect(canSendSms("opted_out", "keyword_confirmation").allowed).toBe(true);
  });

  it("records opt-in from a first text, but not from HELP or from an opted-out tenant", () => {
    expect(consentFromInbound("pending", null, "+1", "m1", at(0))?.method).toBe("first_reply");
    expect(consentFromInbound("pending", "help", "+1", "m1", at(0))).toBeNull();
    expect(consentFromInbound("opted_out", null, "+1", "m1", at(0))).toBeNull();
    expect(consentFromInbound("opted_out", "start", "+1", "m1", at(0))?.status).toBe("opted_in");
    expect(consentFromInbound("opted_in", "stop", "+1", "m1", at(0))?.status).toBe("opted_out");
    expect(consentFromInbound("opted_out", "stop", "+1", "m1", at(0))).toBeNull();
  });
});
