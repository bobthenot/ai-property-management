import { describe, expect, it } from "vitest";

import { CONTACT_CATEGORIES, maintenanceContactInput, type MaintenanceContactV1 } from "@/integrations/contracts/maintenance-contacts";
import {
  draftFromContact,
  draftProblems,
  draftWithGuess,
  guessTrades,
  mergeIntoExisting,
  parseVendorText,
  priorityAllocator,
  TEMPLATE_CSV,
  toContactInput,
  toE164,
  TRADES,
} from "@/modules/vendors";

// All names, numbers and addresses are fictional (555 numbers, example.test).

describe("trades", () => {
  it("covers exactly the maintenance agent's categories", () => {
    expect(TRADES.map((t) => t.category).sort()).toEqual([...CONTACT_CATEGORIES].sort());
  });

  it.each([
    ["Rapid Plumbing", ["plumbing"]],
    ["Bright Sparks Electrical", ["electrical"]],
    ["Cool Air HVAC", ["heating_cooling"]],
    ["Joe the Handyman", ["structure"]],
    ["Bug Busters Pest Control", ["pest"]],
    ["24hr Locksmith", ["safety"]],
    ["Whitegoods Appliance Repairs", ["appliance"]],
    ["Fontanería García", ["plumbing"]],
    ["Sam Smith", []],
  ])("guesses %s", (name, expected) => {
    expect(guessTrades(name)).toEqual(expected);
  });
});

describe("phone numbers", () => {
  it.each([
    ["(555) 555-0100", "US", "+15555550100"],
    ["1-555-555-0100", "US", "+15555550100"],
    ["555.555.0100 ext 4", "US", "+15555550100"],
    ["0412 345 678", "AU", "+61412345678"],
    ["+61 412 345 678", "US", "+61412345678"],
    ["0061 412 345 678", "US", "+61412345678"],
    ["612 34 56 78", "ES", "+34612345678"],
    ["07700 900123", "GB", "+447700900123"],
    ["555 0100", "US", null],
    ["not a number", "US", null],
    ["0412 345 678", "ZZ", null],
  ])("%s in %s", (raw, country, expected) => {
    expect(toE164(raw, country)).toBe(expected);
  });
});

describe("quick add", () => {
  it("needs only a name, a mobile and a trade, which the name suggests", () => {
    const d = draftWithGuess({ name: "Rapid Plumbing", mobile: "(555) 555-0100" });
    expect(draftProblems(d, "US")).toEqual([]);
    const input = toContactInput(d, "US");
    expect(maintenanceContactInput.safeParse(input).success).toBe(true);
    expect(input).toMatchObject({
      name: "Rapid Plumbing",
      allProperties: true,
      methods: [
        { method: "sms", address: "+15555550100" },
        { method: "phone_call", address: "+15555550100" },
      ],
      services: [{ category: "plumbing", urgencies: ["routine", "urgent", "emergency"], priority: 1 }],
    });
  });

  it("says what is missing in plain words", () => {
    const d = draftWithGuess({ name: "Sam Smith" });
    expect(draftProblems(d, "US").map((p) => p.field)).toEqual(["contact", "trades"]);
  });

  it("pest control and appliances default to everyday and urgent jobs", () => {
    const input = toContactInput(draftWithGuess({ name: "Bug Busters Pest Control", email: "jobs@bugs.example.test" }), "US");
    expect(input.services).toEqual([{ category: "pest", urgencies: ["routine", "urgent"], priority: 1 }]);
    expect(input.methods).toEqual([{ method: "email", address: "jobs@bugs.example.test", availability: "any_time" }]);
  });

  it("a new vendor for a trade already covered becomes the backup", () => {
    const existing = [contact("Rapid Plumbing", "plumbing", 1)];
    const next = priorityAllocator(existing);
    expect(toContactInput(draftWithGuess({ name: "Second Plumbing", mobile: "5555550101" }), "US", next).services?.[0]?.priority).toBe(2);
    expect(toContactInput(draftWithGuess({ name: "Third Plumbing", mobile: "5555550102" }), "US", next).services?.[0]?.priority).toBe(3);
  });

  it("round-trips a stored contact for editing", () => {
    const c = contact("Rapid Plumbing", "plumbing", 1);
    const d = draftFromContact(c);
    expect(d).toMatchObject({ contactId: c.contactId, version: 3, mobile: "+1 555 555 0100", trades: ["plumbing"] });
    expect(toContactInput(d, "US")).toMatchObject({ contactId: c.contactId, expectedVersion: 3, services: [{ category: "plumbing", priority: 1 }] });
  });

  it("an upload adds to a vendor already on file without dropping what the owner set", () => {
    const merged = mergeIntoExisting(draftFromContact(contact("Rapid Plumbing", "plumbing", 1)), draftWithGuess({ name: "Rapid Plumbing", email: "jobs@rapid.example.test", trades: ["heating_cooling"] }));
    expect(merged.trades).toEqual(["plumbing", "heating_cooling"]);
    expect(merged.email).toBe("jobs@rapid.example.test");
    expect(merged.mobile).toBe("+1 555 555 0100");
  });
});

