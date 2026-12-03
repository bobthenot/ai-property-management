/**
 * One-time setup of the agents' data in Supabase. Safe to run again: it
 * finds what already exists and only adds what is missing.
 *
 *   npm run agents:setup
 *
 * Creates (or reuses) a workspace and a property, registers the test line's
 * number for that property, and records who alerts go to and the safety
 * policy. Reads from .env.sms:
 *
 *   SUPABASE_URL, SUPABASE_SECRET_KEY   the project (local or hosted)
 *   SMS_FROM_NUMBER                     the test line's number (E.164)
 *   AGENT_PROPERTY_ID                   use this existing property, or else:
 *   AGENT_WORKSPACE_NAME / _SLUG        default "Agent test (synthetic)" / agent-test
 *   (the workspace is always 'synthetic': founder_test is not approved)
 *   AGENT_PROPERTY_LABEL                required for a new property
 *   AGENT_PROPERTY_JURISDICTION         ISO 3166-2, e.g. US-CA or AU-NSW (sets the emergency number)
 *   AGENT_PROPERTY_TIMEZONE             IANA, e.g. America/Los_Angeles
 *   AGENT_PROPERTY_CURRENCY             e.g. USD
 *   OWNER_PHONE, OWNER_BACKUP_PHONE     alert contacts (fictional numbers only)
 *   The urgent safety tradie is a maintenance contact for category 'safety'
 *   and urgency 'emergency' (npm run contacts:maintenance), not an env var.
 *   SAFETY_POLICY_JSON                  optional per-property safety policy
 *
 * Prints AGENT_PROPERTY_ID for .env.sms when it creates a property.
 */
import { call, createAgentClient } from "../src/integrations/supabase/agent-db.js";
import { loadAgentProperty } from "../src/intelligence/supabase-stores.js";
import { SMS_PROVIDER } from "./lib/agent-runtime.js";

const E164 = /^\+[1-9]\d{6,14}$/;

async function main() {
  const db = createAgentClient();
  const from = process.env.SMS_FROM_NUMBER;
  if (!from || !E164.test(from)) throw new Error("Set SMS_FROM_NUMBER in .env.sms to the test line's number, like +12135550100");

  let propertyId = process.env.AGENT_PROPERTY_ID;
  if (!propertyId) {
    try {
      const ep = (await call(db, "agent_resolve_endpoint", { p_provider: SMS_PROVIDER, p_channel: "sms", p_address: from })) as { property_id: string };
      propertyId = ep.property_id;
      console.info(`${from} is already registered to property ${propertyId}.`);
    } catch (err) {
      if (!(err instanceof Error) || !/not_found/.test(err.message)) throw err;
    }
  }

  if (!propertyId) {
    const label = process.env.AGENT_PROPERTY_LABEL;
    const jurisdiction = process.env.AGENT_PROPERTY_JURISDICTION;
    const timezone = process.env.AGENT_PROPERTY_TIMEZONE;
    const currency = process.env.AGENT_PROPERTY_CURRENCY;
    if (!label || !jurisdiction || !timezone || !currency) {
      throw new Error("For a new property set AGENT_PROPERTY_LABEL, AGENT_PROPERTY_JURISDICTION, AGENT_PROPERTY_TIMEZONE and AGENT_PROPERTY_CURRENCY (or AGENT_PROPERTY_ID).");
    }
    const slug = process.env.AGENT_WORKSPACE_SLUG ?? "agent-test";
    const ws = await db.rpc("admin_create_workspace", {
      p_name: process.env.AGENT_WORKSPACE_NAME ?? "Agent test (synthetic)",
      p_slug: slug,
      p_data_classification: "synthetic",
    });
    let workspaceId = ws.data?.id;
    if (ws.error) {
      if (!/duplicate/.test(ws.error.message)) throw new Error(`admin_create_workspace: ${ws.error.message}`);
      workspaceId = process.env.AGENT_WORKSPACE_ID;
      if (!workspaceId) throw new Error(`Workspace "${slug}" already exists. Set AGENT_WORKSPACE_ID (or AGENT_PROPERTY_ID) in .env.sms.`);
    }
    const p = await db.rpc("admin_create_property", {
      p_workspace_id: workspaceId!,
      p_label: label,
      p_jurisdiction_code: jurisdiction,
      p_timezone: timezone,
      p_currency: currency,
    });
    if (p.error || !p.data) throw new Error(`admin_create_property: ${p.error?.message}`);
    propertyId = p.data.id;
    console.info(`Property "${label}" is ${propertyId} in workspace ${workspaceId}. Add to .env.sms:\n  AGENT_PROPERTY_ID=${propertyId}\n  AGENT_WORKSPACE_ID=${workspaceId}`);
  }

  await call(db, "agent_register_endpoint", { p_property_id: propertyId, p_provider: SMS_PROVIDER, p_channel: "sms", p_address: from, p_label: "SMS test line" });
  console.info(`Registered ${from} (${SMS_PROVIDER}) for the property.`);

  const contacts: [string, string | undefined][] = [
    ["owner", process.env.OWNER_PHONE],
    ["backup", process.env.OWNER_BACKUP_PHONE],
  ];
  const existing = (await loadAgentProperty(db, propertyId)).contacts;
  for (const [role, phone] of contacts) {
    if (!phone) continue;
    if (!E164.test(phone)) throw new Error(`${role} phone ${phone} is not E.164`);
    const current = existing.filter((c) => c.channel === "sms" && c.role === role);
    if (current.length === 1 && current[0]?.address === phone) continue;
    // One active number per role: retire the old one when it changed.
    if (current.length) await call(db, "agent_retire_contact", { p_property_id: propertyId, p_channel: "sms", p_role: role });
    await call(db, "agent_set_contact", { p_property_id: propertyId, p_channel: "sms", p_address: phone, p_role: role });
    console.info(`Alert contact ${role}: saved`);
  }

  if (process.env.SAFETY_POLICY_JSON) {
    await call(db, "agent_set_safety_policy", { p_property_id: propertyId, p_policy: JSON.parse(process.env.SAFETY_POLICY_JSON) });
    console.info("Saved the safety policy.");
  }
  if (process.env.URGENT_TRADIE_PHONE) console.warn("URGENT_TRADIE_PHONE is no longer used: add the tradie as a maintenance contact (category safety, urgency emergency).");
  console.info("Done. Upload a synthetic lease in the web app (Documents tab) and run npm run lease:worker; then npm run agents:try.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
