import { describe, expect, it } from "vitest";
import { countSegments, splitForSms } from "../../../src/integrations/sms/segments.js";

describe("countSegments", () => {
  it("counts GSM-7", () => {
    expect(countSegments("a".repeat(160))).toEqual({ encoding: "GSM-7", units: 160, segments: 1 });
    expect(countSegments("a".repeat(161)).segments).toBe(2);
    expect(countSegments("a".repeat(306)).segments).toBe(2);
    expect(countSegments("a".repeat(307)).segments).toBe(3);
  });
  it("counts extended GSM characters twice", () => {
    expect(countSegments("€".repeat(80)).units).toBe(160);
    expect(countSegments("€".repeat(81)).segments).toBe(2);
  });
  it("switches to UCS-2 for characters outside GSM-7", () => {
    expect(countSegments("á" + "a".repeat(69)).segments).toBe(1); // á is not in GSM-7
    expect(countSegments("á" + "a".repeat(70)).segments).toBe(2);
    expect(countSegments("Hi 👋").encoding).toBe("UCS-2");
    expect(countSegments("Hi 👋").units).toBe(5); // emoji is two UTF-16 units
  });
});

describe("splitForSms", () => {
  it("leaves short text alone", () => {
    expect(splitForSms("Trash goes out Tuesday.")).toEqual(["Trash goes out Tuesday."]);
  });
  it("splits at sentences into numbered parts within the limit", () => {
    const sentence = "The plumber is booked for Thursday between 9 and 11 in the morning. ";
    const parts = splitForSms(sentence.repeat(12), 1);
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach((p, i) => {
      expect(countSegments(p).segments).toBe(1);
      expect(p.endsWith(`(${i + 1}/${parts.length})`)).toBe(true);
      expect(p.startsWith("The plumber")).toBe(true);
    });
  });
  it("splits a very long word without losing text", () => {
    const word = "x".repeat(400);
    const parts = splitForSms(word, 1);
    expect(parts.map((p) => p.replace(/ \(\d+\/\d+\)$/, "")).join("")).toBe(word);
  });
});
