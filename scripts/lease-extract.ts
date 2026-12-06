/**
 * Re-reads the property's live lease and saves its rules, sorted by topic, in
 * Supabase for the lease agent (leaseRulesV1).
 *
 *   npm run lease:extract
 *
 * The lease must already be a verified document (uploaded in the web app's
 * Documents tab and verified by npm run lease:worker, which also extracts
 * rules, terms and sections). This script only runs the rule passes again,
 * for example with a different LEASE_EXTRACT_MODEL. It never uploads files:
 * LEASE_FILE is no longer supported. Synthetic leases only.
 */
import { TOPIC_GROUPS, extractLeaseRules } from "../src/intelligence/lease-rules.js";
import { currentLeaseVersion, loadLeaseFromStorage, saveLeaseRules } from "../src/intelligence/lease-storage.js";
import { AnthropicLlm } from "../src/intelligence/llm.js";
import { governedLlm } from "../src/intelligence/governed-llm.js";
import { startAgentRuntime } from "./lib/agent-runtime.js";

async function main() {
  const { db, propertyId, property } = await startAgentRuntime();
  const model = process.env.LEASE_EXTRACT_MODEL ?? "claude-sonnet-5-5";
  if (process.env.LEASE_FILE) {
    throw new Error("LEASE_FILE is no longer supported: upload a synthetic lease in the web app (Documents tab), then run npm run lease:worker.");
  }
  const lease = await currentLeaseVersion(db, propertyId);
  if (!lease) throw new Error("No lease for this property yet. Upload a synthetic lease in the web app (Documents tab), then run npm run lease:worker.");
  const doc = await loadLeaseFromStorage(db, lease);

  console.info(`Reading "${lease.title}" (lease version ${lease.version_no}) with ${model} for ${property.context.property.label}, in ${TOPIC_GROUPS.length} passes...`);
  const { result, skipped, truncatedGroups } = await extractLeaseRules(governedLlm(new AnthropicLlm(), db, "lease-rules"), model, doc, {
    propertyId,
    sourceSha256: lease.source_sha256,
  });
  const ruleSetId = await saveLeaseRules(db, lease.id, result);

  const counts = new Map<string, number>();
  for (const r of result.rules) counts.set(r.topic, (counts.get(r.topic) ?? 0) + 1);
  console.info(`Saved ${result.rules.length} rules in Supabase (rule set ${ruleSetId.slice(0, 8)}):`);
  for (const [topic, n] of [...counts].sort()) console.info(`  ${topic.padEnd(26)} ${n}`);
  for (const g of truncatedGroups) {
    console.warn(`WARNING: the pass for ${g.join(", ")} ran out of room, so some of those rules are missing. Do not rely on this set yet.`);
  }
  if (skipped.length) console.info(`Skipped ${skipped.length} line(s) with no citation or a bad format.`);
  console.info("Every rule is 'proposed' until the owner checks it: npm run lease:rules. The test line picks up the newest set when it starts.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
