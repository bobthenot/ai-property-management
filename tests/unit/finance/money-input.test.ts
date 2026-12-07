import { describe, expect, it } from "vitest";

import { parseMoneyInput } from "@/modules/money";

/** Amounts people type (TRI-006a): English or Spanish decimals, never guessed. */

describe("manual money fields", () => {
  it("accept English and Spanish decimals", () => {
    const ok = (s: string) => parseMoneyInput(s);
    expect(ok("650")).toEqual({ ok: true, minor: 65000 });
    expect(ok("650.00")).toEqual({ ok: true, minor: 65000 });
    expect(ok("650,00")).toEqual({ ok: true, minor: 65000 });
    expect(ok("1.234,56")).toEqual({ ok: true, minor: 123456 });
    expect(ok("1,234.56")).toEqual({ ok: true, minor: 123456 });
    expect(ok("1 234,56")).toEqual({ ok: true, minor: 123456 });
    expect(ok("1\u00a0234,56")).toEqual({ ok: true, minor: 123456 });
    expect(ok("$650.5")).toEqual({ ok: true, minor: 65050 });
    expect(ok("650,00 €")).toEqual({ ok: true, minor: 65000 });
  });

  it("refuse an amount that reads two ways instead of guessing", () => {
    expect(parseMoneyInput("1.234")).toEqual({ ok: false, reason: "ambiguous" });
    expect(parseMoneyInput("1,234")).toEqual({ ok: false, reason: "ambiguous" });
    expect(parseMoneyInput("650.123")).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("refuse malformed, zero and negative amounts", () => {
    for (const s of ["abc", "1.234.56", "1,23,456.00", "12.34,56", "1 2 3", "1.234,5.6", "0", "-650,00", "650.", ",50"]) {
      expect(parseMoneyInput(s), s).toEqual({ ok: false, reason: "invalid" });
    }
  });
});
