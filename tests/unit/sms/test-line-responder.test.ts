import { describe, expect, it } from "vitest";
import { looksLikeHazard, safetyScript } from "../../../src/intelligence/test-line-responder.js";

describe("test line hazard stand-in", () => {
  it.each(["I smell gas in the kitchen", "also the stove smells like gas", "there's smoke coming from the outlet", "the basement is flooding", "CO alarm going off"])(
    "%s is a hazard",
    (t) => expect(looksLikeHazard(t)).toBe(true),
  );
  it.each(["when is trash day", "question about my gas bill", "can I paint the bedroom"])("%s is not", (t) =>
    expect(looksLikeHazard(t)).toBe(false),
  );
  it("uses the configured emergency number", () => {
    expect(safetyScript("000")).toMatch(/call 000/);
  });
});
