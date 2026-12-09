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
import { EmailSender } from "../src/integrations/email/provider.js";
import { ResendEmailProvider } from "../src/integrations/email/resend.js";
import { SupabaseMaintenanceContacts } from "../src/intelligence/maintenance/contacts.js";
import { Dispatcher } from "../src/intelligence/maintenance/dispatch.js";
import { SupabaseDispatchStore } from "../src/intelligence/maintenance/dispatch-store.js";
import { SupabaseOutboundApprovals } from "../src/intelligence/outbound-approvals";
import { renderJobPage } from "../src/intelligence/maintenance/job-page.js";
import { handleFormRoute, PaperworkDesk, SupabasePaperworkStore } from "../src/intelligence/paperwork/index.js";
import { HttpMediaFetcher, SupabasePhotoStore } from "../src/intelligence/maintenance/photos.js";
import { AnthropicLlm } from "../src/intelligence/llm.js";
import { governedLlm } from "../src/intelligence/governed-llm.js";
import { assertLiveChannelsAllowed } from "../src/integrations/policy.js";
import { call } from "../src/integrations/supabase/agent-db.js";
import { SupabaseTenantCaseStore } from "../src/intelligence/tenant-cases/index.js";
import { OwnerDesk, SupabaseOwnerStore } from "../src/intelligence/owner/index.js";
import { executeApprovedActions } from "../src/intelligence/action-executor.js";
import { startAgentRuntime } from "./lib/agent-runtime.js";

