/**
 * Moves what the agents kept in local files into Supabase, once:
 *
 *   npm run agents:import-local
 *
 *   - LEASE_FILE (default local-data/2434-fulton-lease.pdf if present): the
 *     lease, uploaded to the private bucket and recorded as a lease version;
 *   - LEASE_RULES_FILE (default local-data/lease-rules.json): extracted rules
 *     and the owner's verify/reject verdicts, saved against that lease
 *     version (the file's lease hash must match the lease);
 *   - LEGAL_CASES_FILE (default local-data/legal-cases.jsonl): every legal
 *     case event, in order. Cases already in Supabase are skipped.
 *
 * Nothing is deleted. Once the import looks right (npm run lease:rules,
 * npm run legal:cases), you can remove the files from local-data/ yourself.
 */
import { existsSync, readFileSync } from "node:fs";

import { leaseRulesV1 } from "../src/integrations/contracts/lease-rules.js";
import type { LegalCaseEvent } from "../src/intelligence/legal/case-store.js";
import { SupabaseLegalCaseStore } from "../src/intelligence/legal/supabase-case-store.js";
import { currentLeaseVersion, saveLeaseRules, storeLeaseFile } from "../src/intelligence/lease-storage.js";
import { loadLeaseRulesFromDb } from "../src/intelligence/supabase-stores.js";
import { startAgentRuntime } from "./lib/agent-runtime.js";

async function main() {
  const { db, propertyId, property } = await startAgentRuntime();
  const leaseFile = process.env.LEASE_FILE ?? "local-data/2434-fulton-lease.pdf";
  const rulesFile = process.env.LEASE_RULES_FILE ?? "local-data/lease-rules.json";
  const casesFile = process.env.LEGAL_CASES_FILE ?? "local-data/legal-cases.jsonl";

  const lease = existsSync(leaseFile)
    ? await storeLeaseFile(db, {
        workspaceId: property.context.workspaceId,
        propertyId,
        path: leaseFile,
        ...(process.env.LEASE_TITLE ? { title: process.env.LEASE_TITLE } : {}),
        ...(process.env.LEASE_TENANCY_LABEL ? { tenancyLabel: process.env.LEASE_TENANCY_LABEL } : {}),
      })
    : await currentLeaseVersion(db, propertyId);
  console.info(lease ? `Lease: "${lease.title}", version ${lease.version_no}` : `No lease file at ${leaseFile} and none stored yet.`);

  if (existsSync(rulesFile)) {
    const rules = leaseRulesV1.parse(JSON.parse(readFileSync(rulesFile, "utf8")));
    if (!lease) throw new Error(`${rulesFile} needs its lease: set LEASE_FILE to it.`);
    if (rules.leaseVersion.sourceSha256 !== lease.source_sha256) {
      throw new Error(`${rulesFile} was extracted from a different lease file than the one stored. Run npm run lease:extract instead.`);
    }
    const existing = await loadLeaseRulesFromDb(db, propertyId);
    if (existing && existing.extractedAt === new Date(rules.extractedAt).toISOString()) {
      console.info("Lease rules: already imported.");
    } else {
      // Rules come with their verdicts; anything already checked is marked as carried over.
      await saveLeaseRules(db, lease.id, { ...rules, propertyId });
      const counts = { proposed: 0, verified: 0, rejected: 0 };
      for (const r of rules.rules) counts[r.verificationStatus]++;
      console.info(`Lease rules: imported ${rules.rules.length} (${counts.verified} verified, ${counts.rejected} rejected, ${counts.proposed} proposed).`);
    }
  }

  if (existsSync(casesFile)) {
    const store = new SupabaseLegalCaseStore(db, propertyId);
    const known = new Set((await store.all()).filter((e) => e.type === "opened").map((e) => e.caseId));
    const events = readFileSync(casesFile, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as LegalCaseEvent);
    let added = 0;
    const skip = new Set<string>();
    for (const e of events) {
      if (e.type === "opened" && known.has(e.caseId)) skip.add(e.caseId);
      if (skip.has(e.caseId)) continue;
      await store.append(e.type === "opened" ? { ...e, propertyId } : e);
      added++;
    }
    console.info(`Legal cases: imported ${added} event(s); ${skip.size} case(s) were already in Supabase.`);
  }
  console.info("Done. Nothing was deleted from local-data/.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
