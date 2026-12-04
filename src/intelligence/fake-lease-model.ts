import type { LlmClient, LlmRequest, LlmResult, Segment } from "./llm.js";

/**
 * A deterministic stand-in for the lease-reading model, for LOCAL and CI use
 * only (no paid model calls are authorised). It reads synthetic agreements
 * written like a standard residential tenancy agreement with plain patterns
 * and cites the exact character range of every value, so the real worker,
 * evidence checks and the owner's review run end to end. It is not an
 * extractor: anything it cannot find is reported as not stated, and the
 * owner confirms or enters every term. Its model id is visibly fake.
 */

export const FAKE_LEASE_MODEL = "fake:synthetic-template-reader";

/** Refuses outside local development and CI. */
export function assertFakeLeaseModelAllowed(env: Record<string, string | undefined>): void {
  if (env.APP_ENV !== "local" && env.APP_ENV !== "ci") {
    throw new Error("The fake lease reader is for local development and CI only (APP_ENV=local or ci).");
  }
}

interface Found {
  value: string;
  start: number;
  end: number;
}

function find(text: string, re: RegExp, pick: (m: RegExpExecArray) => string): Found | null {
  const m = re.exec(text);
  if (!m) return null;
  return { value: pick(m).trim(), start: m.index, end: m.index + m[0].length };
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
function isoDate(raw: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (iso) return raw;
  const dmy = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(raw);
  if (dmy) {
    const m = MONTHS.indexOf(dmy[2]!.toLowerCase());
    if (m >= 0) return `${dmy[3]}-${String(m + 1).padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
  }
  return null;
}
const DATE = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]+\s+\d{4})`;
const MONEY = String.raw`(?:\$|AUD\s?|EUR\s?|USD\s?|€)\s?([\d,]+(?:\.\d{2})?)`;

/** The key terms of a synthetic agreement, each with the passage it came from. */
export function readSyntheticLease(text: string): Record<string, Found | null> {
  const tenants: Found[] = [];
  for (const m of text.matchAll(/(?:Tenant\s*\d*|Resident)\s*:\s*([^\n]+)/g)) {
    tenants.push({ value: m[1]!.trim(), start: m.index!, end: m.index! + m[0].length });
  }
  const tenantNames = tenants.length
    ? { value: tenants.map((t) => t.value).join("; "), start: tenants[0]!.start, end: tenants.at(-1)!.end }
    : find(text, /Tenants?\s*:\s*([^\n.]+?(?: and [^\n.]+)?)\./, (m) => m[1]!.replace(/\s+and\s+/g, "; "));
  const start = find(text, new RegExp(String.raw`(?:starting|commencing|starts?)\s+(?:on\s+)?${DATE}`, "i"), (m) => isoDate(m[1]!) ?? "");
  const end = find(text, new RegExp(String.raw`(?:ending|ends?)\s+(?:on\s+)?${DATE}`, "i"), (m) => isoDate(m[1]!) ?? "");
  const rent = find(text, new RegExp(String.raw`[Rr]ent(?:\s+is)?\s*:?\s*${MONEY}\s*(?:per|a|each)?\s*(week|fortnight|month)?`), (m) => m[1]!.replace(/,/g, ""));
  const freqRaw = find(text, /(?:per|a|each)\s+(week|fortnight|month)|\b(weekly|fortnightly|monthly)\s+rent|month to month/i, (m) => (m[1] ?? m[2] ?? "month").toLowerCase());
  const frequency = freqRaw ? { ...freqRaw, value: freqRaw.value.startsWith("week") ? "weekly" : freqRaw.value.startsWith("fortnight") ? "fortnightly" : "monthly" } : null;
  const weekday = find(text, /due\s+(?:every|each|on)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i, (m) => m[1]!.toLowerCase());
  const dayOfMonth = find(text, /due\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?\s+(?:day\s+)?of\s+each\s+month|due\s+on\s+the\s+first\s+day/i, (m) => m[1] ?? "1");
  const agent = find(text, /(?:Landlord's agent|Managing agent|Agent)\s*:\s*([^\n.]+)/i, (m) => m[1]!);
  const termType = find(text, /\b(fixed term|periodic|month to month)\b/i, (m) => (m[1]!.toLowerCase() === "fixed term" ? "fixed" : "periodic"));
  return {
    tenant_names: tenantNames,
    landlord_names: find(text, /(?:Landlord|Owner|Lessor)\s*:\s*([^\n.]+)/, (m) => m[1]!),
    managing_agent: agent && !agent.value.toLowerCase().startsWith("none") ? agent : null,
    premises_address: find(text, /(?:The premises are|Premises\s*:|Room\s*:)\s*([^\n]+?)(?:,\s*including[^\n]*)?(?:\.|\n)/, (m) => m[1]!),
    term_type: termType,
    lease_start: start?.value ? start : null,
    lease_end: termType?.value === "fixed" && end?.value ? end : null,
    rent_amount: rent,
    rent_frequency: frequency,
    rent_due_day: frequency?.value === "monthly" ? dayOfMonth : weekday,
    payment_methods: find(text, /pay rent by ([^.\n]+)/i, (m) => m[1]!),
    grace_period_days: null,
    late_fee: null,
    late_fee_amount: null,
    security_deposit: find(text, new RegExp(String.raw`(?:bond|deposit)(?:\s+of)?\s*:?\s*${MONEY}`, "i"), (m) => m[1]!.replace(/,/g, "")),
  };
}

const ORDER = ["tenant_names", "landlord_names", "managing_agent", "premises_address", "term_type", "lease_start", "lease_end",
  "rent_amount", "rent_frequency", "rent_due_day", "payment_methods", "grace_period_days", "late_fee", "late_fee_amount", "security_deposit"];

export function fakeLeaseModel(): LlmClient {
  return {
    async complete(req: LlmRequest): Promise<LlmResult> {
      const doc = req.documents?.[0];
      const text = doc && doc.kind === "text" ? doc.data : "";
      const title = doc?.title ?? "Lease";
      if (req.system.startsWith("You read a residential lease and report its key terms")) {
        const found = readSyntheticLease(text);
        const segments: Segment[] = [];
        for (const key of ORDER) {
          const f = found[key];
          if (!f || !f.value) {
            segments.push({ text: `TERM | ${key} | NOT_STATED\n`, evidence: [] });
            continue;
          }
          segments.push({ text: `TERM | ${key} | `, evidence: [] });
          segments.push({ text: f.value, evidence: [{ document: title, locator: `chars ${f.start}-${f.end}`, excerpt: text.slice(f.start, f.end) }] });
          segments.push({ text: "\n", evidence: [] });
        }
        return { refused: false, text: "", segments };
      }
      // Sections and rules: this reader does not split or interpret clauses.
      return { refused: false, text: "", segments: [] };
    },
  };
}
