/**
 * Turns a drafted reply into plain SMS text and checks the link rules.
 * Also redacts sensitive numbers from inbound texts before storage.
 */

const SHORTENERS = [
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "goo.gl",
  "ow.ly",
  "is.gd",
  "buff.ly",
  "rebrand.ly",
  "cutt.ly",
  "shorturl.at",
  "tiny.cc",
];

const URL_RE = /\bhttps?:\/\/[^\s<>()]+/gi;

/** Strip markdown the model may produce; SMS shows it literally. */
export function toPlainSms(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1: $2") // [label](url)
    .replace(/^#{1,6}\s+/gm, "") // headings
    .replace(/(\*\*|__)(.+?)\1/g, "$2") // bold
    .replace(/(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g, "$1") // italics
    .replace(/`{1,3}([^`]*)`{1,3}/g, "$1") // code
    .replace(/^\s*[*+]\s+/gm, "- ") // bullets
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface LinkCheck {
  ok: boolean;
  problems: string[];
}

/** At most one link, full domains only (carriers filter public shorteners). */
export function checkLinks(text: string, maxLinks = 1): LinkCheck {
  const urls = text.match(URL_RE) ?? [];
  const problems: string[] = [];
  if (urls.length > maxLinks) problems.push(`has ${urls.length} links, limit is ${maxLinks}`);
  for (const u of urls) {
    let host: string;
    try {
      host = new URL(u).hostname.toLowerCase();
    } catch {
      problems.push(`invalid link: ${u}`);
      continue;
    }
    if (SHORTENERS.some((s) => host === s || host.endsWith(`.${s}`))) {
      problems.push(`link shortener not allowed: ${host}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export interface Redaction {
  text: string;
  redacted: string[];
}

/**
 * Remove card numbers, US social security numbers and bank account numbers
 * from a text before it is stored or shown to a model.
 */
export function redactSensitive(text: string): Redaction {
  const kinds = new Set<string>();
  let out = text.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => {
    const digits = m.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) {
      kinds.add("card_number");
      return "[card number removed]";
    }
    return m;
  });
  out = out.replace(/\b\d{3}-\d{2}-\d{4}\b/g, () => {
    kinds.add("government_id");
    return "[ID number removed]";
  });
  out = out.replace(
    /\b(bsb|routing|account|acct)(\s*(number|no\.?|#))?\s*[:#]?\s*(\d[\d -]{4,16}\d)\b/gi,
    (_m, label: string) => {
      kinds.add("bank_account");
      return `${label} [number removed]`;
    },
  );
  return { text: out, redacted: [...kinds] };
}

export const SENSITIVE_DATA_REPLY =
  "For your security, please don't send card, bank or ID numbers by text. We've removed it from our records.";
