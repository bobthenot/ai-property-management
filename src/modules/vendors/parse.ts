import type { ContactUrgency } from "@/integrations/contracts/maintenance-contacts";
import { parseCsv } from "@/modules/money";

import { draftWithGuess, type VendorDraft } from "./draft";
import { defaultUrgencies, tradesFromCell } from "./trades";

/**
 * Vendors from whatever the owner already has:
 *  - a spreadsheet saved as CSV (any column order; Google Contacts and
 *    Outlook exports work as they are);
 *  - cells copied from Excel, Numbers or Google Sheets and pasted (tabs);
 *  - contact cards (.vcf) shared from a phone, iCloud or Google Contacts;
 *  - a plain list typed or pasted, one vendor per line ("Joe's Plumbing,
 *    213 555 0100").
 * Nothing is saved here: the owner reviews every row first.
 */

export interface ParsedVendors {
  format: "csv" | "spreadsheet" | "vcard" | "list";
  vendors: ParsedVendor[];
  /** Rows that had nothing usable (no name, no number, no email). */
  skipped: number;
}

export interface ParsedVendor {
  /** 1-based row or card number in the source, for messages. */
  source: number;
  draft: VendorDraft;
}

export function parseVendorText(text: string, fileName = ""): ParsedVendors {
  const clean = text.replace(/^﻿/, "");
  if (/\.vcf$/i.test(fileName) || /^\s*BEGIN:VCARD/im.test(clean)) return parseVcards(clean);
  const lines = clean.split(/\r?\n/).filter((l) => l.trim());
  const tabbed = lines.length > 0 && lines.filter((l) => l.includes("\t")).length >= Math.ceil(lines.length / 2);
  const rows = tabbed ? lines.map((l) => l.split("\t")) : parseCsv(clean);
  return parseRows(rows, tabbed ? "spreadsheet" : "csv");
}

// ---------------------------------------------------------------------------
// Rows (CSV and pasted cells)
// ---------------------------------------------------------------------------

type Role = "name" | "company" | "first" | "last" | "mobile" | "phone" | "phoneType" | "email" | "trade" | "notes" | "emergency" | "person";

const HEADERS: [Role, RegExp][] = [
  ["first", /^(first|given)( name)?$/],
  ["last", /^(last|family|sur)( ?name)?$/],
  ["company", /^(company|business|organi[sz]ation)( name)?$|^organi[sz]ation \d+ - name$|^vendor$|^supplier$/],
  ["person", /^(contact person|contact name|ask for|primary contact)$/],
  ["name", /^(name|full name|display name|vendor name|contact|nombre)$/],
  ["phoneType", /^phone \d+ - (type|label)$/],
  ["mobile", /mobile|cell|m[oó]vil/],
  ["email", /e-?mail|correo/],
  ["phone", /phone|tel|number|n[uú]mero/],
  ["trade", /^(trade|trades|service|services|category|categories|type|speciality|specialty|skills?|what they do|job title|title|labels|organi[sz]ation \d+ - title|work|oficio)$/],
  ["emergency", /emergenc|24\/7|after ?hours|urgen/],
  ["notes", /^(notes?|comments?|details|notas)$/],
];

function roleOf(header: string): Role | null {
  const h = header.trim().toLowerCase().replace(/\s+/g, " ");
  if (!h) return null;
  return HEADERS.find(([, re]) => re.test(h))?.[0] ?? null;
}

const EMAIL_CELL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_CELL = /^[+(]?\d[\d\s().\-/]{5,}\d$/;
const YES = /^(y|yes|true|1|x|si|sí|24\/7|✓|✔)$/i;

function parseRows(rows: string[][], format: "csv" | "spreadsheet"): ParsedVendors {
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim()));
  if (nonEmpty.length === 0) return { format, vendors: [], skipped: 0 };
  const header = nonEmpty[0]!.map(roleOf);
  const hasHeader = header.filter(Boolean).length >= 1 && !nonEmpty[0]!.some((c) => EMAIL_CELL.test(c.trim()) || PHONE_CELL.test(c.trim()));
  if (!hasHeader) return parseList(nonEmpty, format === "csv" ? "list" : "spreadsheet");

  const vendors: ParsedVendor[] = [];
  let skipped = 0;
  nonEmpty.slice(1).forEach((row, i) => {
    const get = (role: Role) =>
      header
        .map((r, at) => (r === role ? (row[at] ?? "").trim() : ""))
        .filter(Boolean);
    // Phones: a "Mobile"/"Cell" column is a mobile; Google's "Phone 1 - Type"
    // says what the next "Phone 1 - Value" is; any other phone column is an
    // office number unless there is no mobile at all.
    const mobiles = [...get("mobile")];
    const others: string[] = [];
    header.forEach((r, at) => {
      if (r !== "phone") return;
      const value = (row[at] ?? "").trim();
      if (!value) return;
      const typeCell = header[at - 1] === "phoneType" ? (row[at - 1] ?? "") : "";
      for (const v of value.split(/\s*:::\s*/)) (/mobile|cell/i.test(typeCell) ? mobiles : others).push(v);
    });
    if (mobiles.length === 0 && others.length > 0) mobiles.push(others.shift()!);

    const person = [get("first")[0], get("last")[0]].filter(Boolean).join(" ") || get("person")[0] || "";
    const company = get("company")[0] ?? "";
    const name = get("name")[0] || company || person;
    const email = get("email")[0]?.split(/\s*:::\s*/)[0] ?? "";
    const tradeText = get("trade").join(" ");
    const notes = get("notes").join(" ").slice(0, 2000);
    const emergencyCell = get("emergency")[0];
    if (!name && mobiles.length === 0 && !email) {
      skipped++;
      return;
    }
    const draft = draftWithGuess(
      {
        name: name || mobiles[0] || email,
        kind: company || !person ? "organization" : "person",
        mobile: mobiles[0] ?? "",
        phone: others[0] ?? "",
        email,
        notes,
        contactPerson: company && person && person !== name ? person : "",
        trades: tradeText ? tradesFromCell(tradeText) : [],
      },
      [tradeText],
    );
    if (emergencyCell !== undefined) applyEmergency(draft, YES.test(emergencyCell));
    vendors.push({ source: i + 2, draft });
  });
  return { format, vendors, skipped };
}

