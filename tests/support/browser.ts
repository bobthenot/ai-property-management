import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { latestOtpCode, type TestUser } from "./local";

/** Signs in through the real one-time-code flow (local mail catcher). */
export async function signInBrowser(browser: Browser, user: TestUser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(user.email);
  const since = new Date();
  await page.getByRole("button", { name: "Email me a sign-in code" }).click();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  await page.getByLabel("6-digit code").fill(await latestOtpCode(user.email, since));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/workspaces");
  return { context, page };
}