// Consolidation release gate: no live provider, live send or real inbound
// webhook until live channels are released (src/integrations/policy.ts).
assertLiveChannelsAllowed(process.env);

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
// Maintenance dispatch: jobs go to the owner's maintenance contacts by text or
// email (same gates: live sends on and the address allowlisted).
const publicBaseUrl = process.env.PUBLIC_BASE_URL?.startsWith("https://") ? process.env.PUBLIC_BASE_URL : undefined;
const email = process.env.RESEND_API_KEY && process.env.EMAIL_FROM
  ? new EmailSender(new ResendEmailProvider({ apiKey: process.env.RESEND_API_KEY }), {
      from: process.env.EMAIL_FROM,
      liveSends: process.env.EMAIL_LIVE_SENDS === "true",
      allowedAddresses: (process.env.EMAIL_ALLOWED_ADDRESSES ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    })
  : undefined;
// The owner's inbox is their texts: items needing them are kept in Supabase
// and texted to every linked owner and admin phone with a reply code.
const approvals = new SupabaseOutboundApprovals(db, propertyId);
const sendToOwner = async (to: string, body: string) => {
  if (!fromNumber) return { sent: false, reason: "SMS_FROM_NUMBER is not set" };
  const r = await adapter.send({ to, from: fromNumber, body, purpose: "landlord" });
  return r.sent ? { sent: true } : { sent: false, reason: r.reason };
};
// Texts the owner approved for tenants (their own words, by REPLY code), exactly as approved, once.
const sendTenantTexts = () =>
  executeApprovedActions({
    approvals,
    provider: provider.name,
    kinds: ["tenant_message"],
    send: async (channel, to, text) => {
      if (channel !== "sms" || !fromNumber) return { sent: false, reason: "tenant texts go by SMS from SMS_FROM_NUMBER" };
      const r = await adapter.send({ to, from: fromNumber, body: text, purpose: "transactional" });
      return r.sent ? { sent: true } : { sent: false, reason: r.reason };
    },
    log,
  });
const ownerDesk: OwnerDesk = new OwnerDesk({
  store: new SupabaseOwnerStore(db, propertyId),
  send: sendToOwner,
  propertyLabel: property.property.label,
  ...(safetyContacts.backup ? { backupPhone: safetyContacts.backup } : {}),
  onDecided: async () => {
    await dispatcher.executeApproved();
    await dispatcher.followUpDeclined();
    await sendTenantTexts();
  },
  // Questions and drafted tenant texts: a small model, the same budget and gates as the line.
  llm: governedLlm(new AnthropicLlm(), db, "owner-desk", process.env, { texting: true }),
  model: env("OWNER_DESK_MODEL", env("DIRECTOR_MODEL", "claude-haiku-5-5")),
  approvals,
  timezone: property.property.timezone,
  log,
});
const photoStore = new SupabasePhotoStore(db, property.workspaceId, propertyId);
const llm = governedLlm(new AnthropicLlm(), db, "sms-test-line", process.env, { texting: true });
const dispatcher: Dispatcher = new Dispatcher({
  property,
  store: new SupabaseDispatchStore(db, propertyId),
  approvals,
  contacts: new SupabaseMaintenanceContacts(db),
  sms: async (to, body, purpose) => {
    if (!fromNumber) return { sent: false, reason: "SMS_FROM_NUMBER is not set" };
    const r = await adapter.send({ to, from: fromNumber, body, purpose });
    return r.sent ? { sent: true } : { sent: false, reason: r.reason };
  },
  ...(email ? { email } : {}),
  owner: ownerNotifier,
  photos: photoStore,
  ...(publicBaseUrl ? { publicBaseUrl } : {}),
  ...(leaseRules ? { leaseRules } : {}),
  llm,
  model: env("SCHEDULE_MODEL", env("DIRECTOR_MODEL", "claude-haiku-5-5")),
  onVisitBooked: (tenant, requestId, visit): Promise<void> => responder.noteVisit(tenant, requestId, visit),
  onAwaitingOwner: async () => (await ownerDesk.tick()) > 0,
  log,
});

// Tenant paperwork: requests wait for the owner; form links are proposed for
// approval (sent by the action executor, npm run actions:execute) and served at /f/<token>.
const paperwork = new PaperworkDesk({
  store: new SupabasePaperworkStore(db, propertyId),
  owner: ownerNotifier,
  ...(publicBaseUrl ? { baseUrl: publicBaseUrl } : {}),
  log,
});

const responder: TestLineResponder = new TestLineResponder({
  model: env("CLAUDE_MODEL", "claude-opus-5-5"),
  directorModel: env("DIRECTOR_MODEL", "claude-haiku-5-5"),
  property,
  ...(leaseRules ? { leaseRules } : {}),
  ...(leaseSections ? { leaseSections } : {}),
  // Safety alerts go through ownerNotifier (gated by SMS_LIVE_SENDS and the allowlist).
  safety: { contacts: safetyContacts, policy: safetyPolicy, store: new SupabaseSafetyIncidentStore(db, propertyId), log },
  legalCases: new SupabaseLegalCaseStore(db, propertyId),
  conversations: new SupabaseConversationStore(db, endpointId),
  // "The landlord will follow up" opens a typed item in the owner's SMS inbox and texts the owner (plan 08).
  ownerHandoffs: { handoff: (input) => ownerDesk.handoff(input) },
  // Fallback if the inbox item could not be saved: a review flag in the app (audit H3).
  followUps: { record: (contact, reason) => store.flagForReview(contact, reason) },
  maintenanceRecords: new SupabaseMaintenanceRecords(db, propertyId),
  // Complaints, move-outs and renewal requests (plans 10-12).
  tenantCases: new SupabaseTenantCaseStore(db, propertyId),
  ownerNotifier,
  llm,
  // Telnyx inbound media links are pre-signed; the key is only tried if they answer 401/403.
  mediaFetcher: new HttpMediaFetcher(process.env.TELNYX_API_KEY ? { bearerToken: process.env.TELNYX_API_KEY } : {}),
  photoStore,
  dispatcher,
  paperwork,
  log,
});
// Safety escalation timer (owner re-alert, backup contact).
setInterval(() => {
  responder.safety.tick().catch((err: unknown) => log("safety escalation failed:", err instanceof Error ? err.name : "error"));
}, 60_000).unref();
// Last line of defence (audit H5): one failed promise must not stop texting,
// dispatch and safety escalation for every tenant. Logged without content.
process.on("unhandledRejection", (err) => log("unhandled rejection:", err instanceof Error ? `${err.name}: ${err.message.slice(0, 120)}` : "error"));
// Without a Telnyx public key (the default while live channels are not
// released) the webhook route is closed.
const publicKey = process.env.TELNYX_PUBLIC_KEY;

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
  // An owner or admin texting from a linked phone (or linking one) never reaches the tenant agents.
  const owner = await ownerDesk.handle(message.from, message.body);
  if (owner.handled) {
    log("owner text handled");
    if (owner.reply) {
      const sent = await adapter.send({ to: message.from, from: message.to, body: owner.reply, purpose: "landlord" });
      log("reply", sent.sent ? `sent in ${sent.parts} part(s)` : `not sent: ${sent.reason}`);
    }
    return;
  }
  // A maintenance person answering a job (YES/NO, their visit time) never reaches the tenant agents.
  const vendor = await dispatcher.onVendorText(message.from, message.body);
  if (vendor.handled) {
    log("maintenance contact reply handled");
    if (vendor.reply) {
      const sent = await adapter.send({ to: message.from, from: message.to, body: vendor.reply, purpose: "reply" });
      log("reply", sent.sent ? `sent in ${sent.parts} part(s)` : `not sent: ${sent.reason}`);
    }
    return;
  }
  const result = await responder.respond(message.from, message.body, message.media);
  const d = result.direction;
  // Ids and labels only: no message text, summaries or proposal content in logs.
  log("answered by", result.responder, d ? `(director: ${d.agent}, hazard ${d.hazard}, ${d.confidence})` : `(signals: ${result.safetySignals.length})`);
  if (result.needsLandlord) log("landlord follow-up", result.handOff ? `${result.handOff.kind ?? "general"}: saved ${result.handOff.saved}, owner texted ${result.handOff.notified}` : "");
  if (result.legalCaseId) log("legal case", result.legalCaseId.slice(0, 6).toUpperCase(), `(in Supabase: legal_cases)`);
  if (result.proposal) log("maintenance proposal recorded");
  if (result.maintenance) log("maintenance request recorded");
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
    const job = /^\/j\/([A-Za-z0-9_-]{20,64})(?:\/(accept|decline|time))?$/.exec(req.url ?? "");
    if (job) {
      const token = job[1]!;
      const html = (body: string, status = 200) => {
        res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" });
        res.end(body);
      };
      if (req.method === "GET" && !job[2]) {
        const view = await dispatcher.jobView(token);
        html(renderJobPage(token, view), view ? 200 : 404);
        return;
      }
      if (req.method === "POST" && job[2]) {
        const form = new URLSearchParams(await readBody(req));
        const r = await dispatcher.onLinkAction(token, job[2] as "accept" | "decline" | "time", {
          start: form.get("start") ?? "",
          end: form.get("end") ?? "",
        });
        log("job link", job[2], r.ok ? "ok" : "refused");
        html(renderJobPage(token, await dispatcher.jobView(token), r.message));
        return;
      }
    }
    if (await handleFormRoute(req, res, paperwork, log)) return;
    if (req.method === "POST" && req.url === "/webhooks/telnyx/sms" && publicKey) {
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

// Unanswered jobs go to the next contact; accepted jobs with no time are flagged to the owner.
setInterval(() => {
  dispatcher.tick().catch((err) => log("dispatch timer failed:", err));
  // Offers the owner approved in Property OS are sent exactly as approved, once.
  dispatcher.executeApproved().catch((err) => log("approved dispatch failed:", err));
  // Form links for requests whose form the owner published after the tenant asked.
  paperwork.tick().catch((err) => log("paperwork timer failed:", err));
}, 60_000).unref();

// Owner texts: new approvals and hand-offs, reminders, and what the owner approved by text.
setInterval(() => {
  ownerDesk.tick().catch((err) => log("owner alerts failed:", err));
  sendTenantTexts().catch((err) => log("owner texts to tenants failed:", err));
}, 60_000).unref();

// Raw provider payloads are kept at most 30 days (agent_purge_raw_payloads).
const purge = () => call(db, "agent_purge_raw_payloads", { p_older_than_days: 30 }).catch((err: unknown) => log("raw payload purge failed:", err instanceof Error ? err.name : "error"));
void purge();
setInterval(() => void purge(), 24 * 60 * 60_000).unref();

server.listen(port, () => {
  log(`SMS test line on :${port} (provider ${provider.name}, live sends ${live ? "on" : "off"})`);
  if (live) log(`Allowed numbers: ${allowed.length}`);
  log(`Maintenance dispatch: job links ${publicBaseUrl ? `at ${publicBaseUrl}/j/...` : "off (set PUBLIC_BASE_URL)"}, email ${email ? "on" : "off"}`);
  log(`Property ${property.property.label} (${runtime.property.dataClassification} workspace); lease rules: ${leaseRules ? `${leaseRules.rules.length} from Supabase` : "none"}`);
});
