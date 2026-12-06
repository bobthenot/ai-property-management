/**
 * Property OS admin CLI: the named operations that create workspaces and
 * grant or revoke membership (ADR-0013 C/D). Run by an infrastructure
 * administrator from their own machine. Never deployed.
 *
 *   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=... \
 *     npm run admin -- create-workspace --name "Property OS (synthetic)" --slug property-os --confirm-project-ref <ref>
 *   ... npm run admin -- invite --workspace <uuid> --email a@example.com --role owner --display-name "Founder A" --confirm-project-ref <ref>
 *   ... npm run admin -- revoke --workspace <uuid> --email a@example.com --confirm-project-ref <ref>
 *
 * Model budgets (local stack only, by design): set over a direct connection
 * to this machine's database, never with the API secret key the agent
 * runtime holds. Hosted budgets are set in the Supabase dashboard's SQL
 * editor (docs/platform/phase-2.md); this tool never handles a hosted
 * database password.
 *   npm run admin -- model-budget --total-usd 15 --daily-usd 5 --per-request-usd 2 --authorized-by "Founder name" --local
 *   npm run admin -- model-budget --show --local       (spend so far)
 *   npm run admin -- model-budget --withdraw --local   (stop all paid calls)
 * The database enforces the pilot ceiling ($50 total, $10 a day, $2 a call).
 *
 * For the local stack use --local instead of the two environment variables.
 * The secret key is read from the environment only; never pass it as an
 * argument, never commit it and never paste it into chat.
 */
import { parseArgs } from "node:util";

import pg from "pg";

import { createAdminClient, createWorkspace, ensureUser, grantMembership, revokeMembership, requireWorkspaceId, findUserByEmail } from "./lib/admin-ops";
import { readLocalStack } from "./lib/local-stack";

const ROLES = ["owner", "admin", "editor", "viewer"] as const;

function fail(message: string): never {
  console.error(`admin: ${message}`);
  process.exit(1);
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    local: { type: "boolean", default: false },
    "confirm-project-ref": { type: "string" },
    name: { type: "string" },
    slug: { type: "string" },
    workspace: { type: "string" },
    email: { type: "string" },
    role: { type: "string" },
    "display-name": { type: "string" },
    "total-usd": { type: "string" },
    show: { type: "boolean", default: false },
    "daily-usd": { type: "string" },
    "per-request-usd": { type: "string" },
    "authorized-by": { type: "string" },
    budget: { type: "string" },
    withdraw: { type: "boolean", default: false },
  },
});

/** "2.50" -> 2_500_000 micro-USD; anything else -> null. */
function usdToMicros(v: string | undefined): number | null {
  if (!v || !/^[0-9]+(\.[0-9]{1,6})?$/.test(v)) return null;
  return Math.round(Number(v) * 1_000_000);
}

function connection(): { url: string; key: string } {
  if (values.local) {
    const stack = readLocalStack();
    return { url: stack.apiUrl, key: stack.secretKey };
  }
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) fail("set SUPABASE_URL and SUPABASE_SECRET_KEY in your shell, or use --local.");
  const host = new URL(url).hostname;
  const ref = /^([a-z0-9]{20})\.supabase\.co$/.exec(host)?.[1];
  if (!ref) fail(`unexpected Supabase host ${host}.`);
  if (values["confirm-project-ref"] !== ref) {
    fail(`refusing to run against project ${ref} without --confirm-project-ref ${ref}.`);
  }
  return { url, key };
}

/** Model budgets: local stack only, over a direct database connection. */
async function modelBudget() {
  if (!values.local) fail("model-budget works on the local stack only (--local). Set hosted budgets in the Supabase SQL editor.");
  const id = values.budget ?? "default";
  const db = new pg.Client({ connectionString: readLocalStack().dbUrl });
  await db.connect();
  try {
    if (values.show) {
      const { rows } = await db.query("select private.admin_model_spend($1) as s", [id]);
      const s = rows[0].s as { budget: { total_limit_micros: number; daily_limit_micros: number; per_request_limit_micros: number; active: boolean } | null; spent_total_micros: number; spent_today_micros: number; calls: number };
      if (!s.budget) return console.info(`No model budget ${id}: paid model calls are refused.`);
      const usd = (m: number) => `$${(Number(m) / 1e6).toFixed(2)}`;
      console.info(`Model budget ${id} (${s.budget.active ? "active" : "withdrawn"}): ${usd(s.spent_total_micros)} of ${usd(s.budget.total_limit_micros)} spent in ${s.calls} calls; today ${usd(s.spent_today_micros)} of ${usd(s.budget.daily_limit_micros)}; up to ${usd(s.budget.per_request_limit_micros)} a call.`);
      return;
    }
    if (values.withdraw) {
      await db.query("select private.admin_set_model_budget($1, 0, 1, 1, $2, false, 'withdrawn')", [id, values["authorized-by"] ?? "withdrawn"]);
      console.info(`Model budget ${id} withdrawn: no paid model calls.`);
      return;
    }
    const total = usdToMicros(values["total-usd"]);
    const daily = usdToMicros(values["daily-usd"]);
    const perRequest = usdToMicros(values["per-request-usd"]);
    if (!total || !daily || !perRequest || !values["authorized-by"]) fail("model-budget needs --total-usd, --daily-usd, --per-request-usd and --authorized-by (or --show / --withdraw).");
    await db.query("select private.admin_set_model_budget($1, $2, $3, $4, $5, true, null)", [id, total, daily, perRequest, values["authorized-by"]]);
    console.info(`Model budget ${id}: up to $${values["total-usd"]} in total, $${values["daily-usd"]} a day and $${values["per-request-usd"]} a call, authorised by ${values["authorized-by"]}.`);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    await db.end();
  }
}

async function main() {
  const command = positionals[0];
  if (command === "model-budget") return modelBudget();
  const { url, key } = connection();
  const admin = createAdminClient(url, key);

  switch (command) {
    case "create-workspace": {
      if (!values.name || !values.slug) fail("create-workspace needs --name and --slug.");
      const ws = await createWorkspace(admin, values.name, values.slug);
      console.info(`Created workspace ${ws.name} (${ws.id}), data classification: ${ws.data_classification}.`);
      return;
    }
    case "invite": {
      const role = values.role as (typeof ROLES)[number];
      if (!values.workspace || !values.email || !values["display-name"] || !ROLES.includes(role)) {
        fail("invite needs --workspace <uuid> --email --role owner|admin|editor|viewer --display-name.");
      }
      const workspaceId = requireWorkspaceId(values.workspace);
      const user = await ensureUser(admin, values.email);
      const membership = await grantMembership(admin, workspaceId, user.id, role, values["display-name"]);
      console.info(
        `${user.created ? "Created account and granted" : "Granted"} ${membership.role} access (membership ${membership.id}). ` +
          "They sign in with an emailed one-time code.",
      );
      return;
    }
    case "revoke": {
      if (!values.workspace || !values.email) fail("revoke needs --workspace <uuid> --email.");
      const userId = await findUserByEmail(admin, values.email);
      if (!userId) fail("no account with that email.");
      const membership = await revokeMembership(admin, requireWorkspaceId(values.workspace), userId);
      console.info(`Revoked membership ${membership.id}. Access ends on the next request.`);
      return;
    }
    default:
      fail("usage: npm run admin -- <create-workspace|invite|revoke|model-budget> [options] (--local | --confirm-project-ref <ref>)");
  }
}

main().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
