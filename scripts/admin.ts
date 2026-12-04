/**
 * Property OS admin CLI: the named operations that create workspaces and
 * grant or revoke membership (ADR-0013 C/D). Run by an infrastructure
 * administrator from their own machine. Never deployed.
 *
 *   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=... \
 *     npm run admin -- create-workspace --name "Property OS (synthetic)" --slug property-os --confirm-project-ref <ref>
 *   ... npm run admin -- invite --workspace <uuid> --email a@example.com --role owner --display-name "Founder A" --confirm-project-ref <ref>
 *   ... npm run admin -- revoke --workspace <uuid> --email a@example.com --confirm-project-ref <ref>
 *   ... npm run admin -- model-budget --daily-usd 2.00 --per-request-usd 0.25 --authorized-by "Founder name" --local
 *       (paid model calls need this AND MODEL_GATEWAY_PRICES_JSON; --withdraw stops them)
 *
 * For the local stack use --local instead of the two environment variables.
 * The secret key is read from the environment only; never pass it as an
 * argument, never commit it and never paste it into chat.
 */
import { parseArgs } from "node:util";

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

async function main() {
  const command = positionals[0];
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
    case "model-budget": {
      // The only way to allow paid model calls: an explicit, named, bounded budget.
      const id = values.budget ?? "default";
      if (values.withdraw) {
        const r = await admin.rpc("admin_set_model_budget" as never, { p_budget_id: id, p_daily_limit_micros: 1, p_per_request_limit_micros: 1, p_authorized_by: values["authorized-by"] ?? "withdrawn", p_active: false } as never);
        if (r.error) fail(r.error.message);
        console.info(`Model budget ${id} withdrawn: no paid model calls.`);
        return;
      }
      const daily = usdToMicros(values["daily-usd"]);
      const perRequest = usdToMicros(values["per-request-usd"]);
      if (!daily || !perRequest || !values["authorized-by"]) fail("model-budget needs --daily-usd, --per-request-usd and --authorized-by (or --withdraw).");
      const r = await admin.rpc("admin_set_model_budget" as never, { p_budget_id: id, p_daily_limit_micros: daily, p_per_request_limit_micros: perRequest, p_authorized_by: values["authorized-by"] } as never);
      if (r.error) fail(r.error.message);
      console.info(`Model budget ${id}: up to $${values["daily-usd"]} a day and $${values["per-request-usd"]} a call, authorised by ${values["authorized-by"]}.`);
      return;
    }
    default:
      fail("usage: npm run admin -- <create-workspace|invite|revoke|model-budget> [options] (--local | --confirm-project-ref <ref>)");
  }
}

main().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
