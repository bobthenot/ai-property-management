import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  LEASE_TOPICS,
  RULE_EFFECTS,
  leaseRulesV1,
  type LeaseRule,
  type LeaseRulesV1,
  type LeaseTopic,
} from "../integrations/contracts/lease-rules.js";
import type { Evidence, LlmClient, LlmDocument, Segment } from "./llm.js";

/**
 * Lease rules: read the lease once, pull out every rule with the clause and
 * page it came from, and sort them by topic. The lease agent then only sees
 * the rules for the topic the director picked, instead of the whole lease.
 *
 * Extraction uses citations, so every rule's evidence is text the API found
 * in the lease, not text the model typed. A rule with no citation is dropped.
 */

export const EXTRACTOR_ID = "lease-rules-extractor";
export const EXTRACTOR_VERSION = "0.1";

export const EXTRACT_PROMPT = `You read a residential lease and list every rule in it that a tenant might ask about.

Write one rule per line, in exactly this form, and nothing else:
RULE | <topic> | <clause> | <effect> | <statement>

- topic: one of ${LEASE_TOPICS.join(", ")}.
- clause: the lease's own reference for it, such as "Clause 7", "Section 12(b)" or "Addendum A, item 3". Write "none" if it has none.
- effect: one of ${RULE_EFFECTS.join(", ")}. "needs_consent" means the tenant must ask the landlord first. "info" is for amounts, dates and facts such as the rent or the deposit.
- statement: one plain sentence saying what the lease says, with the amounts, limits and dates it gives. Cite the lease passage it comes from. Do not interpret, give advice, or say whether a term is lawful.

Cover the whole lease, including addenda and house rules. Split a clause that covers several things into one rule per thing. Do not list signatures, names, or contact details.`;

/** Turns the extractor's cited lines into rules. Lines without a citation are skipped. */
export function parseRuleLines(segments: Segment[]): { rules: Omit<LeaseRule, "id">[]; skipped: string[] } {
  // Lay the segments end to end, remembering where each one sits.
  let offset = 0;
  const spans = segments.map((s) => {
    const span = { start: offset, end: offset + s.text.length, evidence: s.evidence };
    offset = span.end;
    return span;
  });
  const full = segments.map((s) => s.text).join("");

  const rules: Omit<LeaseRule, "id">[] = [];
  const skipped: string[] = [];
  let lineStart = 0;
  for (const line of full.split("\n")) {
    const lineEnd = lineStart + line.length;
    const start = lineStart;
    lineStart = lineEnd + 1;
    const parts = line.split("|").map((p) => p.trim());
    if (parts[0] !== "RULE") continue;
    const [, topic, clause, effect, ...rest] = parts;
    const statement = rest.join(" | ").trim();
    const evidence: Evidence[] = spans
      .filter((s) => s.start < lineEnd && s.end > start)
      .flatMap((s) => s.evidence);
    if (!LEASE_TOPICS.includes(topic as LeaseTopic) || !RULE_EFFECTS.includes(effect as never) || !statement) {
      skipped.push(line);
      continue;
    }
    if (!evidence.length) {
      skipped.push(line);
      continue;
    }
    const seen = new Set<string>();
    rules.push({
      topic: topic as LeaseTopic,
      clause: !clause || /^none$/i.test(clause) ? null : clause.slice(0, 60),
      effect: effect as LeaseRule["effect"],
      statement: statement.slice(0, 500),
      evidence: evidence
        .filter((e) => (seen.has(e.locator + e.excerpt) ? false : (seen.add(e.locator + e.excerpt), true)))
        .slice(0, 5)
        .map((e) => ({ locator: e.locator, excerpt: e.excerpt.slice(0, 2000) })),
      verificationStatus: "proposed",
    });
  }
  return { rules, skipped };
}

export async function extractLeaseRules(
  llm: LlmClient,
  model: string,
  lease: LlmDocument,
  opts: { propertyId: string; sourceSha256: string; now?: Date },
): Promise<{ result: LeaseRulesV1; skipped: string[]; truncated: boolean }> {
  const res = await llm.complete({
    model,
    system: EXTRACT_PROMPT,
    messages: [{ role: "user", content: "List every rule in the attached lease." }],
    documents: [lease],
    maxTokens: 16000,
    effort: "medium",
  });
  if (res.refused) throw new Error("The model declined to read this lease");
  const { rules, skipped } = parseRuleLines(res.segments ?? []);
  const result = leaseRulesV1.parse({
    schemaVersion: 1,
    propertyId: opts.propertyId,
    leaseVersion: { id: randomUUID(), title: lease.title, sourceSha256: opts.sourceSha256, verificationStatus: "proposed" },
    extractedBy: { agentId: EXTRACTOR_ID, agentVersion: EXTRACTOR_VERSION, model },
    extractedAt: (opts.now ?? new Date()).toISOString(),
    rules: rules.map((r, i) => ({ id: `R${i + 1}`, ...r })),
  });
  return { result, skipped, truncated: res.truncated === true };
}

export function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function loadLeaseRules(path: string): LeaseRulesV1 {
  return leaseRulesV1.parse(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * Problems that make a rules file unsafe to answer from: it belongs to
 * another property, or the lease file changed since it was extracted.
 */
export function leaseRulesProblems(rules: LeaseRulesV1, opts: { propertyId: string; leaseFile?: string }): string[] {
  const out: string[] = [];
  if (rules.propertyId !== opts.propertyId) out.push("The lease rules belong to a different property.");
  if (opts.leaseFile) {
    let sha: string | undefined;
    try {
      sha = sha256File(opts.leaseFile);
    } catch {
      // The lease itself is optional once the rules exist.
    }
    if (sha && sha !== rules.leaseVersion.sourceSha256) {
      out.push(`${opts.leaseFile} changed since the rules were extracted. Run npm run lease:extract again.`);
    }
  }
  return out;
}

/** Loads the rules and refuses a file for another property or an outdated lease. */
export function loadCheckedLeaseRules(path: string, opts: { propertyId: string; leaseFile?: string }): LeaseRulesV1 {
  const rules = loadLeaseRules(path);
  const problems = leaseRulesProblems(rules, opts);
  if (problems.length) throw new Error(`${path}: ${problems.join(" ")}`);
  return rules;
}

/** Sets the owner's verdict on some rules. Unknown ids are returned, not ignored. */
export function setRuleStatus(
  rules: LeaseRulesV1,
  ids: string[],
  status: LeaseRule["verificationStatus"],
): { rules: LeaseRulesV1; unknown: string[] } {
  const known = new Set(rules.rules.map((r) => r.id));
  const wanted = new Set(ids);
  const next = leaseRulesV1.parse({
    ...rules,
    rules: rules.rules.map((r) => (wanted.has(r.id) ? { ...r, verificationStatus: status } : r)),
  });
  return { rules: next, unknown: ids.filter((id) => !known.has(id)) };
}

/**
 * The rules the lease agent sees for a topic: that topic's rules plus any
 * filed under "other". Rejected rules are never used. This is the stand-in
 * for get_lease_clause(topic) from docs/intelligence.md.
 */
export function rulesForTopic(rules: LeaseRulesV1, topic: LeaseTopic): LeaseRule[] {
  return rules.rules.filter((r) => r.verificationStatus !== "rejected" && (r.topic === topic || r.topic === "other"));
}
