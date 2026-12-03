/**
 * Try the SMS agents in a terminal. Nothing is sent: no Telnyx, no texts.
 * Each message shows the hazard screen, the director's decision, the agent
 * that answered, its reply, and any maintenance proposal.
 *
 *   npm run agents:try                       interactive
 *   npm run agents:try -- "the fridge is broken"   one message
 *
 * Reads CLAUDE_MODEL, DIRECTOR_MODEL, PROPERTY_CONTEXT_FILE and
 * LEASE_RULES_FILE from .env.sms (made by npm run lease:extract). Needs Claude credentials (ANTHROPIC_API_KEY
 * or an `ant auth login` sign-in); Telnyx keys are not used.
 */
import { createInterface } from "node:readline/promises";
import type { OwnerNotifier } from "../src/intelligence/owner-notifier.js";
import { loadLeaseRules } from "../src/intelligence/lease-rules.js";
import { loadPropertyContext } from "../src/intelligence/property-context.js";
import { TestLineResponder, type ResponderResult } from "../src/intelligence/test-line-responder.js";

const property = loadPropertyContext(
  process.env.PROPERTY_CONTEXT_FILE ?? "tests/fixtures/integrations/property-context.co-living.v1.json",
);
const leaseRulesFile = process.env.LEASE_RULES_FILE;
// Owner alerts are printed, never sent.
const ownerNotifier: OwnerNotifier = {
  notify: async (a) => {
    console.info(`  owner alert   : (${a.kind}, not sent) ${a.text}`);
    return { sent: true };
  },
};
const responder = new TestLineResponder({
  model: process.env.CLAUDE_MODEL ?? "claude-opus-5-5",
  directorModel: process.env.DIRECTOR_MODEL ?? "claude-haiku-5-5",
  property,
  ...(leaseRulesFile ? { leaseRules: loadLeaseRules(leaseRulesFile) } : {}),
  ownerNotifier,
});
const FROM = "+10000000000"; // one fake tenant; the conversation carries over between messages

function show(r: ResponderResult) {
  const lines: string[] = [];
  lines.push(`  hazard screen : ${r.responder === "safety" && !r.direction ? r.safetySignals.join(", ") : "clear"}`);
  if (r.direction) {
    const d = r.direction;
    lines.push(`  director      : agent=${d.agent} hazard=${d.hazard}${d.agent === "lease" ? ` topic=${d.leaseTopic}` : ""} confidence=${d.confidence}`);
    lines.push(`                  "${d.summary}"`);
  }
  lines.push(`  answered by   : ${r.responder}`);
  lines.push(`  reply         : ${r.text}`);
  if (r.legalCaseId) lines.push(`  legal case    : ${r.legalCaseId.slice(0, 6).toUpperCase()} (kept in memory only here)`);
  if (r.ruleIds) lines.push(`  lease rules   : ${r.ruleIds.join(", ")}`);
  if (r.evidence) for (const e of r.evidence) lines.push(`  evidence      : ${e.document} ${e.locator}: "${e.excerpt.slice(0, 200)}"`);
  if (r.intake) lines.push(`  intake so far : ${JSON.stringify(r.intake)}`);
  if (r.proposal) lines.push(`  proposal      : ${JSON.stringify(r.proposal, null, 2).replace(/\n/g, "\n                  ")}`);
  console.info(lines.join("\n"));
}

async function main() {
  console.info(`Property: ${property.property.label} (${property.property.jurisdictionCode}). Lease rules: ${leaseRulesFile ?? "none"}. Nothing is sent.`);
  const oneShot = process.argv.slice(2).join(" ").trim();
  if (oneShot) {
    show(await responder.respond(FROM, oneShot));
    return;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  console.info('Type a tenant text. "/reset" starts a new conversation, Ctrl+C quits.');
  let from = FROM;
  let n = 0;
  for (;;) {
    const text = (await rl.question("\ntenant> ")).trim();
    if (!text) continue;
    if (text === "/reset") {
      from = `+1000000000${++n}`;
      console.info("  (new conversation)");
      continue;
    }
    show(await responder.respond(from, text));
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