describe("uploads", () => {
  it("reads the template", () => {
    const r = parseVendorText(TEMPLATE_CSV, "vendors.csv");
    expect(r.format).toBe("csv");
    expect(r.vendors.map((v) => [v.draft.name, v.draft.trades, v.draft.urgencies])).toEqual([
      ["Example Plumbing", ["plumbing"], { plumbing: ["routine", "urgent", "emergency"] }],
      ["Example Electrical", ["electrical"], { electrical: ["routine", "urgent"] }],
    ]);
  });

  it("reads a Google Contacts CSV export", () => {
    const csv = [
      "Name,Given Name,Family Name,Organization 1 - Name,Organization 1 - Title,E-mail 1 - Value,Phone 1 - Type,Phone 1 - Value,Phone 2 - Type,Phone 2 - Value,Notes",
      "Sam Fixer,Sam,Fixer,Fixer Electrical,Electrician,sam@fixer.example.test,Work,(555) 555-0110,Mobile,(555) 555-0111,Gate code 1234",
    ].join("\n");
    const [v] = parseVendorText(csv, "contacts.csv").vendors;
    expect(v!.draft).toMatchObject({ name: "Sam Fixer", mobile: "(555) 555-0111", phone: "(555) 555-0110", email: "sam@fixer.example.test", trades: ["electrical"], notes: "Gate code 1234" });
  });

  it("reads an Outlook CSV export and uses the company as the name", () => {
    const csv = ["First Name,Last Name,Company,Job Title,E-mail Address,Mobile Phone,Business Phone", "Alex,Pipe,Pipe Pros,Plumber,alex@pipepros.example.test,555-555-0120,555-555-0121"].join("\r\n");
    const [v] = parseVendorText(csv, "outlook.csv").vendors;
    expect(v!.draft).toMatchObject({ name: "Pipe Pros", contactPerson: "Alex Pipe", mobile: "555-555-0120", phone: "555-555-0121", trades: ["plumbing"] });
  });

  it("reads cells pasted from a spreadsheet, with or without a header", () => {
    const withHeader = parseVendorText("Vendor\tCell\tService\nCool Air\t555 555 0130\tHVAC\n", "");
    expect(withHeader.format).toBe("spreadsheet");
    expect(withHeader.vendors[0]!.draft).toMatchObject({ name: "Cool Air", mobile: "555 555 0130", trades: ["heating_cooling"] });
    const bare = parseVendorText("Cool Air\t555 555 0130\tHVAC\nBug Busters\t555 555 0131\tPest\n", "");
    expect(bare.vendors.map((v) => [v.draft.name, v.draft.trades])).toEqual([
      ["Cool Air", ["heating_cooling"]],
      ["Bug Busters", ["pest"]],
    ]);
  });

  it("reads a typed list, one vendor per line", () => {
    const r = parseVendorText("Rapid Plumbing, 555 555 0140\nSparks Electrical - (555) 555-0141 - jobs@sparks.example.test\n\n", "");
    expect(r.vendors.map((v) => [v.draft.name, v.draft.mobile, v.draft.email, v.draft.trades])).toEqual([
      ["Rapid Plumbing", "555 555 0140", "", ["plumbing"]],
      ["Sparks Electrical", "(555) 555-0141", "jobs@sparks.example.test", ["electrical"]],
    ]);
  });

  it("reads contact cards shared from a phone (vCard 3.0, folded lines, several cards)", () => {
    const vcf = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Fixer;Sam;;;",
      "FN:Sam Fixer",
      "ORG:Rapid Plumbing;",
      "item1.TEL;type=CELL;type=VOICE;type=pref:(555) 555-01",
      " 50",
      "TEL;type=WORK;type=VOICE:(555) 555-0151",
      "EMAIL;type=INTERNET;type=WORK:sam@rapid.example.test",
      "NOTE:Ask for Sam\\, not the office",
      "END:VCARD",
      "BEGIN:VCARD",
      "VERSION:2.1",
      "FN;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:Cerrajer=C3=ADa Sol",
      "TEL;CELL:+34 612 34 56 78",
      "END:VCARD",
    ].join("\r\n");
    const r = parseVendorText(vcf, "contacts.vcf");
    expect(r.format).toBe("vcard");
    expect(r.vendors[0]!.draft).toMatchObject({
      name: "Rapid Plumbing",
      contactPerson: "Sam Fixer",
      mobile: "(555) 555-0150",
      phone: "(555) 555-0151",
      email: "sam@rapid.example.test",
      notes: "Ask for Sam, not the office",
      trades: ["plumbing"],
    });
    expect(r.vendors[1]!.draft).toMatchObject({ name: "Cerrajería Sol", kind: "person", mobile: "+34 612 34 56 78", trades: ["safety"] });
  });

  it("skips empty rows", () => {
    const r = parseVendorText("Name,Phone\n,\nRapid Plumbing,5555550160\n", "x.csv");
    expect(r.vendors).toHaveLength(1);
  });
});

function contact(name: string, category: (typeof CONTACT_CATEGORIES)[number], priority: number): MaintenanceContactV1 {
  return {
    contactId: "00000000-0000-4000-8000-000000000001",
    partyId: "00000000-0000-4000-8000-000000000002",
    name,
    kind: "organization",
    status: "active",
    version: 3,
    allProperties: true,
    notes: null,
    methods: [
      { method: "sms", address: "+15555550100", rank: 1, availability: "any_time", label: null },
      { method: "phone_call", address: "+15555550100", rank: 2, availability: "any_time", label: null },
    ],
    services: [{ category, urgencies: ["routine", "urgent", "emergency"], priority, notes: null }],
    propertyIds: [],
  };
}
