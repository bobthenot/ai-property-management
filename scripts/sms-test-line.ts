/**
 * SMS test line (milestone 1): a Telnyx number that the builder texts from
 * their own phone, and the agent replies. No real tenants.
 *
 * Run: npm run sms:test-line   (reads settings from the environment; see .env.example)
 * Expose the port with a tunnel (for example `cloudflared tunnel --url http://localhost:8787`)
 * and set the Telnyx messaging profile's webhook URL to <tunnel>/webhooks/telnyx/sms.
 */
import { createServer, type IncomingMessage } from "node:http";
import { SmsAdapter } from "../src/integrations/sms/adapter.js";
import { FakeSmsProvider } from "../src/integrations/sms/fake-provider.js";
import type { SmsProvider } from "../src/integrations/sms/provider.js";
import { SupabaseSmsStore } from "../src/integrations/sms/supabase-store.js";
import { TelnyxSmsProvider } from "../src/integrations/sms/telnyx/client.js";
import { parseTelnyxEvent, verifyTelnyxSignature } from "../src/integrations/sms/telnyx/webhook.js";
import { SupabaseLegalCaseStore } from "../src/intelligence/legal/supabase-case-store.js";
import { SmsOwnerNotifier } from "../src/intelligence/owner-notifier.js";
import { SupabaseSafetyIncidentStore } from "../src/intelligence/safety/supabase-incident-store.js";
import { SupabaseConversationStore, SupabaseMaintenanceRecords, loadLeaseRulesFromDb, loadLeaseSectionsFromDb } from "../src/intelligence/supabase-stores.js";
import { TestLineResponder } from "../src/intelligence/test-line-responder.js";
import { startAgentRuntime } from "./lib/agent-runtime.js";

function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`Missing environment variable ${name}`);
  return v;
}

