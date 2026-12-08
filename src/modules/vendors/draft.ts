import {
  CONTACT_CATEGORIES,
  type ContactCategory,
  type ContactUrgency,
  type MaintenanceContactInput,
  type MaintenanceContactV1,
} from "@/integrations/contracts/maintenance-contacts";

import { formatPhone, toE164 } from "./phone";
import { defaultUrgencies, guessTrades } from "./trades";

/**
 * A vendor as the owner edits it: a handful of plain fields. Turned into the
 * stored shape (MaintenanceContactInput: ranked methods, services with
 * urgencies and priority) by toContactInput, and back by draftFromContact.
 */
export interface VendorDraft {
  contactId?: string;
  version?: number;
  name: string;
  kind: "person" | "organization";
  /** A mobile: jobs are texted here. As typed; normalised on save. */
  mobile: string;
  /** An office or landline number: kept for the owner, never texted. */
  phone: string;
  email: string;
  /** How jobs are sent when they have both a mobile and an email. */
  prefers: "sms" | "email";
  /** business_hours: only contact them Monday to Friday, 8am to 6pm property time. */
  hours: "any_time" | "business_hours";
  trades: ContactCategory[];
  /** Per trade; a trade missing here uses defaultUrgencies. */
  urgencies: Partial<Record<ContactCategory, ContactUrgency[]>>;
  /** Per trade: 1 = first call. Missing: after the vendors already on file. */
  priority: Partial<Record<ContactCategory, number>>;
  allProperties: boolean;
  propertyIds: string[];
  notes: string;
  /** The person to ask for at a company (method label). */
  contactPerson: string;
  status: "active" | "paused" | "archived";
}

export function emptyDraft(): VendorDraft {
  return {
    name: "",
    kind: "organization",
    mobile: "",
    phone: "",
    email: "",
    prefers: "sms",
    hours: "any_time",
    trades: [],
    urgencies: {},
    priority: {},
    allProperties: true,
    propertyIds: [],
    notes: "",
    contactPerson: "",
    status: "active",
  };
}

/** A new draft with the trades its name suggests already ticked. */
export function draftWithGuess(partial: Partial<VendorDraft> & { name: string }, extraText: string[] = []): VendorDraft {
  const d = { ...emptyDraft(), ...partial };
  if (d.trades.length === 0) d.trades = guessTrades(d.name, d.notes, ...extraText);
  return d;
}

