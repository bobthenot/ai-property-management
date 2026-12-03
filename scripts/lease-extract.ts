/**
 * Reads the property's lease once and saves its rules, sorted by topic, in
 * Supabase for the lease agent (leaseRulesV1). Run it again whenever the
 * lease changes.
 *
 *   npm run lease:extract
 *
 * With LEASE_FILE set, the file is first uploaded to the private
 * lease-documents bucket and recorded as the property's lease version (a
 * changed file becomes a new version). Without it, the lease already stored
 * for the property is used. After the first upload the local copy is no
 * longer needed. Also reads LEASE_TITLE, LEASE_TENANCY_LABEL and
 * LEASE_EXTRACT_MODEL from .env.sms. Never commit a real lease.
 */
import { TOPIC_GROUPS, extractLeaseRules } from "../src/intelligence/lease-rules.js";
import { currentLeaseVersion, loadLeaseFromStorage, saveLeaseRules, storeLeaseFile } from "../src/intelligence/lease-storage.js";
import { AnthropicLlm } from "../src/intelligence/llm.js";
import { startAgentRuntime } from "./lib/agent-runtime.js";

async function main() {
  const { db, propertyId, property } = await startAgentRuntime();
  const model = process.env.LEASE_EXTRACT_MODEL ?? "claude-sonnet-5-5";
  const leaseFile = process.env.LEASE_FILE;
  const lease = leaseFile
    ? await storeLeaseFile(db, {
        workspaceId: property.context.workspaceId,
        propertyId,
        path: leaseFile,
        ...(process.env.LEASE_TITLE ? { title: process.env.LEASE_TITLE } : {}),
        ...(process.env.LEASE_TENANCY_LABEL ? { tenancyLabel: process.env.LEASE_TENANCY_LABEL } : {}),
      })
    : await currentLeaseVersion(db, propertyId);
  if (!lease) throw new Error("No lease stored for this property yet. Set LEASE_FILE in .env.sms for the first run.");
  const doc = await loadLeaseFromStorage(db, lease);

  console.info(`Reading "${lease.title}" (lease version ${lease.version_no}) with ${model} for ${property.context.property.label}, in ${TOPIC_GROUPS.length} passes...`);
  const { result, skipped, truncatedGroups } = await extractLeaseRules(new AnthropicLlm(), model, doc, {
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
