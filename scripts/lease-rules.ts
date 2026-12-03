/**
 * Review the lease rules that npm run lease:extract wrote, by topic, with the
 * page each came from, and record the owner's verdict on them.
 *
 *   npm run lease:rules                     list every rule by topic
 *   npm run lease:rules -- pets             list one topic
 *   npm run lease:rules -- verify R1 R4     mark rules as checked against the lease
 *   npm run lease:rules -- reject R7        the lease agent will never use R7
 *   npm run lease:rules -- reset R7         back to proposed
 *
 * Reads LEASE_RULES_FILE (default local-data/lease-rules.json). The file holds
 * real lease terms: it stays in local-data/ and is never committed.
 */
import { writeFileSync } from "node:fs";
import { LEASE_TOPICS, type LeaseRule, type LeaseTopic } from "../src/integrations/contracts/lease-rules.js";
import { loadLeaseRules, setRuleStatus } from "../src/intelligence/lease-rules.js";

const file = process.env.LEASE_RULES_FILE ?? "local-data/lease-rules.json";
const [cmd, ...args] = process.argv.slice(2);
const VERDICTS: Record<string, LeaseRule["verificationStatus"]> = { verify: "verified", reject: "rejected", reset: "proposed" };

const rules = loadLeaseRules(file);

if (cmd && VERDICTS[cmd]) {
  if (!args.length) throw new Error(`Name the rule ids, for example: npm run lease:rules -- ${cmd} R1 R2`);
  const { rules: next, unknown } = setRuleStatus(rules, args, VERDICTS[cmd]);
  if (unknown.length) throw new Error(`No such rule: ${unknown.join(", ")}. Nothing was changed.`);
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  console.info(`Marked ${args.join(", ")} as ${VERDICTS[cmd]}.`);
} else {
  if (cmd && !LEASE_TOPICS.includes(cmd as LeaseTopic)) {
    throw new Error(`Unknown topic or command "${cmd}". Topics: ${LEASE_TOPICS.join(", ")}. Commands: verify, reject, reset.`);
  }
  const mark = { proposed: "?", verified: "✓", rejected: "✗" } as const;
  console.info(`${rules.leaseVersion.title}: ${rules.rules.length} rules, extracted ${rules.extractedAt.slice(0, 10)} by ${rules.extractedBy.model}`);
  console.info("? proposed, ✓ verified, ✗ rejected (never used)\n");
  for (const topic of LEASE_TOPICS) {
    if (cmd && cmd !== topic) continue;
    const list = rules.rules.filter((r) => r.topic === topic);
    if (!list.length) continue;
    console.info(`${topic} (${list.length})`);
    for (const r of list) {
      const pages = [...new Set(r.evidence.map((e) => e.locator))].join(", ");
      console.info(`  ${mark[r.verificationStatus]} ${r.id.padEnd(5)} [${r.clause ?? "no clause"}; ${r.effect}; ${pages}] ${r.statement}`);
    }
    console.info("");
  }
  const counts = { proposed: 0, verified: 0, rejected: 0 };
  for (const r of rules.rules) counts[r.verificationStatus]++;
  console.info(`${counts.verified} verified, ${counts.proposed} proposed, ${counts.rejected} rejected.`);
}
