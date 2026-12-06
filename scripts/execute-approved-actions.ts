/**
 * Agent runtime: send the outbound actions an owner approved in Property OS,
 * for one property, with the FAKE provider (live channels are not released).
 *
 *   npm run actions:execute -- <property-id>
 *
 * Reads the LOCAL stack from the Supabase CLI (never a hosted project).
 * Refuses to run with any live-channel setting.
 */
import { executeApprovedActions, fakeSender } from "../src/intelligence/action-executor";
import { SupabaseOutboundApprovals } from "../src/intelligence/outbound-approvals";
import { assertLiveChannelsAllowed } from "../src/integrations/policy";
import { createAgentClient } from "../src/integrations/supabase/agent-db";
import { readLocalStack } from "./lib/local-stack";

assertLiveChannelsAllowed(process.env);
const propertyId = process.argv[2];
if (!propertyId || !/^[0-9a-f-]{36}$/.test(propertyId)) {
  console.error("Usage: npm run actions:execute -- <property-id>");
  process.exit(2);
}
const stack = readLocalStack();
const db = createAgentClient({ url: stack.apiUrl, secretKey: stack.secretKey });
const sink: { channel: string; to: string; text: string; executionKey: string }[] = [];
const report = await executeApprovedActions({ approvals: new SupabaseOutboundApprovals(db, propertyId), send: fakeSender(sink), provider: "fake" });
console.info(`confirmed ${report.confirmed.length}, failed ${report.failed.length}, unknown ${report.unknown.length}, skipped ${report.skipped.length}`);
for (const m of sink) console.info(`[fake ${m.channel}] -> ${m.to.replace(/.(?=.{4})/g, "•")}: ${m.text.slice(0, 120)}`);
