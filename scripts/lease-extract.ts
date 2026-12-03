/**
 * Reads a lease once and writes its rules, sorted by topic, for the lease
 * agent (leaseRulesV1). Run it again whenever the lease changes.
 *
 *   npm run lease:extract
 *
 * Reads LEASE_FILE, LEASE_TITLE, PROPERTY_CONTEXT_FILE, LEASE_EXTRACT_MODEL
 * and LEASE_RULES_FILE (where to write; default local-data/lease-rules.json)
 * from .env.sms. The rules hold real lease terms: keep them in local-data/,
 * which git ignores, and never commit them.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { loadLeaseDocument } from "../src/intelligence/lease-document.js";
import { TOPIC_GROUPS, extractLeaseRules, sha256File } from "../src/intelligence/lease-rules.js";
import { AnthropicLlm } from "../src/intelligence/llm.js";
import { loadPropertyContext } from "../src/intelligence/property-context.js";

async function main() {
  const leaseFile = process.env.LEASE_FILE;
  if (!leaseFile) throw new Error("Set LEASE_FILE in .env.sms to the lease (.pdf, .txt or .md)");
  const out = process.env.LEASE_RULES_FILE ?? "local-data/lease-rules.json";
  const model = process.env.LEASE_EXTRACT_MODEL ?? "claude-sonnet-5-5";
  const property = loadPropertyContext(
    process.env.PROPERTY_CONTEXT_FILE ?? "tests/fixtures/integrations/property-context.co-living.v1.json",
  );

  console.info(`Reading ${leaseFile} with ${model} for ${property.property.label}, in ${TOPIC_GROUPS.length} passes...`);
  const { result, skipped, truncatedGroups } = await extractLeaseRules(new AnthropicLlm(), model, loadLeaseDocument(leaseFile, process.env.LEASE_TITLE), {
    propertyId: property.property.id,
    sourceSha256: sha256File(leaseFile),
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });

  const counts = new Map<string, number>();
  for (const r of result.rules) counts.set(r.topic, (counts.get(r.topic) ?? 0) + 1);
  console.info(`Wrote ${result.rules.length} rules to ${out}:`);
  for (const [topic, n] of [...counts].sort()) console.info(`  ${topic.padEnd(26)} ${n}`);
  for (const g of truncatedGroups) {
    console.warn(`WARNING: the pass for ${g.join(", ")} ran out of room, so some of those rules are missing. Do not rely on this file yet.`);
  }
  if (skipped.length) console.info(`Skipped ${skipped.length} line(s) with no citation or a bad format.`);
  console.info("Every rule is 'proposed' until the owner checks it: npm run lease:rules. Set LEASE_RULES_FILE in .env.sms to use them.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