/** No header row: work out each cell from what it looks like. */
function parseList(rows: string[][], format: "list" | "spreadsheet"): ParsedVendors {
  const vendors: ParsedVendor[] = [];
  let skipped = 0;
  rows.forEach((row, i) => {
    // "Joe's Plumbing - 213 555 0100" typed on one line: split on dashes too.
    const cells = (row.length === 1 ? row[0]!.split(/\s+[-–|]\s+|;/) : row).map((c) => c.trim()).filter(Boolean);
    const email = cells.find((c) => EMAIL_CELL.test(c)) ?? "";
    const phones = cells.filter((c) => PHONE_CELL.test(c));
    const words = cells.filter((c) => c !== email && !phones.includes(c));
    if (words.length === 0 && phones.length === 0 && !email) {
      skipped++;
      return;
    }
    const name = words[0] ?? email ?? phones[0]!;
    const rest = words.slice(1).join(" ");
    const draft = draftWithGuess({ name, mobile: phones[0] ?? "", phone: phones[1] ?? "", email, trades: rest ? tradesFromCell(rest) : [] }, [rest]);
    vendors.push({ source: i + 1, draft });
  });
  return { format, vendors, skipped };
}

function applyEmergency(d: VendorDraft, yes: boolean) {
  for (const c of d.trades) {
    const base = defaultUrgencies(c).filter((u) => u !== "emergency");
    d.urgencies[c] = (yes ? [...base, "emergency"] : base) as ContactUrgency[];
  }
}

// ---------------------------------------------------------------------------
// vCard (2.1, 3.0, 4.0)
// ---------------------------------------------------------------------------

interface VProp {
  name: string;
  params: string;
  value: string;
}

function unescapeV(v: string): string {
  return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}

function decodeQuotedPrintable(v: string): string {
  const bytes: number[] = [];
  const s = v.replace(/=\r?\n/g, "");
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "=" && /^[0-9A-F]{2}$/i.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(s.charCodeAt(i) & 0xff);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function parseVcards(text: string): ParsedVendors {
  // Unfold: a line starting with a space or tab continues the previous one.
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const cards: VProp[][] = [];
  let current: VProp[] | null = null;
  for (const line of lines) {
    if (/^BEGIN:VCARD/i.test(line)) current = [];
    else if (/^END:VCARD/i.test(line)) {
      if (current) cards.push(current);
      current = null;
    } else if (current) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const [rawName, ...params] = line.slice(0, colon).split(";");
      const name = rawName!.replace(/^item\d+\./i, "").toUpperCase();
      let value = line.slice(colon + 1);
      const p = params.join(";");
      if (/ENCODING=QUOTED-PRINTABLE/i.test(p)) value = decodeQuotedPrintable(value);
      current.push({ name, params: p.toLowerCase(), value });
    }
  }
  const vendors: ParsedVendor[] = [];
  let skipped = 0;
  cards.forEach((card, i) => {
    const one = (n: string) => card.find((p) => p.name === n);
    const all = (n: string) => card.filter((p) => p.name === n);
    const fn = unescapeV(one("FN")?.value ?? "");
    const n = (one("N")?.value ?? "").split(";").map(unescapeV);
    const person = fn || [n[1], n[0]].filter(Boolean).join(" ");
    const org = unescapeV((one("ORG")?.value ?? "").split(";")[0] ?? "");
    const title = unescapeV(one("TITLE")?.value ?? "");
    const categories = unescapeV(one("CATEGORIES")?.value ?? "");
    const note = unescapeV(one("NOTE")?.value ?? "");
    const tels = all("TEL").map((t) => ({ number: unescapeV(t.value.replace(/^tel:/i, "")), params: t.params }));
    const isMobile = (t: { params: string }) => /cell|mobile|iphone|text/.test(t.params);
    const mobile = tels.find(isMobile) ?? (tels.every((t) => !/work|home|fax/.test(t.params)) ? tels[0] : tels.find((t) => !/fax/.test(t.params)));
    const office = tels.find((t) => t !== mobile && !/fax/.test(t.params));
    const email = unescapeV(all("EMAIL").sort((a, b) => Number(/pref/.test(b.params)) - Number(/pref/.test(a.params)))[0]?.value ?? "");
    const name = org || person;
    if (!name && !mobile && !email) {
      skipped++;
      return;
    }
    vendors.push({
      source: i + 1,
      draft: draftWithGuess(
        {
          name: name || mobile?.number || email,
          kind: org || !person ? "organization" : "person",
          mobile: mobile?.number ?? "",
          phone: office?.number ?? "",
          email,
          notes: note.slice(0, 2000),
          contactPerson: org && person && person !== org ? person : "",
          trades: tradesFromCell([title, categories].join(" ")),
        },
        [person, title, categories, note],
      ),
    });
  });
  return { format: "vcard", vendors, skipped };
}

/** A starter spreadsheet for owners who want to type their list. */
export const TEMPLATE_CSV = [
  "Name,Mobile,Email,Trade,Emergencies,Notes",
  "Example Plumbing,(555) 555-0100,jobs@plumbing.example.com,Plumbing,Yes,Ask for Sam",
  "Example Electrical,(555) 555-0101,,Electrical,No,",
].join("\n");
