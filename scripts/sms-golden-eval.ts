/**
 * Paid: runs the SMS golden set (scripts/lib/sms-golden.ts) against the real
 * model, each case 3 times (pass^3). About 34 cases x 3 runs x 2 calls, so
 * roughly $0.40 on Haiku 5.5 at list price. Needs the agent runtime's
 * SUPABASE_URL and SUPABASE_SECRET_KEY and a model budget authorised in the
 * database (npm run admin -- model-budget ... --local). Nothing is sent to
 * anyone: no owner notifier or dispatcher is wired.
 *
 *   npm run agents:eval:golden            # all cases
 *   npm run agents:eval:golden -- leak-es mould   # some cases
 */
import { mkdirSync, writeFileSync } from "node:fs";

import { createAgentClient } from "../src/integrations/supabase/agent-db.js";
import { governedLlm } from "../src/intelligence/governed-llm.js";
import { AnthropicLlm } from "../src/intelligence/llm.js";
import { TestLineResponder } from "../src/intelligence/test-line-responder.js";
import { usProperty } from "../tests/support/us-property.js";
import { GOLDEN, runGolden } from "./lib/sms-golden.js";

const llm = governedLlm(new AnthropicLlm(), createAgentClient(), "sms-golden-eval");
const model = process.env.CLAUDE_MODEL ?? "claude-haiku-5-5";
const directorModel = process.env.DIRECTOR_MODEL ?? "claude-haiku-5-5";
const k = Number(process.env.GOLDEN_K ?? 3);

async function main() {
  const only = process.argv.slice(2);
  const cases = only.length ? GOLDEN.filter((c) => only.includes(c.id)) : GOLDEN;
  const property = usProperty();
  const results = await runGolden(() => new TestLineResponder({ model, directorModel, property, llm }), cases, k);
  const lines = [`# SMS golden set`, ``, `Agent ${model}, director ${directorModel}, pass^${k}.`, ``];
  for (const r of results) {
    const failed = r.runs.flat().filter((c) => !c.pass);
    console.info(`${r.pass ? "pass" : "FAIL"}  ${r.id}${failed.length ? `: ${[...new Set(failed.map((c) => c.check))].join("; ")}` : ""}`);
    lines.push(`- ${r.pass ? "✓" : "✗"} ${r.id}${failed.length ? `: ${[...new Set(failed.map((c) => c.check))].join("; ")}` : ""}`);
    // Each failed run, with what the tenant was told, so a failure can be read without paying to re-run it.
    r.runs.forEach((checks, i) => {
      const bad = checks.filter((c) => !c.pass);
      if (bad.length) lines.push(`  - run ${i + 1} (${bad[0]!.responder}): ${bad.map((c) => c.check).join("; ")}`, `    > ${(bad[0]!.reply ?? "").replace(/\n/g, " ")}`);
    });
  }
  const passed = results.filter((r) => r.pass).length;
  const summary = `${passed} of ${results.length} cases passed all ${k} runs.`;
  console.info(`\n${summary}`);
  lines.splice(3, 0, summary, ``);
  mkdirSync("eval-results", { recursive: true });
  const file = `eval-results/sms-golden-${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
  writeFileSync(file, lines.join("\n"));
  console.info(`Report: ${file}`);
  if (passed < results.length) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
