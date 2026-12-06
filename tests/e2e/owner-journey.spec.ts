import { expect, test } from "@playwright/test";

/**
 * The first acceptance scenario through the local review surface (synthetic
 * data, nothing saved): upload → confirm terms → establish tenancy → rent
 * schedule → reconcile a payment → maintenance request → required actions.
 * Screenshots go to test-results/ for visual review.
 */
test("the owner journey runs end to end on synthetic data", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/local-review/owner-journey");
  await expect(page.getByText("Fixture-backed: this is not deployed functionality")).toBeVisible();

  // 1. Upload
  await page.getByRole("button", { name: "Use the synthetic NSW agreement" }).click();
  await expect(page.getByText("Proposal, not a record")).toBeVisible();
  await page.getByRole("button", { name: "Review what was found" }).click();

  // 2. Confirm terms: nothing is pre-confirmed; finishing is blocked until the essentials are settled.
  await expect(page.getByRole("button", { name: "Use these confirmed terms" })).toBeDisabled();
  await page.getByRole("button", { name: "Confirm all found terms" }).click();
  await page.screenshot({ path: "test-results/journey-2-review.png", fullPage: true });
  await page.getByRole("button", { name: "Use these confirmed terms" }).click();
  await expect(page.getByText("Terms confirmed by you")).toBeVisible();

  // 3. Establish
  await expect(page.locator("#step-3 strong")).toHaveText("Riley Chen (fictional) & Sam Okafor (fictional)");
  await expect(page.getByText(/Fixed term · ends 2027-01-31/)).toBeVisible();
  await page.getByRole("button", { name: "Generate the rent schedule" }).click();

  // 4. Schedule: nothing paid without payments.
  await expect(page.getByText("No payments are recorded yet, so nothing counts as paid.")).toBeVisible();
  await page.getByRole("button", { name: "Import a bank export" }).click();

  // 5. Reconcile
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText("possible duplicate")).toBeVisible();
  await expect(page.getByText("debit ignored")).toBeVisible();
  await page.getByRole("button", { name: /Record \d+ payments/ }).click();
  await expect(page.getByText("Paid to 2026-11-29")).toBeVisible();

  // 6. Maintenance
  await page.getByRole("button", { name: "Simulate an incoming message" }).click();
  await expect(page.getByText("Simulated", { exact: true })).toBeVisible();
  await expect(page.getByText(/the whole home/)).toBeVisible();
  await page.getByRole("button", { name: "See what needs me" }).click();

  // 7. Required actions
  const actions = page.locator("#required-actions");
  await expect(actions.getByText(/\$250\.00 rent outstanding/)).toBeVisible();
  await expect(actions.getByText(/Approve contacting Fictional Appliance Repairs\?/)).toBeVisible();
  await expect(actions.getByText(/no lodgement is recorded/)).toBeVisible();
  await page.screenshot({ path: "test-results/journey-7-actions.png", fullPage: true });
});
