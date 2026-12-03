import { describe, expect, it } from "vitest";
import { checkLinks, redactSensitive, toPlainSms } from "../../../src/integrations/sms/format.js";

describe("toPlainSms", () => {
  it("strips markdown", () => {
    expect(toPlainSms("**Trash** day is *Tuesday*.\n\n## Note\n* bins out by 7")).toBe(
      "Trash day is Tuesday.\n\nNote\n- bins out by 7",
    );
    expect(toPlainSms("See [the rules](https://example.com/rules)")).toBe("See the rules: https://example.com/rules");
  });
});

describe("checkLinks", () => {
  it("allows one full-domain link", () => {
    expect(checkLinks("Pay at https://example.com/pay").ok).toBe(true);
  });
  it("rejects shorteners and too many links", () => {
    expect(checkLinks("https://bit.ly/abc").problems[0]).toMatch(/shortener/);
    expect(checkLinks("https://a.com https://b.com").ok).toBe(false);
  });
});

describe("redactSensitive", () => {
  it("removes a Luhn-valid card number but keeps other long numbers", () => {
    const r = redactSensitive("my card is 4242 4242 4242 4242 thanks");
    expect(r.text).toBe("my card is [card number removed] thanks");
    expect(r.redacted).toEqual(["card_number"]);
    expect(redactSensitive("order 1234567890123").redacted).toEqual([]);
  });
  it("removes SSNs and bank accounts", () => {
    expect(redactSensitive("ssn 123-45-6789").redacted).toEqual(["government_id"]);
    expect(redactSensitive("BSB 062-000 account 12345678").text).toBe("BSB [number removed] account [number removed]");
  });
  it("leaves phone-like and date text alone", () => {
    expect(redactSensitive("call me at 310-555-0123 on 12/01").redacted).toEqual([]);
  });
});
