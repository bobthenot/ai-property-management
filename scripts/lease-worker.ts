/**
 * Lease intake worker: reads leases owners upload in the web app.
 *
 *   npm run lease:worker            # process everything queued, then stop
 *   npm run lease:worker -- --watch # keep checking every 10 seconds
 *
 * Reads SUPABASE_URL, SUPABASE_SECRET_KEY, ANTHROPIC_API_KEY and
 * LEASE_EXTRACT_MODEL from .env.sms. Those keys stay on this machine: the web
 * app never holds them, which is why extraction runs here.
 */
import { createAgentClient } from "../src/integrations/supabase/agent-db.js";
import { processNextLeaseExtraction } from "../src/intelligence/lease-intake-worker.js";
import { AnthropicLlm } from "../src/intelligence/llm.js";

const watch = process.argv.includes("--watch");
const model = process.env.LEASE_EXTRACT_MODEL ?? "claude-sonnet-5-5";

async function main() {
  const db = createAgentClient();
  const llm = new AnthropicLlm();
  console.info(`Lease worker using ${model}${watch ? ", watching for uploads" : ""}.`);
  for (;;) {
    const out = await processNextLeaseExtraction({ db, llm, model, worker: `lease-worker@${process.pid}` });
    if (out.status === "succeeded") {
      console.info(`Run ${out.runId}: ${out.found} of ${out.terms} key terms found, ${out.rules} rules, ${out.sections} sections. Waiting for the owner's review.`);
      for (const w of out.warnings) console.warn(`  WARNING: ${w}`);
      continue;
    }
    if (out.status === "failed") {
      console.error(`Run ${out.runId} failed (${out.errorCode}): ${out.message}`);
      continue;
    }
    if (!watch) break;
    await new Promise((r) => setTimeout(r, 10_000));
  }
  console.info("No more queued leases.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