const live = process.env.SMS_LIVE_SENDS === "true";
const allowed = (process.env.SMS_ALLOWED_NUMBERS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const provider: SmsProvider = live
  ? new TelnyxSmsProvider({
      apiKey: env("TELNYX_API_KEY"),
      ...(process.env.TELNYX_MESSAGING_PROFILE_ID
        ? { messagingProfileId: process.env.TELNYX_MESSAGING_PROFILE_ID }
        : {}),
    })
  : new FakeSmsProvider();

// Everything the line stores or reads lives in Supabase (npm run agents:setup
// registers the number, the property and the alert contacts).
const runtime = await startAgentRuntime({ needEndpoint: true });
const { db, propertyId } = runtime;
const endpointId = runtime.endpointId!;
const { context: property, safetyContacts, safetyPolicy } = runtime.property;
const store = new SupabaseSmsStore(db, endpointId);
const adapter = new SmsAdapter(provider, store, {
  senderName: env("SMS_SENDER_NAME", "Test landlord"),
  helpContact: env("SMS_HELP_CONTACT", "reply here and the landlord will see it"),
  liveSendsEnabled: live,
  allowedRecipients: allowed,
});
const leaseRules = await loadLeaseRulesFromDb(db, propertyId);
const leaseSections = await loadLeaseSectionsFromDb(db, propertyId);

// Owner alerts for legal and accommodation cases. Same gates as every text:
// live sends on, and the owner's (and backup's) number on SMS_ALLOWED_NUMBERS.
const fromNumber = process.env.SMS_FROM_NUMBER;
const ownerNotifier = new SmsOwnerNotifier({
  ...(safetyContacts.owner ? { ownerPhone: safetyContacts.owner } : {}),
  ...(safetyContacts.backup ? { backupPhone: safetyContacts.backup } : {}),
  allowedNumbers: allowed,
  liveSends: live,
  send: async (to, body) => {
    if (!fromNumber) return { sent: false, reason: "SMS_FROM_NUMBER is not set" };
    const r = await adapter.send({ to, from: fromNumber, body, purpose: "landlord" });
    return r.sent ? { sent: true } : { sent: false, reason: r.reason };
  },
});
const responder = new TestLineResponder({
  model: env("CLAUDE_MODEL", "claude-opus-5-5"),
  directorModel: env("DIRECTOR_MODEL", "claude-haiku-5-5"),
  property,
  ...(leaseRules ? { leaseRules } : {}),
  ...(leaseSections ? { leaseSections } : {}),
  // Safety alerts go through ownerNotifier (gated by SMS_LIVE_SENDS and the allowlist).
  safety: { contacts: safetyContacts, policy: safetyPolicy, store: new SupabaseSafetyIncidentStore(db, propertyId) },
  legalCases: new SupabaseLegalCaseStore(db, propertyId),
  conversations: new SupabaseConversationStore(db, endpointId),
  maintenanceRecords: new SupabaseMaintenanceRecords(db, propertyId),
  ownerNotifier,
});
// Safety escalation timer (owner re-alert, backup contact).
setInterval(() => void responder.safety.tick(), 60_000).unref();
const publicKey = env("TELNYX_PUBLIC_KEY");

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 1_000_000) {
        reject(new Error("body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

async function process_(rawBody: string): Promise<void> {
  const event = parseTelnyxEvent(rawBody);
  const outcome = await adapter.handleEvent(event);
  if (!outcome) return;
  log("inbound", outcome.action);
  if (outcome.action !== "pipeline") return;

  const { message } = outcome;
  if (!allowed.includes(message.from)) {
    log("ignored message from a number not on the allowed list");
    return;
  }
  const result = await responder.respond(message.from, message.body, message.media);
  const d = result.direction;
  log("answered by", result.responder, d ? `(director: ${d.agent}, hazard ${d.hazard}, ${d.confidence}: ${d.summary})` : `(signals: ${result.safetySignals.join(", ")})`);
  if (result.needsLandlord) log("FOR LANDLORD", result.landlordNote ?? "");
  if (result.legalCaseId) log("legal case", result.legalCaseId.slice(0, 6).toUpperCase(), `(in Supabase: legal_cases)`);
  if (result.proposal) log("maintenance proposal", JSON.stringify(result.proposal));
  if (result.maintenance) log("maintenance request", JSON.stringify(result.maintenance));
  const text = process.env.SHOW_ROUTE === "true" ? `${result.text} [${result.responder}]` : result.text;
  const sent = await adapter.send({ to: message.from, from: message.to, body: text, purpose: "reply" });
  log("reply", sent.sent ? `sent in ${sent.parts} part(s)` : `not sent: ${sent.reason}`);
}

function log(...parts: unknown[]) {
  console.info(new Date().toISOString(), ...parts);
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, provider: provider.name, live }));
      return;
    }
    if (req.method === "POST" && req.url === "/webhooks/telnyx/sms") {
      const rawBody = await readBody(req);
      const check = verifyTelnyxSignature({
        rawBody,
        signature: header(req, "telnyx-signature-ed25519"),
        timestamp: header(req, "telnyx-timestamp"),
        publicKeyBase64: publicKey,
      });
      if (!check.ok) {
        log("rejected webhook:", check.reason);
        res.writeHead(401).end();
        return;
      }
      // Acknowledge at once; Telnyx retries slow or failed webhooks.
      res.writeHead(200).end();
      process_(rawBody).catch((err) => log("processing failed:", err));
      return;
    }
    res.writeHead(404).end();
  } catch (err) {
    log("request failed:", err);
    if (!res.headersSent) res.writeHead(500).end();
  }
});

const port = Number(process.env.PORT ?? 8787);
// Owner reminders (24 hours) and backup contact (48 hours) for open legal cases.
setInterval(() => {
  responder.legal.tick().catch((err) => log("legal reminders failed:", err));
}, 5 * 60_000).unref();

server.listen(port, () => {
  log(`SMS test line on :${port} (provider ${provider.name}, live sends ${live ? "on" : "off"})`);
  if (live) log(`Allowed numbers: ${allowed.join(", ") || "(none)"}`);
  log(`Property ${property.property.label} (${runtime.property.dataClassification} workspace); lease rules: ${leaseRules ? `${leaseRules.rules.length} from Supabase` : "none"}`);
});
