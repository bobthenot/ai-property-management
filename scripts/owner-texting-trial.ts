/**
 * Ten owner texting conversations against a LOCAL Supabase, end to end:
 * the real owner desk, dispatcher, approvals and database commands. Nothing
 * is sent: every text is printed. Local only (it creates fictional users).
 *
 *   npx supabase start
 *   SUPABASE_SECRET_KEY=<local secret key from npx supabase status> npm run owner:trial
 *
 * The only stand-in is the model that reads a maintenance person's proposed
 * time (scripted here); the owner side uses no model at all.
 */
import pg from "pg";

import { call, createAgentClient } from "../src/integrations/supabase/agent-db.js";
import { executeApprovedActions } from "../src/intelligence/action-executor.js";
import type { LlmClient, LlmResult } from "../src/intelligence/llm.js";
import { SupabaseMaintenanceContacts } from "../src/intelligence/maintenance/contacts.js";
import { Dispatcher } from "../src/intelligence/maintenance/dispatch.js";
import { SupabaseDispatchStore } from "../src/intelligence/maintenance/dispatch-store.js";
import { newIntake, type MaintenanceIntake } from "../src/intelligence/maintenance/intake.js";
import { SupabaseOutboundApprovals } from "../src/intelligence/outbound-approvals.js";
import { OwnerDesk, SupabaseOwnerStore } from "../src/intelligence/owner/index.js";
import { loadAgentProperty } from "../src/intelligence/supabase-stores.js";

const DB_URL = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const API = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
if (!/127\.0\.0\.1|localhost/.test(DB_URL) || !/127\.0\.0\.1|localhost/.test(API)) throw new Error("local Supabase only");
process.env.SUPABASE_URL = API;
if (!process.env.SUPABASE_SECRET_KEY) throw new Error("Set SUPABASE_SECRET_KEY to the local stack's secret key (npx supabase status)");

const WS = "00000000-0000-4000-8000-000000000001";
const OWNER = "+15550000900";
const EDITOR = "+15550000901";
const TENANT = "+15550000300";
const PLUMBER = "+15550000101";
const HANDY = "+15550000102";

const sql = new pg.Client({ connectionString: DB_URL });
await sql.connect();
const db = createAgentClient();

/** Runs app commands as a signed-in member (what the web app does). */
async function asMember(userId: string, q: string, args: unknown[]): Promise<Record<string, unknown>> {
  await sql.query("begin");
  try {
    await sql.query("set local role authenticated");
    await sql.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
    const r = await sql.query(q, args);
    await sql.query("commit");
    return r.rows[0] as Record<string, unknown>;
  } catch (err) {
    await sql.query("rollback");
    throw err;
  }
}

