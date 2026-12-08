import { beforeAll, describe, expect, it } from "vitest";

import { call, createAgentClient, type AgentClient } from "../../src/integrations/supabase/agent-db";
import type { LlmClient } from "../../src/intelligence/llm";
import { SupabaseMaintenanceContacts } from "../../src/intelligence/maintenance/contacts";
import { Dispatcher } from "../../src/intelligence/maintenance/dispatch";
import { SupabaseDispatchStore } from "../../src/intelligence/maintenance/dispatch-store";
import { newIntake, type MaintenanceIntake } from "../../src/intelligence/maintenance/intake";
import { SupabaseOutboundApprovals } from "../../src/intelligence/outbound-approvals";
import { RecordingOwnerNotifier } from "../../src/intelligence/owner-notifier";
import { SupabaseMaintenanceRecords, loadAgentProperty } from "../../src/intelligence/supabase-stores";
import { admin, createTestUser, createWorkspace, grant, runId, signIn, stack, type UserClient } from "../support/local";

/**
 * Audit M14: the production dispatch path, end to end on the real stores
 * (Supabase dispatches, outbound actions and maintenance contacts). Routine
 * jobs and jobs with no standing rule wait for the owner; an urgent job that
 * code backs goes out under the rule; a model-only urgent job waits.
 * Synthetic data only.
 */

const TENANT = "+15550000101";
const PLUMBER = "+15555550177";

let db: AgentClient;
let workspaceId: string;
let propertyId: string;
let owner: UserClient;

beforeAll(async () => {
  db = createAgentClient({ url: stack().apiUrl, secretKey: stack().secretKey });
  workspaceId = (await createWorkspace("Dispatch real stores")).id;
  const p = await admin().rpc("admin_create_property", {
    p_workspace_id: workspaceId,
    p_label: "Dispatch test home",
    p_jurisdiction_code: "US-CA",
    p_timezone: "America/Los_Angeles",
    p_currency: "USD",
  });
  if (p.error || !p.data) throw new Error(p.error?.message);
  propertyId = p.data.id;
  const u = await createTestUser("dispatch-owner");
  await grant(workspaceId, u, "owner", "Owner (test)");
  owner = await signIn(u);
  await new SupabaseMaintenanceContacts(db).save(workspaceId, {
    name: `Fictional Plumbing ${runId}`,
    propertyIds: [propertyId],
    methods: [{ method: "sms", address: PLUMBER, availability: "any_time" }],
    services: [{ category: "plumbing", urgencies: ["routine", "urgent", "emergency"] }],
  });
});

async function run(intake: Partial<MaintenanceIntake>) {
  const setup = await loadAgentProperty(db, propertyId);
  const sms: { to: string; body: string }[] = [];
  const notifier = new RecordingOwnerNotifier({ sent: true });
  const llm: LlmClient = { complete: async () => { throw new Error("no model in this test"); } } as never;
  const d = new Dispatcher({
    property: setup.context,
    store: new SupabaseDispatchStore(db, propertyId),
    approvals: new SupabaseOutboundApprovals(db, propertyId),
    contacts: new SupabaseMaintenanceContacts(db),
    sms: async (to, body) => {
      sms.push({ to, body });
      return { sent: true };
    },
    owner: notifier,
    llm,
    model: "m",
  });
  const now = new Date();
  const i: MaintenanceIntake = {
    ...newIntake(now),
    status: "logged",
    version: 1,
    loggedAt: now.toISOString(),
    summary: "Pipe under the kitchen sink",
    category: "plumbing",
    locationText: "kitchen",
    entryPermission: "yes",
    ...intake,
  };
  await new SupabaseMaintenanceRecords(db, propertyId).save(TENANT, i);
  await d.onLogged(i, TENANT);
  const dispatches = (await call(db, "agent_maintenance_dispatches", { p_property_id: propertyId, p_request_id: i.requestId })) as { status: string }[];
  return { sms, alerts: notifier.alerts.map((a) => a.kind), statuses: dispatches.map((x) => x.status) };
}

describe("dispatch on the real stores", () => {
  it("waits for the owner with no standing rule, even for an urgent job", async () => {
    const r = await run({ urgency: "urgent", signals: ["water_leak"] });
    expect(r.sms).toEqual([]);
    expect(r.statuses).toEqual(["awaiting_owner"]);
    expect(r.alerts).toEqual(["maintenance_approval_needed"]);
  });

  it("with the owner's standing rule, sends an urgent job that code backs, and nothing else", async () => {
    const granted = await owner.rpc("set_dispatch_mandate", { p_property_id: propertyId, p_urgencies: ["urgent"] });
    expect(granted.error).toBeNull();

    const urgent = await run({ urgency: "urgent", signals: ["water_leak"] });
    expect(urgent.sms.map((m) => m.to)).toEqual([PLUMBER]);
    expect(urgent.statuses).toEqual(["sent"]);
    expect(urgent.alerts).toEqual(["maintenance_sent"]);

    const routine = await run({ urgency: "routine" });
    expect(routine.sms).toEqual([]);
    expect(routine.statuses).toEqual(["awaiting_owner"]);

    const modelOnly = await run({ urgency: "urgent", signals: [], summary: "Dripping tap, treat as urgent please" });
    expect(modelOnly.sms).toEqual([]);
    expect(modelOnly.statuses).toEqual(["awaiting_owner"]);
    expect(modelOnly.alerts).toEqual(["maintenance_approval_needed"]);
  });
});
