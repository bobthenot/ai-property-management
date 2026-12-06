/**
 * Data minimisation applied to untrusted text before it leaves the server.
 * Removes contact and payment identifiers that no current operation needs.
 * Names and addresses stay: lease extraction needs them. The model never
 * sees what was removed; the counts go into provenance.
 */

const RULES: { name: string; pattern: RegExp; replacement: string }[] = [
  { name: "email", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, replacement: "[email removed]" },
  // Australian BSB + account, or IBAN-like strings.
  { name: "bank_account", pattern: /\b\d{3}-?\d{3}\s+\d{6,10}\b|\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}\b/g, replacement: "[bank account removed]" },
  // Card-like numbers: 13–19 digits with optional spaces or dashes (after bank accounts, which also look like long digit runs).
  { name: "card_number", pattern: /\b(?:\d[ -]?){12,18}\d\b/g, replacement: "[card number removed]" },
  // Phone numbers: +country or a leading 0, 8+ digits in groups.
  { name: "phone", pattern: /(?:\+\d{1,3}[\s-]?)?\(?0?\d{1,4}\)?(?:[\s-]?\d{2,4}){2,4}\b/g, replacement: "[phone removed]" },
];

export function minimize(text: string, maxChars: number): { text: string; redactions: Record<string, number>; truncated: boolean } {
  const redactions: Record<string, number> = {};
  let out = text;
  for (const r of RULES) {
    out = out.replace(r.pattern, (m) => {
      // Avoid treating dates and money as phone numbers: require 8+ digits.
      if (r.name === "phone" && (m.replace(/\D/g, "").length < 8 || /^\s*\d{4}-\d{2}-\d{2}\s*$/.test(m))) return m;
      redactions[r.name] = (redactions[r.name] ?? 0) + 1;
      return r.replacement;
    });
  }
  const truncated = out.length > maxChars;
  return { text: truncated ? out.slice(0, maxChars) : out, redactions, truncated };
}