async function user(name: string, role: string): Promise<string> {
  const id = (await sql.query("select gen_random_uuid() as id")).rows[0].id as string;
  await sql.query(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '', now(), '{}', '{}', now(), now())`,
    [id, `${name}-${id.slice(0, 8)}@trial.example.test`],
  );
  await sql.query("select private.admin_grant_membership($1, $2, $3, $4)", [WS, id, role, name]);
  return id;
}

// ------------------------------------------------------------------ setup
const ownerId = await user("Sam (owner)", "owner");
const editorId = await user("Jo (editor)", "editor");
const propertyId = (await asMember(ownerId, "select (public.create_property($1, 'Elm St (fictional)', 'US-CA', 'America/Los_Angeles', 'USD')).id", [WS])).id as string;
const endpointId = (await sql.query(
  "insert into public.channel_endpoints (workspace_id, property_id, channel, provider, address) values ($1, $2, 'sms', 'telnyx', '+15550000000') returning id",
  [WS, propertyId],
)).rows[0].id as string;
const contacts = new SupabaseMaintenanceContacts(db);
for (const [name, phone] of [["Joe's Plumbing", PLUMBER], ["Handy Co", HANDY]] as const) {
  await contacts.save(WS, {
    name,
    allProperties: true,
    methods: [{ method: "sms", address: phone, availability: "any_time" }],
    services: [{ category: "plumbing", urgencies: ["routine", "urgent", "emergency"], priority: name.startsWith("Joe") ? 1 : 2 }],
  } as never);
}
const setup = await loadAgentProperty(db, propertyId);
const property = setup.context;

// ------------------------------------------------------------------ the runtime, as in sms-test-line
const out: string[] = [];
const say = (line: string) => {
  out.push(line);
  console.info(line);
};
let clock = new Date();
const approvals = new SupabaseOutboundApprovals(db, propertyId);
/** Scripted reading of "Thursday 9 to 11" (the only model step, stubbed). */
const timeLlm: LlmClient = {
  complete: async (): Promise<LlmResult> => {
    // The Thursday at least two days out, as the maintenance person said.
    const d = new Date(clock.getTime() + 2 * 86400_000);
    while (d.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "long" }) !== "Thursday") d.setTime(d.getTime() + 86400_000);
    const day = d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
    return { refused: false, text: JSON.stringify({ kind: "proposed_time", start: `${day}T09:00`, end: `${day}T11:00`, fits_tenant_times: true }) };
  },
};
const sendTenantTexts = () =>
  executeApprovedActions({
    approvals,
    provider: "trial",
    kinds: ["tenant_message"],
    send: async (_c, to, text) => {
      say(`    -> tenant ${to}: ${text}`);
      return { sent: true };
    },
  });
const desk: OwnerDesk = new OwnerDesk({
  store: new SupabaseOwnerStore(db, propertyId),
  send: async (to, body) => {
    say(`    -> owner ${to === OWNER ? "Sam" : to === EDITOR ? "Jo" : to}: ${body}`);
    return { sent: true };
  },
  propertyLabel: "Elm St",
  onDecided: async () => {
    await dispatcher.executeApproved();
    await sendTenantTexts();
  },
  now: () => clock,
});
const dispatcher: Dispatcher = new Dispatcher({
  property,
  store: new SupabaseDispatchStore(db, propertyId),
  approvals,
  contacts,
  sms: async (to, body, purpose) => {
    say(`    -> ${purpose === "vendor" ? (to === PLUMBER ? "Joe's Plumbing" : "Handy Co") : `tenant ${to}`}: ${body}`);
    return { sent: true };
  },
  owner: {
    notify: async (a) => {
      say(`    -> owner (copy): ${a.text}`);
      return { sent: true };
    },
  },
  llm: timeLlm,
  model: "stub",
  onAwaitingOwner: async () => (await desk.tick()) > 0,
  now: () => clock,
});

async function owner(text: string, from = OWNER) {
  say(`  ${from === OWNER ? "Sam" : "Jo"}: ${text}`);
  const r = await desk.handle(from, text);
  say(r.handled ? `    <- reply: ${r.reply}` : "    (not an owner phone: goes to the tenant agents)");
}
async function vendor(text: string, from = PLUMBER) {
  say(`  ${from === PLUMBER ? "Joe's Plumbing" : "Handy Co"}: ${text}`);
  const r = await dispatcher.onVendorText(from, text);
  if (r.reply) say(`    <- reply: ${r.reply}`);
}
const lastCode = (who = "Sam") => {
  const line = [...out].reverse().find((l) => l.startsWith(`    -> owner ${who}:`) && /\b\d{4}\b/.test(l));
  return /(?:YES|REPLY|DONE) (\d{4})/.exec(line ?? "")?.[1] ?? "0000";
};
const jobCode = () => /YES ([A-Z0-9]{4})/.exec([...out].reverse().find((l) => l.startsWith("    -> Joe's Plumbing:") || l.startsWith("    -> Handy Co:")) ?? "")?.[1] ?? "XXXX";
async function logRepair(summary: string, urgency: "routine" | "urgent" | "emergency" = "routine"): Promise<MaintenanceIntake> {
  const intake: MaintenanceIntake = {
    ...newIntake(clock),
    status: "logged",
    version: 1,
    loggedAt: clock.toISOString(),
    summary,
    category: "plumbing",
    urgency,
    entryPermission: "yes",
    preferredTimes: "weekday mornings",
  };
  await call(db, "agent_save_maintenance_request", {
    p_property_id: propertyId,
    p_contact: TENANT,
    p_request: JSON.parse(JSON.stringify({ ...intake, spaceIds: [], assetIds: [], openedAt: intake.openedAt, updatedAt: intake.updatedAt })),
  } as never);
  say(`  (tenant's repair request logged: "${summary}", ${urgency})`);
  await dispatcher.onLogged(intake, TENANT);
  return intake;
}
async function conversation(): Promise<string> {
  const row = (await call(db, "agent_load_conversation", { p_endpoint_id: endpointId, p_address: TENANT })) as unknown as { id: string };
  return row.id;
}
const scenario = (n: number, title: string) => say(`\n=== ${n}. ${title}`);

// ------------------------------------------------------------------ 1
scenario(1, "Sam links their phone (wrong code first)");
const enrol = await asMember(ownerId, "select public.start_owner_phone_enrolment($1, $2) as r", [WS, OWNER]);
const code = (enrol.r as { code: string }).code;
say(`  (app shows Sam the code ${code})`);
await owner("LINK 000000");
await owner(`LINK ${code}`);
const enrolJo = await asMember(editorId, "select public.start_owner_phone_enrolment($1, $2) as r", [WS, EDITOR]);
await owner(`${(enrolJo.r as { code: string }).code}`, EDITOR);

// ------------------------------------------------------------------ 2
scenario(2, "Routine repair: Sam approves by text, it gets booked and the tenant is told");
await logRepair("Kitchen tap dripping");
await owner(`YES ${lastCode()}`);
await vendor(`YES ${jobCode()}`);
await vendor("Thursday 9 to 11 works");

// ------------------------------------------------------------------ 3
scenario(3, "Sam turns a job down");
await logRepair("Bathroom fan noisy");
await owner(`NO ${lastCode()}`);

// ------------------------------------------------------------------ 4
scenario(4, "A plain 'yes' without a code approves nothing");
await logRepair("Shower drain slow");
const pendingCode = lastCode();
await owner("yes go ahead");
await owner(`yes ${pendingCode}`);

// ------------------------------------------------------------------ 5
scenario(5, "Tenant question handed to Sam; Sam answers in their own words");
const conv = await conversation();
const h = await desk.handoff({ kind: "lease_question", summary: "Maria (Room 2) asks if a friend can stay for three weeks in January", conversationId: conv, contactAddress: TENANT, tenantPromise: "I'll check with the owner and get back to you." });
say(`  (hand-off saved ${h.saved}, owner texted ${h.sent}; tenant may be told the owner knows: ${h.sent})`);
await owner(`REPLY ${lastCode()} Hi Maria, three weeks is fine. Just send me their name before they arrive. Sam`);

// ------------------------------------------------------------------ 6
scenario(6, "Tenant asks again before Sam answers: no duplicate, urgency goes up");
await desk.handoff({ kind: "general", summary: "Maria asks to talk to the owner about the deposit", conversationId: conv, contactAddress: TENANT });
const again = await desk.handoff({ kind: "general", summary: "Maria asks again about the deposit, says it's urgent", urgency: "today", conversationId: conv, contactAddress: TENANT });
say(`  (second hand-off saved ${again.saved}, owner texted ${again.sent})`);
await owner(`DONE ${lastCode()}`);

// ------------------------------------------------------------------ 7
scenario(7, "Jo (editor) tries to approve: refused, as in the app");
await logRepair("Toilet running");
const joCode = (await new SupabaseOwnerStore(db, propertyId).issueCode((await new SupabaseOwnerStore(db, propertyId).openItems()).find((i) => i.kind === "approval")!.id, (await new SupabaseOwnerStore(db, propertyId).sender(EDITOR))!.ownerPhoneId)).code;
say(`  (Jo got code ${joCode} from LIST)`);
await owner(`YES ${joCode}`, EDITOR);

// ------------------------------------------------------------------ 8
scenario(8, "Sam lists what's waiting and answers two at once");
await logRepair("Laundry sink blocked");
await owner("LIST");
const listed = [...out].reverse().find((l) => l.startsWith("    <- reply: ") && l.includes("waiting on you")) ?? "";
const codes = [...listed.matchAll(/YES (\d{4})/g)].map((m) => m[1]);
await owner(`YES ${codes[0]} NO ${codes[1]}`);

// ------------------------------------------------------------------ 9
scenario(9, "Sam approves in the app instead; the texted code then says it's handled");
await logRepair("Garden tap leaking");
const appCode = lastCode();
const action = (await sql.query("select id, version, payload_sha256 from public.outbound_actions where property_id = $1 and status = 'awaiting_approval' order by created_at desc limit 1", [propertyId])).rows[0];
await asMember(ownerId, "select public.decide_outbound_action($1, $2, 'approve', $3) as r", [action.id, action.version, action.payload_sha256]).catch(async () =>
  asMember(ownerId, "select (private.cmd_decide_outbound_action($1, $2, 'approve', $3, null, null)).id as r", [action.id, action.version, action.payload_sha256]),
);
say("  (Sam approves the garden tap job in the app)");
await owner(`YES ${appCode}`);

// ------------------------------------------------------------------ 10
scenario(10, "Wrong codes lock the phone; reminders when Sam goes quiet; PAUSE");
await desk.handoff({ kind: "general", summary: "Tenant asks when the hallway light will be fixed" });
for (const c of ["1111", "2222", "3333", "4444", "5555"]) await owner(`YES ${c}`);
await owner("LIST");
await sql.query("update public.owner_phones set locked_until = null where phone = $1", [OWNER]);
say("  (the hour's lock runs out)");
clock = new Date(clock.getTime() + 25 * 3600_000);
say("  (25 hours pass with no answer: reminders for what's still open)");
await desk.tick();
await owner("PAUSE");
await desk.handoff({ kind: "general", summary: "Tenant asks about bike storage" });
await desk.handoff({ kind: "general", summary: "Tenant reports water coming through the ceiling", urgency: "emergency" });

// ------------------------------------------------------------------ record check
const audit = (await sql.query("select count(*)::int as n from public.audit_events where event_type = 'owner_text.decision' and property_id = $1", [propertyId])).rows[0].n;
const byOwner = (await sql.query("select count(*)::int as n from public.outbound_actions where property_id = $1 and decided_by = $2", [propertyId, ownerId])).rows[0].n;
say(`\nAudit: ${audit} decisions by text recorded; ${byOwner} actions recorded as decided by Sam.`);
await sql.end();
