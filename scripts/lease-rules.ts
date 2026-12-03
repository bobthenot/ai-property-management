/**
 * Review the property's lease rules (the newest set npm run lease:extract
 * saved in Supabase), by topic, with the page each came from, and record the
 * owner's verdict on them.
 *
 *   npm run lease:rules                     list every rule by topic
 *   npm run lease:rules -- pets             list one topic
 *   npm run lease:rules -- verify R1 R4     mark rules as checked against the lease
 *   npm run lease:rules -- reject R7        the lease agent will never use R7
 *   npm run lease:rules -- reset R7         back to proposed
 *
 * Verdicts are saved in Supabase (lease_rules), with who reviewed and when.
 */
import { LEASE_TOPICS, type LeaseRule, type LeaseTopic } from "../src/integrations/contracts/lease-rules.js";
import { call } from "../src/integrations/supabase/agent-db.js";
import { loadLeaseRulesFromDb } from "../src/intelligence/supabase-stores.js";
import { startAgentRuntime } from "./lib/agent-runtime.js";

const VERDICTS: Record<string, LeaseRule["verificationStatus"]> = { verify: "verified", reject: "rejected", reset: "proposed" };

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const { db, propertyId } = await startAgentRuntime();
  const rules = await loadLeaseRulesFromDb(db, propertyId);
  if (!rules) throw new Error("No lease rules for this property yet. Run npm run lease:extract first.");

  if (cmd && VERDICTS[cmd]) {
    if (!args.length) throw new Error(`Name the rule ids, for example: npm run lease:rules -- ${cmd} R1 R2`);
    const known = new Set(rules.rules.map((r) => r.id));
    const unknown = args.filter((id) => !known.has(id));
    if (unknown.length) throw new Error(`No such rule: ${unknown.join(", ")}. Nothing was changed.`);
    await call(db, "agent_review_lease_rules", {
      p_rule_set_id: rules.ruleSetId,
      p_rule_keys: args,
      p_status: VERDICTS[cmd],
      p_reviewer_label: process.env.USER ?? "owner",
    });
    console.info(`Marked ${args.join(", ")} as ${VERDICTS[cmd]}.`);
    return;
  }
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

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
