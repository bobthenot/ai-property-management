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
export const EXTRACTOR_VERSION = "0.2";

/**
 * The lease is read in several passes, one per group of topics, so no single
 * answer runs out of room on a long lease (the first real run stopped before
 * the pets clause). The lease is cached between passes, so they cost little
 * more than one read. "other" goes last, for anything the groups don't cover.
 */
export const TOPIC_GROUPS: readonly (readonly LeaseTopic[])[] = [
  ["rent_and_payments", "deposit"],
  ["utilities_and_services", "insurance_and_liability"],
  ["pets", "guests_and_occupants", "subletting_and_assignment", "smoking"],
  ["noise_and_conduct", "shared_spaces", "parking_and_storage"],
  ["alterations_and_decor", "entry_and_access", "move_out_and_notice"],
  ["repairs_and_maintenance"],
  ["other"],
];
/** Most rules one pass may list for "other", so the catch-all can't crowd out the answer. */
export const MAX_OTHER_RULES = 40;

export function extractPrompt(topics: readonly LeaseTopic[]): string {
  const others = LEASE_TOPICS.filter((t) => t !== "other" && !topics.includes(t));
  const scope = topics.includes("other")
    ? `Only list rules that fit none of these topics, which are covered separately: ${others.join(", ")}. Use topic "other" for them. List at most ${MAX_OTHER_RULES}, the ones a tenant is most likely to ask about, and skip legal boilerplate such as definitions, severability, governing law, entire agreement, waiver and notice addresses.`
    : `Only list rules about these topics: ${topics.join(", ")}. Skip everything else; other topics are covered separately. A rule about several of these topics goes under the one it is mainly about.`;
  return `You read a residential lease and list every rule in it that a tenant might ask about.

${scope}

Write one rule per line, in exactly this form, and nothing else:
RULE | <topic> | <clause> | <effect> | <statement>

- topic: one of ${topics.join(", ")}.
- clause: the lease's own reference for it, such as "Clause 7", "Section 12(b)" or "Addendum A, item 3". Write "none" if it has none.
- effect: one of ${RULE_EFFECTS.join(", ")}. "needs_consent" means the tenant must ask the landlord first. "info" is for amounts, dates and facts such as the rent or the deposit.
- statement: one plain sentence saying what the lease says, with the amounts, limits and dates it gives. Cite the lease passage it comes from. Do not interpret, give advice, or say whether a term is lawful.

Cover the whole lease, including addenda and house rules. One rule per distinct thing a tenant could ask about: split a clause that covers unrelated things, but keep the sentences about one thing (for example a fee, its amount and when it is charged) in a single rule. Do not repeat a rule. Do not list signatures, names, or contact details.`;
}

/** Drops form clutter such as "Initials: ____" lines from a cited passage. */
export function cleanExcerpt(text: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.replace(/\bInitials?\s*:?\s*[_.\s]*$/i, "").trimEnd())
    .filter((l) => l.trim() && !/^[\s_.:-]+$/.test(l));
  const out = lines.join("\n").replace(/^\s*Initials?\s*:?\s*[_.]*\s*/i, "").trim();
  return (out || text.trim()).slice(0, 2000);
}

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
        .map((e) => ({ locator: e.locator, excerpt: cleanExcerpt(e.excerpt) })),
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
): Promise<{ result: LeaseRulesV1; skipped: string[]; truncated: boolean; truncatedGroups: LeaseTopic[][] }> {
  const all: Omit<LeaseRule, "id">[] = [];
  const skipped: string[] = [];
  const truncatedGroups: LeaseTopic[][] = [];
  const seen = new Set<string>();
  for (const topics of TOPIC_GROUPS) {
    const res = await llm.complete({
      model,
      system: extractPrompt(topics),
      messages: [{ role: "user", content: "List the rules in the attached lease." }],
      documents: [lease],
      maxTokens: 32000,
      effort: "medium",
    });
    if (res.refused) throw new Error("The model declined to read this lease");
    if (res.truncated) truncatedGroups.push([...topics]);
    const parsed = parseRuleLines(res.segments ?? []);
    skipped.push(...parsed.skipped);
    // The cap on "other" is in the prompt too, but the model doesn't always keep to it.
    let others = 0;
    for (const r of parsed.rules) {
      if (r.topic === "other" && ++others > MAX_OTHER_RULES) continue;
      // The same passage can come back from two passes; keep it once per topic.
      const key = `${r.topic}|${r.evidence[0]?.locator}|${r.evidence[0]?.excerpt}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(r);
    }
  }
  const result = leaseRulesV1.parse({
    schemaVersion: 1,
    propertyId: opts.propertyId,
    leaseVersion: { id: randomUUID(), title: lease.title, sourceSha256: opts.sourceSha256, verificationStatus: "proposed" },
    extractedBy: { agentId: EXTRACTOR_ID, agentVersion: EXTRACTOR_VERSION, model },
    extractedAt: (opts.now ?? new Date()).toISOString(),
    rules: all.map((r, i) => ({ id: `R${i + 1}`, ...r })),
  });
  return { result, skipped, truncated: truncatedGroups.length > 0, truncatedGroups };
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
 * Words that tie a rule filed under another topic back to this one, such as a
 * repairs rule that says pets must not damage floors. Kept narrow on purpose:
 * no list for rent, which nearly every clause mentions.
 */
const TOPIC_WORDS: Partial<Record<LeaseTopic, RegExp>> = {
  pets: /\b(pets?|animals?|dogs?|cats?|birds?|aquariums?|fish ?tanks?)\b/i,
  guests_and_occupants: /\b(guests?|visitors?|occupants?|overnight)\b/i,
  subletting_and_assignment: /\b(sublet\w*|subleas\w*|assign\w*|airbnb|short[- ]term rental)\b/i,
  smoking: /\b(smok\w*|vap\w*|cigar\w*|marijuana|cannabis)\b/i,
  parking_and_storage: /\b(park\w*|garage|storage|vehicles?|cars?|bicycles?|bikes?)\b/i,
  alterations_and_decor: /\b(paint\w*|nails?|alterations?|decorat\w*|wallpaper)\b/i,
  noise_and_conduct: /\b(noise|quiet hours|part(y|ies)|nuisance)\b/i,
  deposit: /\bsecurity deposit|\bdeposit\b/i,
  move_out_and_notice: /\b(move[- ]out|vacat\w*|notice to quit|terminat\w*)\b/i,
  entry_and_access: /\b(entry|enter|access|keys?|locks?)\b/i,
};
const MAX_RELATED = 10;

/**
 * The rules the lease agent sees for a topic: that topic's rules, any filed
 * under "other", and up to MAX_RELATED rules from other topics that mention
 * it. Rejected rules are never used. This is the stand-in for
 * get_lease_clause(topic) from docs/intelligence.md.
 */
export function rulesForTopic(rules: LeaseRulesV1, topic: LeaseTopic): LeaseRule[] {
  const usable = rules.rules.filter((r) => r.verificationStatus !== "rejected");
  const own = usable.filter((r) => r.topic === topic || r.topic === "other");
  const words = TOPIC_WORDS[topic];
  if (!words) return own;
  const related = usable.filter((r) => r.topic !== topic && r.topic !== "other" && words.test(r.statement)).slice(0, MAX_RELATED);
  return [...own, ...related];
}
