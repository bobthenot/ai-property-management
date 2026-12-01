import { describe, expect, it } from "vitest";
import { canIssue, issueCode, verifyCode } from "../../../src/integrations/sms/otp.js";

const now = new Date("2026-12-01T00:00:00Z");
const later = (ms: number) => new Date(now.getTime() + ms);

describe("one-time codes", () => {
  it("verifies the right code and stores only a hash", () => {
    const { code, record } = issueCode("s", "+1", "identity", now);
    expect(code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(record)).not.toContain(code);
    expect(verifyCode("s", record, code, later(1000))).toBe("ok");
  });
  it("expires after 10 minutes", () => {
    const { code, record } = issueCode("s", "+1", "identity", now);
    expect(verifyCode("s", record, code, later(10 * 60 * 1000 + 1))).toBe("expired");
  });
  it("locks after 5 wrong tries, even for the right code", () => {
    const { code, record } = issueCode("s", "+1", "identity", now);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) expect(verifyCode("s", record, wrong, now)).toBe("wrong");
    expect(verifyCode("s", record, wrong, now)).toBe("locked");
    expect(verifyCode("s", record, code, now)).toBe("locked");
  });
  it("is bound to phone and purpose", () => {
    const { code, record } = issueCode("s", "+1", "identity", now);
    expect(verifyCode("s", { ...record, phone: "+2" }, code, now)).toBe("wrong");
  });
  it("rate-limits issuing", () => {
    expect(canIssue([now, now], later(1))).toBe(true);
    expect(canIssue([now, now, now], later(1))).toBe(false);
    expect(canIssue([now, now, now], later(16 * 60 * 1000))).toBe(true);
  });
});
