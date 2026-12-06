import { describe, expect, it } from "vitest";

import { NSW_LEASE_TEXT, COLIVING_ROOM_TEXT } from "../../../src/modules/records/tenancy/fixtures";
import { assertFakeLeaseModelAllowed, fakeLeaseModel, readSyntheticLease } from "../../../src/intelligence/fake-lease-model";
import { parseTermLines } from "../../../src/intelligence/lease-terms";

describe("fake lease reader (local and CI only)", () => {
  it("reads the synthetic NSW agreement and cites exact offsets", () => {
    const f = readSyntheticLease(NSW_LEASE_TEXT);
    expect(f.tenant_names?.value).toBe("Riley Chen (fictional); Sam Okafor (fictional)");
    expect(f.term_type?.value).toBe("fixed");
    expect([f.lease_start?.value, f.lease_end?.value]).toEqual(["2026-02-01", "2027-01-31"]);
    expect([f.rent_amount?.value, f.rent_frequency?.value, f.rent_due_day?.value]).toEqual(["650.00", "weekly", "monday"]);
    expect(f.security_deposit?.value).toBe("2600.00");
    expect(f.premises_address?.value).toBe("14 Example Lane, Sampleton NSW 2999");
    expect(f.managing_agent).toBeNull();
    for (const v of Object.values(f)) if (v) expect(NSW_LEASE_TEXT.slice(v.start, v.end).length).toBeGreaterThan(0);
  });

  it("reads the periodic co-living room agreement", () => {
    const f = readSyntheticLease(COLIVING_ROOM_TEXT);
    expect([f.term_type?.value, f.lease_start?.value, f.lease_end, f.rent_frequency?.value, f.rent_due_day?.value]).toEqual(["periodic", "2026-03-01", null, "monthly", "1"]);
  });

  it("answers the worker's term prompt in its line protocol, and refuses outside local/CI", async () => {
    const res = await fakeLeaseModel().complete({ model: "x", system: "You read a residential lease and report its key terms...", messages: [], documents: [{ title: "Lease", kind: "text", data: NSW_LEASE_TEXT }] });
    if (res.refused) throw new Error("refused");
    const { lines } = parseTermLines(res.segments!);
    expect(lines.find((l) => l.key === "rent_amount")).toMatchObject({ marker: "value", text: "650.00" });
    expect(lines.find((l) => l.key === "late_fee")?.marker).toBe("not_stated");
    expect(() => assertFakeLeaseModelAllowed({ APP_ENV: "staging" })).toThrow();
    expect(() => assertFakeLeaseModelAllowed({ APP_ENV: "local" })).not.toThrow();
  });
});
