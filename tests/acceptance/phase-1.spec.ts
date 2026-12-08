import { mkdirSync, writeFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { executeApprovedActions, fakeSender } from "../../src/intelligence/action-executor";
import { FAKE_LEASE_MODEL, fakeLeaseModel } from "../../src/intelligence/fake-lease-model";
import { processNextLeaseExtraction } from "../../src/intelligence/lease-intake-worker";
import { SupabaseMaintenanceContacts } from "../../src/intelligence/maintenance/contacts";
import { SupabaseOutboundApprovals } from "../../src/intelligence/outbound-approvals";
import { call } from "../../src/integrations/supabase/agent-db";
import { tenancyFinance } from "../../src/modules/money";
import { NSW_LEASE_TEXT } from "../../src/modules/records/tenancy/fixtures";
import { signInBrowser } from "../support/browser";
import { admin, createTestUser, createWorkspace, grant, runId, signIn } from "../support/local";

/**
 * Integrated owner acceptance, phase 1 (steps 1-17), through the real
 * application and database: sign in, upload a synthetic NSW agreement, read
 * it with the controlled fake reader, review against the source, create a
 * minimal property, activate, check people and versions, the rent schedule,
 * import payments, reconcile, receive a maintenance request, open a case,
 * find contractors, approve a message and spending, track the repair, and
 * check the owner's required actions. Phase 2 runs after a restart.
 */

test.describe.configure({ mode: "serial" });
export const STATE_FILE = "acceptance-results/acceptance-state.json";

const worker = async () => {
  for (;;) if ((await processNextLeaseExtraction({ db: admin(), llm: fakeLeaseModel(), model: FAKE_LEASE_MODEL })).status === "idle") return;
};
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

test("phase 1: from an agreement to the owner's required actions", async ({ browser }) => {
  const [founderA, founderB, outsider] = await Promise.all([createTestUser("acc-founder-a"), createTestUser("acc-founder-b"), createTestUser("acc-outsider")]);
  const ws = await createWorkspace("Acceptance");
  await grant(ws.id, founderA, "owner", "Founder A (acceptance)");
  await grant(ws.id, founderB, "editor", "Founder B (acceptance)");
  const other = await createWorkspace("Acceptance outsider");
  await grant(other.id, outsider, "owner", "Outsider (acceptance)");
  const apiA = await signIn(founderA);
  await worker(); // nothing queued from other runs is left for this test to pick up

  mkdirSync("acceptance-results", { recursive: true });
  // 1. Sign in as a founder.
  const { page } = await signInBrowser(browser, founderA);
  const confirmStep = () => page.locator(".command").getByRole("button", { name: "Confirm", exact: true }).click();
  await page.goto(`/w/${ws.id}`);
  await expect(page.getByText("Start with a tenancy agreement")).toBeVisible();

  // 2. Upload a synthetic NSW agreement (document first: a new property).
  await page.getByRole("link", { name: "Add a tenancy from its agreement" }).click();
  await page.getByLabel("A new property (set up from the agreement)").check();
  await page.getByLabel("Where is it?").selectOption("AU-NSW");
  await page.getByRole("button", { name: "Continue to upload" }).click();
  await page.waitForURL(/\/tenancies\/intake\/[0-9a-f-]{36}$/);
  const intakeUrl = new URL(page.url()).pathname;
  await page.getByLabel("Lease file").setInputFiles({ name: "synthetic-nsw-agreement.txt", mimeType: "text/plain", buffer: Buffer.from(NSW_LEASE_TEXT) });
  await page.getByRole("button", { name: "Upload lease" }).click();
  await expect(page.getByText("Draft · not in force")).toBeVisible();

  // 3. The extraction worker runs with the controlled fake reader.
  await worker();
  await page.reload();
  await expect(page.getByText("Checked", { exact: true })).toBeVisible();

  // 4. Review the extracted terms against the source passages.
  const termRow = (label: string) => page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
  await expect(termRow("Rent")).toContainText("rent is $650.00 per week");
  for (const label of ["Tenants", "Landlord", "Premises", "Lease type", "Start date", "End date", "Rent", "Rent period", "Rent due", "Security deposit"]) {
    const row = termRow(label);
    await row.getByRole("button", { name: "Confirm" }).click();
    await expect(row.getByText("Confirmed", { exact: true })).toBeVisible();
  }

  // 5. Create the minimal property from the agreement's premises.
  await page.reload();
  await page.getByRole("button", { name: "Use this address" }).click();
  await expect(page.getByText("14 Example Lane, Sampleton NSW 2999").first()).toBeVisible();

  // 6. Confirm and activate.
  await expect(page.getByText("All essential terms are confirmed.")).toBeVisible();
  await page.getByRole("button", { name: "Activate: whole property" }).click();
  await confirmStep();
  await expect(page.getByText("The tenancy is active")).toBeVisible();
  await page.getByRole("link", { name: "Open the tenancy" }).click();
  await page.waitForURL(/\/tenancies\/[0-9a-f-]{36}$/);
  const tenancyId = new URL(page.url()).pathname.split("/").at(-1)!;

  // 7. Persistent participants and agreement versions.
  await expect(page.getByText("Riley Chen (fictional)").first()).toBeVisible();
  await expect(page.getByText("Sam Okafor (fictional)").first()).toBeVisible();
  await expect(page.getByText("Leaseholder")).toBeVisible();
  await expect(page.getByRole("cell", { name: "In force" })).toBeVisible();
  await page.screenshot({ path: "acceptance-results/acceptance-tenancy.png", fullPage: true });

  // 8. The rent schedule from the confirmed terms.
  const f0 = await tenancyFinance(apiA, ws.id, tenancyId);
  expect(f0.charges[0]).toMatchObject({ periodStart: "2026-02-01", dueOn: "2026-02-01", prorated: true, amount: { amountMinor: 9286, currency: "AUD" } });
  expect(f0.charges.slice(1).every((c) => c.amount.amountMinor === 65000 && new Date(`${c.dueOn}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
  expect(f0.balance).toMatchObject({ receivedMinor: 0, paidTo: null });

  // 9. Import synthetic payments: every period paid, except one short payment; a repeated row; a bank fee.
  const past = f0.charges.filter((c) => c.dueOn < f0.asOf);
  const shortOne = past.at(-1)!;
  const rows = f0.charges.map((c) => `${dmy(c.dueOn)},RENT 14 EXAMPLE LN,${c === shortOne ? "400.00" : (c.amount.amountMinor / 100).toFixed(2)}`);
  rows.push(`${dmy(shortOne.dueOn)},RENT 14 EXAMPLE LN,400.00`, `${dmy(shortOne.dueOn)},ACCOUNT FEE,-2.50`);
  const csv = ["Date,Description,Amount", ...rows].join("\n");
  await page.goto(`/w/${ws.id}/finances/${tenancyId}`);
  await page.getByLabel("Bank or ledger export (CSV)").setInputFiles({ name: "synthetic-bank.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByText("possible duplicate")).toBeVisible();
  await page.getByLabel("Skip (already recorded)").check();
  await page.getByRole("button", { name: /^Record \d+ payments$/ }).click();
  await expect(page.getByText(`Recorded ${f0.charges.length} payments; skipped 1.`)).toBeVisible();

  // 10-11. Reconciliation, arrears, credits and income reporting.
  const f1 = await tenancyFinance(apiA, ws.id, tenancyId);
  const expectedArrears = shortOne.amount.amountMinor - 40000;
  expect(f1.balance).toMatchObject({ arrearsMinor: expectedArrears, creditMinor: 0 });
  expect(f1.balance!.receivedMinor).toBe(f0.charges.reduce((s, c) => s + c.amount.amountMinor, 0) - expectedArrears);
  await page.reload();
  await expect(page.getByText("Part paid, overdue")).toBeVisible();
  await page.goto(`/w/${ws.id}/finances`);
  await expect(page.getByRole("cell", { name: new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(expectedArrears / 100) }).first()).toBeVisible();

  // 12. A simulated tenant maintenance request (as the channel's intake agent records it).
  const { data: tenancyRow } = await apiA.from("tenancies").select("property_id").eq("id", tenancyId).single();
  const propertyId = tenancyRow!.property_id;
  const requestId = crypto.randomUUID();
  const t = new Date().toISOString();
  await call(admin() as never, "agent_save_maintenance_request", {
    p_property_id: propertyId, p_contact: "+61400000099",
    p_request: { requestId, status: "logged", version: 1, category: "appliance", urgency: "routine", summary: "Dishwasher leaking onto the kitchen floor", language: "en", spaceIds: [], assetIds: [], openedAt: t, updatedAt: t, loggedAt: t },
  } as never);
  await new SupabaseMaintenanceContacts(admin() as never).save(ws.id, {
    name: `Fictional Appliance Repairs ${runId}`, propertyIds: [propertyId],
    methods: [{ method: "sms", address: "+61400000142", availability: "any_time" }],
    services: [{ category: "appliance", urgencies: ["routine", "urgent"] }],
  });

  // 13. Create the operational case.
  await page.goto(`/w/${ws.id}/maintenance`);
  await expect(page.getByText("Dishwasher leaking onto the kitchen floor")).toBeVisible();
  await page.getByRole("listitem").filter({ hasText: "Dishwasher leaking onto the kitchen floor" }).getByRole("button", { name: "Open a case" }).click();
  await page.getByRole("link", { name: "Dishwasher leaking onto the kitchen floor" }).click();
  await page.waitForURL(/\/maintenance\/[0-9a-f-]{36}$/);
  const caseId = new URL(page.url()).pathname.split("/").at(-1)!;
  await expect(page.getByText("the whole home")).toBeVisible();

  // 14. Identify appropriate contractors.
  await expect(page.getByText(`Fictional Appliance Repairs ${runId}`).first()).toBeVisible();

  // 15. Review and approve a simulated action; the shared executor sends it once, with the fake provider.
  await page.getByText(`Ask Fictional Appliance Repairs ${runId} to take it`).click();
  await page.getByRole("button", { name: "Prepare the message for approval" }).click();
  await expect(page.getByText("awaiting approval").first()).toBeVisible();
  const sink = fakeSender();
  const approvals = new SupabaseOutboundApprovals(admin() as never, propertyId);
  expect((await executeApprovedActions({ approvals, send: sink, provider: "fake" })).confirmed).toEqual([]);
  await page.getByRole("button", { name: "Approve and send" }).click();
  await confirmStep();
  await expect(page.getByText("approved", { exact: true }).first()).toBeVisible();
  expect((await executeApprovedActions({ approvals, send: sink, provider: "fake" })).confirmed).toHaveLength(1);
  expect(sink.sink).toHaveLength(1);
  await page.reload();
  await expect(page.getByText("confirmed", { exact: true }).first()).toBeVisible();

  // 16. Track repair status and expense proposals.
  await page.getByRole("button", { name: "Mark triaged" }).click();
  await expect(page.getByText("triaged").first()).toBeVisible();
  await page.getByText("Record a quote").click();
  await page.getByLabel("Amount (AUD)").fill("180.00");
  await page.getByLabel("Work quoted").fill("Replace the inlet hose");
  await page.getByRole("button", { name: "Record quote" }).click();
  await page.getByRole("button", { name: "Approve spending" }).click();
  await confirmStep();
  await expect(page.getByText("Expense: $180.00")).toBeVisible();
  await expect(page.getByText(/estimated/).first()).toBeVisible();
  await page.getByRole("button", { name: "Mark completed" }).click();
  await expect(page.getByText(/completed \d{1,2} [A-Z][a-z]{2} \d{4}/)).toBeVisible();

  // 17. The owner's required-actions dashboard.
  await page.goto(`/w/${ws.id}`);
  const actions = page.locator("#required-actions");
  await expect(actions.getByText(/rent outstanding/)).toBeVisible();
  await expect(actions.getByText(/Fixed term ends in \d+ days/)).toBeVisible();
  await expect(actions.getByText(/no lodgement is recorded/)).toBeVisible();
  await page.screenshot({ path: "acceptance-results/acceptance-overview.png", fullPage: true });

  // 17a. Renew the agreement: a new version starts when the current one ends; the history is kept.
  await page.goto(`/w/${ws.id}/tenancies/${tenancyId}`);
  await page.getByRole("button", { name: "Start an amendment or renewal" }).click();
  await page.waitForURL(/\/tenancies\/intake\/[0-9a-f-]{36}$/);
  const renewal = NSW_LEASE_TEXT.replace("starting on 2026-02-01 and ending on 2027-01-31", "starting on 2027-02-01 and ending on 2028-01-31").replace("$650.00 per week", "$680.00 per week");
  await page.getByLabel("Lease file").setInputFiles({ name: "synthetic-nsw-renewal.txt", mimeType: "text/plain", buffer: Buffer.from(renewal) });
  await page.getByRole("button", { name: "Upload lease" }).click();
  await expect(page.getByText("Draft · not in force")).toBeVisible();
  await worker();
  await page.reload();
  await expect(termRow("Rent")).toContainText("rent is $680.00 per week");
  for (const label of ["Tenants", "Landlord", "Premises", "Lease type", "Start date", "End date", "Rent", "Rent period", "Rent due", "Security deposit"]) {
    const row = termRow(label);
    await row.getByRole("button", { name: "Confirm" }).click();
    await expect(row.getByText("Confirmed", { exact: true })).toBeVisible();
  }
  await page.reload();
  await expect(page.getByText("All essential terms are confirmed.")).toBeVisible();
  await page.getByRole("button", { name: "Accept the amendment" }).click();
  await confirmStep();
  await expect(page.getByText("The tenancy is active")).toBeVisible();
  await page.goto(`/w/${ws.id}/tenancies/${tenancyId}`);
  const versions = page.locator("table").filter({ hasText: "Version" });
  await expect(versions.getByRole("row")).toHaveCount(3); // header + two versions
  await expect(versions.getByRole("row").filter({ hasText: "synthetic-nsw-renewal.txt" })).toContainText("2028-01-31");
  await expect(versions.getByRole("row").filter({ hasText: "synthetic-nsw-agreement.txt" })).toContainText("2027-01-31");
  await expect(page.getByText(/Renewed: the new agreement \(version 2\) starts on 2027-02-01/)).toBeVisible();
  await expect(page.getByText(/Decide whether to renew/)).toHaveCount(0);
  // Rent changes only from the renewal's start; nothing already due changes.
  const f2 = await tenancyFinance(apiA, ws.id, tenancyId);
  expect(f2.balance).toMatchObject({ arrearsMinor: expectedArrears });
  expect(f2.scheduled.filter((c) => c.dueOn >= "2027-02-01").every((c) => c.amount.amountMinor === 68000)).toBe(true);

  mkdirSync("acceptance-results", { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify({ workspaceId: ws.id, tenancyId, caseId, propertyId, intakeUrl, expectedArrears, received: f1.balance!.receivedMinor, founderA, founderB, outsider }, null, 2));
});
