import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  CONTACT_CATEGORIES,
  CONTACT_URGENCIES,
  contactMatchV1,
  maintenanceContactInput,
  type ContactMatchV1,
} from "../../../src/integrations/contracts/maintenance-contacts.js";
import { coverage, InMemoryMaintenanceContacts } from "../../../src/intelligence/maintenance/contacts.js";
import { CATEGORIES, URGENCIES } from "../../../src/intelligence/maintenance/intake.js";

const MIGRATION = readFileSync("supabase/migrations/20261203233000_maintenance_contacts.sql", "utf8");

describe("maintenance contacts: categories", () => {
  it("uses exactly the categories and urgencies the maintenance sub-agent sets", () => {
    expect([...CONTACT_CATEGORIES]).toEqual([...CATEGORIES]);
    expect([...CONTACT_URGENCIES]).toEqual([...URGENCIES]);
  });

  it("the database accepts the same categories", () => {
    for (const c of CONTACT_CATEGORIES) expect(MIGRATION).toContain(`'${c}'`);
  });
});

describe("maintenance contacts: input", () => {
  const base = {
    name: "Fixture Plumbing Co",
    methods: [
      { method: "sms", address: "+15555550101" },
      { method: "email", address: "jobs@plumbing.example.test", availability: "business_hours" },
    ],
    services: [{ category: "plumbing" }],
  };

  it("accepts a contact and fills defaults", () => {
    const c = maintenanceContactInput.parse(base);
    expect(c.kind).toBe("organization");
    expect(c.status).toBe("active");
    expect(c.allProperties).toBe(false);
    expect(c.methods[0]!.availability).toBe("any_time");
  });

  it("rejects a phone number that is not E.164", () => {
    expect(() => maintenanceContactInput.parse({ ...base, methods: [{ method: "sms", address: "0400 000 000" }] })).toThrow(/E\.164/);
  });

  it("rejects an email method without an email address", () => {
    expect(() => maintenanceContactInput.parse({ ...base, methods: [{ method: "email", address: "+15555550101" }] })).toThrow(/email/);
  });

  it("needs a way to reach an active contact, but not an archived one", () => {
    expect(() => maintenanceContactInput.parse({ ...base, methods: [] })).toThrow(/reach/);
    expect(maintenanceContactInput.parse({ name: "Old vendor", status: "archived" }).status).toBe("archived");
  });

  it("rejects unknown categories and repeated categories", () => {
    expect(() => maintenanceContactInput.parse({ ...base, services: [{ category: "roofing" }] })).toThrow();
    expect(() => maintenanceContactInput.parse({ ...base, services: [{ category: "plumbing" }, { category: "plumbing" }] })).toThrow(/once/);
  });

  it("rejects unknown fields", () => {
    expect(() => maintenanceContactInput.parse({ ...base, phone: "+15555550101" })).toThrow();
  });
});

describe("maintenance contacts: coverage", () => {
  const match = (name: string): ContactMatchV1 =>
    contactMatchV1.parse({
      contactId: "00000000-0000-4000-8000-000000000001",
      partyId: "00000000-0000-4000-8000-000000000002",
      name,
      kind: "organization",
      status: "active",
      version: 1,
      allProperties: true,
      notes: null,
      methods: [{ method: "sms", address: "+15555550101", rank: 1, availability: "any_time", label: null }],
      services: [{ category: "plumbing", urgencies: ["routine"], priority: 1, notes: null }],
      propertyIds: [],
      priority: 1,
      urgencies: ["routine"],
      serviceNotes: null,
      contactNow: { method: "sms", address: "+15555550101", availability: "any_time", label: null },
    });

  it("lists every category and urgency, with gaps as empty lists", async () => {
    const dir = new InMemoryMaintenanceContacts(({ category }) => (category === "plumbing" ? [match("Plumber"), match("Handy")] : []));
    const cells = await coverage(dir, "property");
    expect(cells).toHaveLength(CONTACT_CATEGORIES.length * CONTACT_URGENCIES.length);
    expect(cells.find((c) => c.category === "plumbing" && c.urgency === "emergency")!.names).toEqual(["Plumber", "Handy"]);
    expect(cells.find((c) => c.category === "pest" && c.urgency === "routine")!.names).toEqual([]);
  });
});
