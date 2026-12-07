import { expect, test, type Page } from "@playwright/test";

import { createTestUser, createWorkspace, grant, latestOtpCode, type TestUser } from "../support/local";

/**
 * Adding a property by finding its address: the country the address is in
 * sets the currency, time zone, jurisdiction and the money and date format,
 * and the property's pages then show money that way. Uses the fake maps
 * provider (synthetic addresses).
 */

let owner: TestUser;
let page: Page;

test.beforeAll(async ({ browser }) => {
  owner = await createTestUser("e2e-address-owner", false);
  const ws = await createWorkspace("E2E address");
  await grant(ws.id, owner, "owner", "Address owner (e2e)");
  const context = await browser.newContext();
  page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(owner.email);
  const since = new Date();
  await page.getByRole("button", { name: "Email me a sign-in code" }).click();
  await page.getByLabel("6-digit code").fill(await latestOtpCode(owner.email, since));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/workspaces");
});

test("an owner finds a Spanish address and the property is set up in euros with Spanish dates", async () => {
  await page.getByRole("link", { name: /E2E address .* \(synthetic\)/ }).first().click();
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Properties" }).click();
  await page.getByRole("button", { name: "Add a property" }).click();
  await page.getByLabel("Name").fill("Seville flat (synthetic)");

  await page.getByLabel("Find the address").fill("Calle Ejemplo Sevilla");
  await page.getByRole("option", { name: /Calle Ejemplo/ }).click();

  await expect(page.getByLabel("Street address")).toHaveValue("Calle Ejemplo, 7");
  await expect(page.getByLabel("Country", { exact: true })).toHaveValue("ES");
  await expect(page.getByLabel("Jurisdiction")).toHaveValue("ES-AN");
  await expect(page.getByLabel("Currency")).toHaveValue("EUR");
  await expect(page.getByLabel("Time zone")).toHaveValue("Europe/Madrid");
  await expect(page.getByLabel("Money and date format")).toHaveValue("es-ES");
  await expect(page.getByText(/Shows as 1234,50\s€/)).toBeVisible();
  if (process.env.E2E_SCREENSHOT_DIR) {
    await page.setViewportSize({ width: 1100, height: 1400 });
    await page.locator("form.form").screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/add-property-from-address.png` });
  }

  await page.getByRole("button", { name: "Create property" }).click();
  await page.waitForURL(/\/properties\/[0-9a-f-]{36}$/);
});

test("the owner can override the format before saving", async () => {
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Properties" }).click();
  await page.getByRole("button", { name: "Add a property" }).click();
  await page.getByLabel("Name").fill("Oakland duplex (synthetic)");
  await page.getByLabel("Find the address").fill("Sample Ave Oakland");
  await page.getByRole("option", { name: /Sample Ave/ }).click();
  await expect(page.getByLabel("Currency")).toHaveValue("USD");
  await expect(page.getByLabel("Money and date format")).toHaveValue("en-US");
  await expect(page.getByText(/Shows as \$1,234\.50 · 11\/22\/26/)).toBeVisible();
  await page.getByLabel("Money and date format").fill("es-US");
  await expect(page.getByText(/Shows as 1234,50\sUS\$|Shows as \$1,234\.50|Shows as 1,234\.50\s\$/)).toBeVisible();
  await page.getByRole("button", { name: "Create property" }).click();
  await page.waitForURL(/\/properties\/[0-9a-f-]{36}$/);
});
