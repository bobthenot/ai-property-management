/**
 * Legal and accommodation cases from the SMS test line, for the owner.
 *
 *   npm run legal:cases                      open cases
 *   npm run legal:cases -- show <id>         one case, every event
 *   npm run legal:cases -- ack <id> [note]   you've contacted the tenant (stops reminders)
 *   npm run legal:cases -- close <id> [note] done; the tenant's next text starts fresh
 *
 * <id> can be the 6-character code from the alert text. The record is
 * append-only in Supabase (legal_case_events): acknowledging or closing adds
 * an event, nothing is changed.
 */
import type { LegalCase } from "../src/intelligence/legal/case-store.js";
import { CATEGORY_LABELS } from "../src/intelligence/legal/categories.js";
import { shortId } from "../src/intelligence/legal/legal-agent.js";
import { SupabaseLegalCaseStore } from "../src/intelligence/legal/supabase-case-store.js";
import { startAgentRuntime } from "./lib/agent-runtime.js";

const runtime = await startAgentRuntime();
const store = new SupabaseLegalCaseStore(runtime.db, runtime.propertyId);

async function find(id: string): Promise<LegalCase> {
  const ids = (await store.all()).flatMap((e) => (e.type === "opened" ? [e.caseId] : []));
  const match = ids.filter((c) => c === id || shortId(c) === id.toUpperCase());
  if (match.length !== 1) throw new Error(match.length ? `"${id}" matches more than one case; use the full id` : `no case "${id}"`);
  const c = await store.get(match[0]!);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
}

function line(c: LegalCase): string {
  const cats = c.categories.map((x) => CATEGORY_LABELS[x]).join(", ");
  return `${shortId(c.id)}  ${c.status.padEnd(12)} opened ${c.openedAt}  ${c.tenantContact}  ${cats}${c.ownerAlertedAt ? "" : "  (owner NOT alerted yet)"}`;
}

async function main() {
  const [cmd, id, ...rest] = process.argv.slice(2);
  const note = rest.join(" ").trim();
  const by = process.env.USER ?? "owner";
  if (!cmd) {
    const open = await store.listOpen();
    console.info(open.length ? open.map(line).join("\n") : "No open cases.");
    return;
  }
  if (!id) throw new Error("give a case id");
  const c = await find(id);
  const at = new Date().toISOString();
  if (cmd === "show") {
    console.info(line(c));
    for (const e of c.events) {
      const { type, at: when, caseId: _caseId, ...rest_ } = e;
      console.info(`  ${when}  ${type}  ${JSON.stringify(rest_)}`);
    }
  } else if (cmd === "ack") {
    await store.append({ type: "owner_acknowledged", at, caseId: c.id, by, ...(note ? { note } : {}) });
    console.info(`Acknowledged ${shortId(c.id)}. Reminders stop; the tenant's texts still come to this case until you close it.`);
  } else if (cmd === "close") {
    await store.append({ type: "closed", at, caseId: c.id, by, ...(note ? { note } : {}) });
    console.info(`Closed ${shortId(c.id)}. The record is kept.`);
  } else {
    throw new Error(`unknown command "${cmd}"`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
