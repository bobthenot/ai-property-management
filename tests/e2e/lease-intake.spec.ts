import { expect, test, type Page } from "@playwright/test";

import { processNextLeaseExtraction } from "../../src/intelligence/lease-intake-worker";
import { LEASE, fakeLlm } from "../support/fake-lease";
import { admin, createTestUser, createWorkspace, grant, latestOtpCode, type TestUser } from "../support/local";

/**
 * Owner flow for M3 lease intake: upload a synthetic lease in the browser,
 * the worker reads it (fake model), the owner confirms and corrects values
 * beside their source. Synthetic text only.
 */

let owner: TestUser;
let page: Page;

test.beforeAll(async ({ browser }) => {
  owner = await createTestUser("e2e-lease-owner", false);
  const ws = await createWorkspace("E2E lease");
  await grant(ws.id, owner, "owner", "Lease owner (e2e)");
  const context = await browser.newContext();
  page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(owner.email);
  const since = new Date();
  await page.getByRole("button", { name: "Email me a sign-in code" }).click();
  await page.getByLabel("6-digit code").fill(await latestOtpCode(owner.email, since));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/workspaces");
  // Drain runs from other suites so this file's upload is next.
  while ((await processNextLeaseExtraction({ db: admin(), llm: fakeLlm(), model: "fake" })).status !== "idle");
});

test("an owner uploads a lease, the values are read with their source, and the owner confirms and corrects them", async () => {
  await page.getByRole("link", { name: /E2E lease .* \(synthetic\)/ }).first().click();
  // The workspace opens on Overview; properties are one click away.
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Properties" }).click();
  await page.getByRole("button", { name: "Add a property" }).click();
  await page.getByLabel("Name").fill("E2E lease fixture (fictional)");
  await page.getByLabel("Jurisdiction").selectOption("ES-MD");
  await page.getByRole("button", { name: "Create property" }).click();
  await page.waitForURL(/\/properties\/[0-9a-f-]{36}$/);

  await page.getByRole("navigation", { name: "Property sections" }).getByRole("link", { name: "Documents" }).click();
  await expect(page.getByText("Real document intake is disabled")).toBeVisible();
  // The bytes go straight to Supabase Storage with a signed URL; the app only sees JSON.
  const appBodies: number[] = [];
  const storagePuts: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname.includes("/documents/")) appBodies.push(req.postDataBuffer()?.length ?? 0);
    if (req.method() === "PUT" && url.pathname.includes("/storage/v1/object/upload/sign/")) storagePuts.push(url.pathname);
  });
  await page.getByLabel("Lease file").setInputFiles({ name: "synthetic-lease.txt", mimeType: "text/plain", buffer: Buffer.from(LEASE) });
  await page.getByLabel("Name for this tenancy (optional)").fill("Unit 3, 2026");
  await page.getByRole("button", { name: "Upload lease" }).click();
  await expect(page.getByText("Uploaded. It is a draft: it will be checked and read next")).toBeVisible();
  expect(storagePuts).toHaveLength(1);
  expect(storagePuts[0]).toMatch(/\/property-documents\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/original$/);
  expect(Math.max(...appBodies)).toBeLessThan(1024);
  await expect(page.getByText("Checking file")).toBeVisible();
  await expect(page.getByText("Waiting to be read")).toBeVisible();

  const out = await processNextLeaseExtraction({ db: admin(), llm: fakeLlm(), model: "fake" });
  expect(out.status).toBe("succeeded");
  await page.reload();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Read: values ready for your review" }).click();

  const rent = page.getByRole("row", { name: /^Rent EUR/ });
  await expect(rent).toContainText("EUR 2,400.00");
  await expect(rent).toContainText("Rent: $2,400 per month");
  await rent.getByRole("button", { name: "Confirm" }).click();
  await expect(rent.getByText("Confirmed")).toBeVisible();

  const deposit = page.getByRole("row", { name: /^Security deposit/ });
  await deposit.getByRole("button", { name: "Correct" }).click();
  await deposit.getByLabel("Security deposit").fill("2500");
  await deposit.getByRole("button", { name: "Save and confirm" }).click();
  await expect(deposit).toContainText("EUR 2,500.00");
  await expect(deposit.getByText("Confirmed")).toBeVisible();

  const agent = page.getByRole("row", { name: /^Managing agent/ });
  await expect(agent).toContainText("Left blank");
  await agent.getByRole("button", { name: "Not in the lease" }).click();
  await expect(agent.getByText("Confirmed not in the lease")).toBeVisible();

  await page.getByText(/Rent and payments \(1\)/).click();
  await page.getByRole("button", { name: "Confirm all 1 in this topic" }).click();
  await expect(page.getByText(/Rent and payments \(1\)$/)).toBeVisible();
  await page.screenshot({ path: "test-results/lease-review.png", fullPage: true });
});
