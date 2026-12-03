import { z } from "zod";

/**
 * Lease terms, version 1: the key facts of one lease version that other
 * agents need as structured values (the late payments agent pre-fills its
 * intake rules from them; the lease agent quotes them). Workflow W1 step 3:
 * every term carries its value, page and verbatim excerpt, and a status. A
 * term the lease does not state, or states unclearly, has no value. Nothing
 * is invented: a value without a citation is never "found".
 *
 * Every value stays unverified until the owner confirms it beside its source.
 */

export const TERM_KINDS = ["money", "date", "integer", "day", "enum", "names", "text"] as const;
export type TermKind = (typeof TERM_KINDS)[number];

export interface TermDefinition {
  label: string;
  kind: TermKind;
  /** For "enum" terms. */
  options?: readonly string[];
  /** One line telling the reader what to look for and how to write it. */
  hint: string;
}

/** The order here is the order the owner sees them in. */
export const LEASE_TERMS = {
  tenant_names: {
    label: "Tenants",
    kind: "names",
    hint: "full names of every tenant who signs the lease, separated by ';'",
  },
  landlord_names: {
    label: "Landlord",
    kind: "names",
    hint: "the landlord or lessor named in the lease, separated by ';' if several (not the managing agent)",
  },
  managing_agent: {
    label: "Managing agent",
    kind: "text",
    hint: "the property manager or agent acting for the landlord, if the lease names one",
  },
  premises_address: {
    label: "Premises",
    kind: "text",
    hint: "the address of the rented premises, including the unit or room if stated",
  },
  term_type: {
    label: "Lease type",
    kind: "enum",
    options: ["fixed", "periodic"],
    hint: "'fixed' for a fixed term with an end date, 'periodic' for month-to-month or week-to-week",
  },
  lease_start: { label: "Start date", kind: "date", hint: "the date the tenancy starts, as YYYY-MM-DD" },
  lease_end: { label: "End date", kind: "date", hint: "the date a fixed term ends, as YYYY-MM-DD" },
  rent_amount: {
    label: "Rent",
    kind: "money",
    hint: "the rent for one rent period as a plain number such as 2400.00, without the currency symbol (never convert weekly rent to monthly)",
  },
  rent_frequency: {
    label: "Rent period",
    kind: "enum",
    options: ["weekly", "fortnightly", "monthly"],
    hint: "how often the rent amount is due: weekly, fortnightly or monthly",
  },
  rent_due_day: {
    label: "Rent due",
    kind: "day",
    hint: "for monthly rent the day of the month as a number (1 for the first); for weekly or fortnightly rent the weekday in lower case, such as monday",
  },
  payment_methods: {
    label: "How rent is paid",
    kind: "text",
    hint: "how and where rent must be paid, in a few words (no account numbers)",
  },
  grace_period_days: {
    label: "Grace period (days)",
    kind: "integer",
    hint: "how many days after the due date rent may be paid before it is late or a late fee applies, as a whole number",
  },
  late_fee: {
    label: "Late fee",
    kind: "text",
    hint: "one sentence saying what is charged when rent is late and when, with the amounts the lease gives",
  },
  late_fee_amount: {
    label: "Late fee amount",
    kind: "money",
    hint: "the first flat late fee as a plain number; leave it out if the fee is only a percentage or a daily charge",
  },
  security_deposit: {
    label: "Security deposit",
    kind: "money",
    hint: "the security deposit or bond as a plain number",
  },
} as const satisfies Record<string, TermDefinition>;

export type LeaseTermKey = keyof typeof LEASE_TERMS;
export const LEASE_TERM_KEYS = Object.keys(LEASE_TERMS) as LeaseTermKey[];

/** Weekdays accepted for a weekly or fortnightly due day. */
export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

/** Money in integer minor units (cents) with its ISO currency (architecture.md §5). */
export const moneyValue = z.object({ amount_minor: z.number().int().positive().max(1_000_000_000), currency: z.string().regex(/^[A-Z]{3}$/) }).strict();

/** A term's value: a string (date, enum, day, text), a whole number, a list of names, or money. */
export const termValue = z.union([z.string().min(1).max(500), z.number().int(), z.array(z.string().min(1).max(120)).min(1).max(12), moneyValue]);
export type TermValue = z.infer<typeof termValue>;

export const termEvidence = z
  .object({
    /** "p. 4" for a PDF, "chars 120-260" for text. */
    locator: z.string().min(1).max(40),
    /** Verbatim text from the lease. */
    excerpt: z.string().min(1).max(2000),
  })
  .strict();

export const EXTRACTION_STATUSES = ["found", "unclear", "not_stated"] as const;

export const leaseTerm = z
  .object({
    key: z.enum(LEASE_TERM_KEYS as [LeaseTermKey, ...LeaseTermKey[]]),
    /** found: a value with a citation. unclear: the lease is ambiguous, contradicts itself, or the value would not validate. not_stated: the lease does not say. */
    status: z.enum(EXTRACTION_STATUSES),
    value: termValue.nullable(),
    evidence: z.array(termEvidence).max(5),
    /** Why a term is unclear, or what code validation noticed about a found value. */
    note: z.string().max(300).nullable(),
  })
  .strict()
  .refine((t) => (t.status === "found") === (t.value !== null), { message: "only a found term has a value" })
  .refine((t) => t.status !== "found" || t.evidence.length > 0, { message: "a found term needs evidence" });