export function urgenciesFor(d: VendorDraft, category: ContactCategory): ContactUrgency[] {
  return d.urgencies[category] ?? defaultUrgencies(category);
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface DraftProblem {
  field: "name" | "mobile" | "phone" | "email" | "trades" | "contact";
  message: string;
}

/** What stops this draft being saved, in the owner's words. Empty = fine. */
export function draftProblems(d: VendorDraft, countryCode: string): DraftProblem[] {
  const out: DraftProblem[] = [];
  if (!d.name.trim()) out.push({ field: "name", message: "Add a name." });
  if (d.name.trim().length > 120) out.push({ field: "name", message: "Keep the name under 120 characters." });
  if (d.mobile.trim() && !toE164(d.mobile, countryCode)) out.push({ field: "mobile", message: "This doesn't look like a phone number." });
  if (d.phone.trim() && !toE164(d.phone, countryCode)) out.push({ field: "phone", message: "This doesn't look like a phone number." });
  if (d.email.trim() && !EMAIL.test(d.email.trim())) out.push({ field: "email", message: "This doesn't look like an email address." });
  if (d.status !== "archived" && !d.mobile.trim() && !d.phone.trim() && !d.email.trim()) {
    out.push({ field: "contact", message: "Add a mobile or an email so jobs can reach them." });
  }
  if (d.status !== "archived" && d.trades.length === 0) out.push({ field: "trades", message: "Pick what they do." });
  return out;
}

/** Things worth knowing that don't stop a save. */
export function draftWarnings(d: VendorDraft): string[] {
  if (d.status === "archived") return [];
  const out: string[] = [];
  if (!d.mobile.trim() && !d.email.trim() && d.phone.trim()) {
    out.push("Only an office number: the assistant can't text or email jobs to them, so it will ask you instead.");
  }
  if (!d.allProperties && d.propertyIds.length === 0) out.push("Not linked to any property yet, so no jobs will go to them.");
  return out;
}

/**
 * The stored shape. Methods in order of preference: the way jobs are sent
 * first (text or email), then the other one, then phone calls.
 * `priorityFallback` gives the priority for a trade the draft doesn't set.
 */
export function toContactInput(
  d: VendorDraft,
  countryCode: string,
  priorityFallback: (category: ContactCategory) => number = () => 1,
): MaintenanceContactInput & { expectedVersion?: number } {
  const mobile = d.mobile.trim() ? toE164(d.mobile, countryCode) : null;
  const phone = d.phone.trim() ? toE164(d.phone, countryCode) : null;
  const email = d.email.trim() || null;
  const label = d.contactPerson.trim() || undefined;
  const sms = mobile ? { method: "sms" as const, address: mobile, availability: d.hours, label } : null;
  const mail = email ? { method: "email" as const, address: email, availability: d.hours, label } : null;
  const ordered = d.prefers === "email" ? [mail, sms] : [sms, mail];
  const calls = [...new Set([mobile, phone].filter((n): n is string => !!n))].map((address) => ({
    method: "phone_call" as const,
    address,
    availability: d.hours,
    label: address === phone && address !== mobile ? (label ? `${label}, office` : "Office") : label,
  }));
  const trades = CONTACT_CATEGORIES.filter((c) => d.trades.includes(c));
  return {
    ...(d.contactId ? { contactId: d.contactId, expectedVersion: d.version } : {}),
    name: d.name.trim(),
    kind: d.kind,
    status: d.status,
    allProperties: d.allProperties,
    propertyIds: d.allProperties ? [] : d.propertyIds,
    ...(d.notes.trim() ? { notes: d.notes.trim().slice(0, 2000) } : {}),
    methods: [...ordered.filter((m) => m !== null), ...calls],
    services: trades.map((category) => ({
      category,
      urgencies: urgenciesFor(d, category),
      priority: d.priority[category] ?? priorityFallback(category),
    })),
  };
}

/** A stored contact, ready to edit. */
export function draftFromContact(c: MaintenanceContactV1): VendorDraft {
  const methods = [...c.methods].sort((a, b) => a.rank - b.rank);
  const sms = methods.find((m) => m.method === "sms");
  const email = methods.find((m) => m.method === "email");
  const office = methods.find((m) => m.method === "phone_call" && m.address !== sms?.address);
  const first = methods.find((m) => m.method === "sms" || m.method === "email");
  const label = methods.find((m) => m.label && !/office$/i.test(m.label))?.label ?? "";
  return {
    contactId: c.contactId,
    version: c.version,
    name: c.name,
    kind: c.kind,
    mobile: sms ? formatPhone(sms.address) : "",
    phone: office ? formatPhone(office.address) : "",
    email: email?.address ?? "",
    prefers: first?.method === "email" ? "email" : "sms",
    hours: methods.length > 0 && methods.every((m) => m.availability === "business_hours") ? "business_hours" : "any_time",
    trades: c.services.map((s) => s.category),
    urgencies: Object.fromEntries(c.services.map((s) => [s.category, s.urgencies])),
    priority: Object.fromEntries(c.services.map((s) => [s.category, s.priority])),
    allProperties: c.allProperties,
    propertyIds: c.propertyIds,
    notes: c.notes ?? "",
    contactPerson: label,
    status: c.status,
  };
}

/**
 * Adds what an upload knows about a vendor already on file, without losing
 * what the owner set: new trades are added, contact details fill blanks.
 */
export function mergeIntoExisting(existing: VendorDraft, incoming: VendorDraft): VendorDraft {
  return {
    ...existing,
    mobile: existing.mobile || incoming.mobile,
    phone: existing.phone || incoming.phone,
    email: existing.email || incoming.email,
    contactPerson: existing.contactPerson || incoming.contactPerson,
    notes: existing.notes || incoming.notes,
    trades: CONTACT_CATEGORIES.filter((c) => existing.trades.includes(c) || incoming.trades.includes(c)),
    urgencies: { ...incoming.urgencies, ...existing.urgencies },
    status: existing.status === "archived" ? "active" : existing.status,
  };
}

/**
 * Priorities for new vendors: the first vendor for a trade is first call
 * (1); each one added after it is the next backup. Call once per save batch.
 */
export function priorityAllocator(contacts: MaintenanceContactV1[]): (category: ContactCategory) => number {
  const next = new Map<ContactCategory, number>();
  return (category) => {
    if (!next.has(category)) {
      const taken = contacts
        .filter((c) => c.status !== "archived")
        .flatMap((c) => c.services.filter((s) => s.category === category).map((s) => s.priority));
      next.set(category, taken.length === 0 ? 1 : Math.max(...taken) + 1);
    }
    const p = Math.min(20, next.get(category)!);
    next.set(category, p + 1);
    return p;
  };
}
