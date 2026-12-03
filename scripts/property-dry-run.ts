/**
 * Offline check of a portable property file: `npm run property:dry-run -- <file.json>`.
 * Validates the file and prints the plan an import would run into an EMPTY
 * workspace. It connects to nothing and writes nothing.
 */
import { readFileSync } from "node:fs";

import { planPropertyImport } from "../src/modules/records/portability/import-plan";

const path = process.argv[2];
if (!path) {
  console.error("Usage: npm run property:dry-run -- <file.json>");
  process.exit(2);
}
let n = 0;
const plan = planPropertyImport(JSON.parse(readFileSync(path, "utf8")), { workspaceClassification: "synthetic", existingProperties: [], existingParties: [] }, () => `new-${++n}`);
for (const i of plan.issues) console.info(`${i.severity.toUpperCase()} ${i.code}${i.ref ? ` [${i.ref}]` : ""}: ${i.message}`);
if ("commands" in plan) {
  console.info(`\n${plan.commands.length} commands: ${JSON.stringify(plan.counts)}`);
  for (const c of plan.commands) console.info(`  ${c.op} ${c.ref}`);
}
console.info(plan.ok ? "\nDry run passed. Nothing was written." : "\nDry run found errors. Nothing was written.");
process.exit(plan.ok ? 0 : 1);
