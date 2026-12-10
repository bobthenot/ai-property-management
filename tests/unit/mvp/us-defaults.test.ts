import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { tenancy } from "@/modules/records";
import { crisisLineFor, emergencyNumberFor } from "../../../src/intelligence/safety/index.js";
import { JURISDICTION_OPTIONS } from "../../../src/ui/labels.js";

/**
 * MVP test plan, area U1: the first customers are US landlords with 1-10
 * homes. A US landlord must be able to set up without overriding Australian
 * or Spanish defaults, and US properties must get US safety numbers and
 * tenancy rules. Free, no database (source scan plus pure functions).
 */

const SRC = new URL("../../../src/", import.meta.url).pathname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|mts)$/.test(n) ? [p] : [];
  });
}

const UI_FILES = [...files(join(SRC, "app")), ...files(join(SRC, "ui"))];

describe("U1 safety numbers for US properties", () => {
  it.each(["US-CA", "US-NY", "US-TX", "US-FL", "US-WA", "US-IL"])("%s gets 911 and 988", (code) => {
    expect(emergencyNumberFor(code)).toBe("911");
    expect(crisisLineFor(code)).toBe("988");
  });
});

describe("U1 KNOWN GAPS: US defaults (Dec 8 walkthrough)", () => {
  it.fails("no form starts on an Australian jurisdiction or currency", () => {
    const offenders = UI_FILES.filter((f) => /useState\(\s*"AU-NSW"\s*\)|\?\?\s*"AUD"|useState\(\s*preset\?\.currency \?\? "AUD"\s*\)/.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => f.slice(SRC.length))).toEqual([]);
  });

  it.fails("the jurisdiction picker offers US states", () => {
    expect(JURISDICTION_OPTIONS.some((o) => o.code.startsWith("US-") && o.currency === "USD")).toBe(true);
  });

  it.fails("California has a reviewed tenancy profile (what happens when a fixed term ends)", () => {
    expect(tenancy.profileFor("US-CA").afterFixedTermEnds).not.toBe("unknown");
  });
});

describe("U1 every jurisdiction offered in forms has safety numbers", () => {
  it.each(JURISDICTION_OPTIONS.map((o) => [o.code] as const))("%s", (code) => {
    expect(emergencyNumberFor(code)).not.toBeNull();
  });
});
