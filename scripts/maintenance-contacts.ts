/**
 * The owner's maintenance contacts (tradies and vendors), in Supabase.
 *
 *   npm run contacts:maintenance -- import [file]           add or update contacts from a JSON file
 *                                                            (default local-data/maintenance-contacts.json)
 *   npm run contacts:maintenance -- list                    everyone on file
 *   npm run contacts:maintenance -- find <category> <urgency>  who the agent would contact, in order
 *   npm run contacts:maintenance -- coverage                every category x urgency; gaps marked
 *
 * The property is the agents' property (SMS_FROM_NUMBER or AGENT_PROPERTY_ID
 * in .env.sms). In the import file, "propertyIds": ["this"] means that
 * property. Importing again updates contacts by name; nothing is duplicated.
 * The file holds real phone numbers: keep it in local-data/ (not in git).
 * See docs/channels/maintenance-contacts.md for the file format.
 */
import { readFileSync } from "node:fs";

import {
  CONTACT_CATEGORIES,
  CONTACT_URGENCIES,
  type ContactCategory,
  type ContactUrgency,
  type MaintenanceContactInput,
} from "../src/integrations/contracts/maintenance-contacts.js";
import { coverage, SupabaseMaintenanceContacts } from "../src/intelligence/maintenance/contacts.js";
import { startAgentRuntime } from "./lib/agent-runtime.js";

const runtime = await startAgentRuntime();
const workspaceId = runtime.property.context.workspaceId;
const contacts = new SupabaseMaintenanceContacts(runtime.db);

function usage(): never {
  console.error("Usage: npm run contacts:maintenance -- import [file] | list | find <category> <urgency> | coverage");
  console.error(`  categories: ${CONTACT_CATEGORIES.join(", ")}`);
  console.error(`  urgencies:  ${CONTACT_URGENCIES.join(", ")}`);
  process.exit(2);
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  switch (cmd) {
    case "import": {
      const file = a ?? "local-data/maintenance-contacts.json";
      const items = JSON.parse(readFileSync(file, "utf8")) as MaintenanceContactInput[];
      if (!Array.isArray(items)) throw new Error(`${file} must be a JSON array of contacts`);
      for (const item of items) {
        const propertyIds = (item.propertyIds ?? []).map((id) => (id === "this" ? runtime.propertyId : id));
        const saved = await contacts.save(workspaceId, { ...item, propertyIds });
        const cats = saved.services.map((s) => s.category).join(", ") || "nothing yet";
        console.info(`${saved.name} (v${saved.version}): handles ${cats}; prefers ${saved.methods[0]?.method ?? "-"}`);
      }
      console.info(`Imported ${items.length} contact(s).`);
      return;
    }
    case "list": {
      for (const c of await contacts.list(workspaceId)) {
        const where = c.allProperties ? "all properties" : `${c.propertyIds.length} propert${c.propertyIds.length === 1 ? "y" : "ies"}`;
        console.info(`${c.name}  [${c.status}, ${where}]`);
        for (const m of c.methods) console.info(`  ${m.rank}. ${m.method.padEnd(10)} ${m.address}  ${m.availability}${m.label ? `  (${m.label})` : ""}`);
        for (const s of c.services) console.info(`  - ${s.category} (priority ${s.priority}): ${s.urgencies.join(", ")}`);
      }
      return;
    }
    case "find": {
      if (!CONTACT_CATEGORIES.includes(a as ContactCategory) || !CONTACT_URGENCIES.includes(b as ContactUrgency)) usage();
      const who = await contacts.forRequest({ propertyId: runtime.propertyId, category: a as ContactCategory, urgency: b as ContactUrgency });
      if (who.length === 0) console.info("Nobody on file: the request would go to the owner.");
      who.forEach((w, i) => {
        const now = w.contactNow ? `${w.contactNow.method} ${w.contactNow.address}` : "no method fits right now";
        console.info(`${i + 1}. ${w.name} (priority ${w.priority}): contact now by ${now}`);
      });
      return;
    }
    case "coverage": {
      const cells = await coverage(contacts, runtime.propertyId);
      for (const category of CONTACT_CATEGORIES) {
        const row = CONTACT_URGENCIES.map((u) => {
          const names = cells.find((c) => c.category === category && c.urgency === u)!.names;
          return `${u}: ${names.length ? names.join(" > ") : "GAP"}`;
        });
        console.info(`${category.padEnd(16)} ${row.join(" | ")}`);
      }
      return;
    }
    default:
      usage();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
