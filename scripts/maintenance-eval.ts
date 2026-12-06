/**
 * Run the maintenance agent through realistic conversations with the real
 * model, against the Madrid co-living fixture. A second model plays the
 * tenant. Nothing is sent: no Telnyx, no texts.
 *
 *   npm run agents:eval:maintenance                 all scenarios
 *   npm run agents:eval:maintenance -- shared-fridge one scenario
 *
 * Paid: needs Claude credentials (ANTHROPIC_API_KEY), APP_ENV=local, the
 * agent runtime's SUPABASE_URL and SUPABASE_SECRET_KEY, and a model budget
 * authorised in the database (npm run admin -- model-budget ... --local).
 * Writes the transcripts and
 * results to eval-results/maintenance-<timestamp>.md and exits non-zero if a
 * check fails.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createAgentClient } from "../src/integrations/supabase/agent-db.js";
import { governedLlm } from "../src/intelligence/governed-llm.js";
import { AnthropicLlm } from "../src/intelligence/llm.js";
import { loadPropertyContext } from "../src/intelligence/property-context.js";
import { emergencyNumberFor } from "../src/intelligence/safety-screen.js";
import { TestLineResponder } from "../src/intelligence/test-line-responder.js";
import { SCENARIOS, grade, runScenario, type CheckResult } from "./lib/maintenance-eval.js";

const property = loadPropertyContext(process.env.PROPERTY_CONTEXT_FILE ?? "tests/fixtures/integrations/property-context.co-living.v1.json");
// Real-model evaluation is paid: it goes through the governed client and needs
// an authorised budget (scripts/admin.ts) and a price for each model.
const llm = governedLlm(new AnthropicLlm(), createAgentClient(), "maintenance-eval");
const model = process.env.CLAUDE_MODEL ?? "claude-opus-5-5";
const directorModel = process.env.DIRECTOR_MODEL ?? "claude-haiku-5-5";
const tenantModel = process.env.TENANT_MODEL ?? "claude-haiku-5-5";

async function main() {
  const only = process.argv.slice(2);
  const scenarios = only.length ? SCENARIOS.filter((s) => only.includes(s.id)) : SCENARIOS;
  const results: CheckResult[] = [];
  const report: string[] = [`# Maintenance agent eval`, ``, `Agent ${model}, director ${directorModel}, tenant ${tenantModel}. Property: ${property.property.label}.`, ``];

  // One responder per scenario so conversations can't leak into each other.
  const outcomes = await Promise.all(
    scenarios.map(async (sc) => {
      const responder = new TestLineResponder({ model, directorModel, property, llm });
      try {
        const s = await runScenario(sc, responder, { llm, model: tenantModel }, 8, emergencyNumberFor(property.property.jurisdictionCode) ?? undefined);
        return { sc, s, checks: grade(sc, s) };
      } catch (err) {
        return { sc, s: undefined, checks: [{ scenario: sc.id, check: `ran without error (${err instanceof Error ? err.message : err})`, pass: false }] };
      }
    }),
  );

  for (const { sc, s, checks } of outcomes) {
    results.push(...checks);
    const failed = checks.filter((c) => !c.pass);
    console.info(`${failed.length ? "FAIL" : "pass"}  ${sc.id}${failed.length ? `: ${failed.map((c) => c.check).join("; ")}` : ""}`);
    report.push(`## ${failed.length ? "FAIL" : "pass"}: ${sc.id}`, ``);
    for (const c of checks) report.push(`- ${c.pass ? "✓" : "✗"} ${c.check}`);
    report.push(``, "```text", ...(s?.transcript ?? []), "```", ``);
    if (s?.final) report.push("Final request:", "```json", JSON.stringify(s.final, null, 2), "```", ``);
  }

  const passed = results.filter((r) => r.pass).length;
  const summary = `${passed} of ${results.length} checks passed across ${scenarios.length} conversations.`;
  console.info(`\n${summary}`);
  report.splice(3, 0, summary, ``);
  mkdirSync("eval-results", { recursive: true });
  const file = `eval-results/maintenance-${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
  writeFileSync(file, report.join("\n"));
  console.info(`Transcripts: ${file}`);
  if (passed < results.length) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