export const leaseTermsV1 = z
  .object({
    schemaVersion: z.literal(1),
    extractedBy: z
      .object({ agentId: z.string().max(60), agentVersion: z.string().max(40), model: z.string().max(80) })
      .strict(),
    extractedAt: z.iso.datetime(),
    terms: z.array(leaseTerm).length(LEASE_TERM_KEYS.length),
  })
  .strict()
  .refine((v) => new Set(v.terms.map((t) => t.key)).size === v.terms.length, { message: "one entry per term" });

export type LeaseTerm = z.infer<typeof leaseTerm>;
export type LeaseTermsV1 = z.infer<typeof leaseTermsV1>;

/**
 * Normalises and checks one value for a term. Returns the value to store, or
 * a reason it is not valid. Used on extracted values and on owner edits, so
 * the same rules apply to both.
 */
export function normaliseTermValue(key: LeaseTermKey, raw: unknown, currency: string): { ok: true; value: TermValue } | { ok: false; reason: string } {
  const def: TermDefinition = LEASE_TERMS[key];
  const text = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : null;
  switch (def.kind) {
    case "money": {
      if (raw && typeof raw === "object" && "amount_minor" in raw) {
        const parsed = moneyValue.safeParse(raw);
        return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: "Expected an amount." };
      }
      if (text === null) return { ok: false, reason: "Expected an amount." };
      const cleaned = text.replace(/^[A-Z]{3}\s*/i, "").replace(/^[^\d]+/, "").replace(/,/g, "").replace(/\s*[A-Z]{3}$/i, "");
      if (!/^\d{1,7}(\.\d{1,2})?$/.test(cleaned)) return { ok: false, reason: `"${text.slice(0, 40)}" is not a single amount.` };
      const n = Number(cleaned);
      if (!(n > 0)) return { ok: false, reason: "The amount must be more than zero." };
      return { ok: true, value: { amount_minor: Math.round(n * 100), currency } };
    }
    case "date": {
      if (text === null || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return { ok: false, reason: "Expected a date as YYYY-MM-DD." };
      const d = new Date(`${text}T00:00:00Z`);
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== text) return { ok: false, reason: `${text} is not a real date.` };
      const year = d.getUTCFullYear();
      if (year < 1980 || year > 2100) return { ok: false, reason: `${text} is outside the expected range.` };
      return { ok: true, value: text };
    }
    case "integer": {
      if (text === null || !/^\d{1,3}$/.test(text)) return { ok: false, reason: "Expected a whole number of days." };
      const n = Number(text);
      if (n > 60) return { ok: false, reason: `${n} days is longer than any grace period the platform expects.` };
      return { ok: true, value: n };
    }
    case "day": {
      if (text === null) return { ok: false, reason: "Expected a day." };
      const lower = text.toLowerCase().replace(/(st|nd|rd|th)$/, "");
      if (/^\d{1,2}$/.test(lower)) {
        const n = Number(lower);
        if (n < 1 || n > 31) return { ok: false, reason: `${n} is not a day of the month.` };
        return { ok: true, value: String(n) };
      }
      if ((WEEKDAYS as readonly string[]).includes(lower)) return { ok: true, value: lower };
      return { ok: false, reason: `"${text.slice(0, 40)}" is not a day of the month or a weekday.` };
    }
    case "enum": {
      const lower = text?.toLowerCase() ?? "";
      if (!def.options?.includes(lower)) return { ok: false, reason: `Expected one of ${def.options?.join(", ")}.` };
      return { ok: true, value: lower };
    }
    case "names": {
      const list = Array.isArray(raw) ? raw.map(String) : text === null ? [] : text.split(/;|\n/);
      const names = list.map((n) => n.trim().replace(/\s+/g, " ")).filter(Boolean);
      if (!names.length) return { ok: false, reason: "Expected at least one name." };
      if (names.length > 12 || names.some((n) => n.length > 120)) return { ok: false, reason: "Too many names, or a name is too long." };
      return { ok: true, value: names };
    }
    case "text": {
      if (text === null || !text) return { ok: false, reason: "Expected some text." };
      if (text.length > 500) return { ok: false, reason: "Keep it under 500 characters." };
      return { ok: true, value: text.replace(/\s+/g, " ") };
    }
  }
}

/** How a value reads to the owner. */
export function formatTermValue(key: LeaseTermKey, value: unknown): string {
  if (value === null || value === undefined) return "";
  const def: TermDefinition = LEASE_TERMS[key];
  if (Array.isArray(value)) return value.join("; ");
  if (def.kind === "money" && typeof value === "object" && value && "amount_minor" in value) {
    const m = value as { amount_minor: number; currency: string };
    return `${m.currency} ${(m.amount_minor / 100).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (def.kind === "day" && /^\d+$/.test(String(value))) {
    const n = Number(value);
    const suffix = n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th";
    return `${n}${suffix} of the month`;
  }
  if (def.kind === "day") return String(value).replace(/^./, (c) => c.toUpperCase());
  if (key === "grace_period_days") return `${value} day${value === 1 ? "" : "s"}`;
  return String(value);
}
