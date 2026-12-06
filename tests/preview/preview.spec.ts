import { expect, test } from "@playwright/test";

/**
 * A Vercel preview runs with APP_ENV=preview and no data backend: it must
 * explain itself, expose nothing, and never offer a sign-in.
 */

test("health reports a live preview with no backend", async ({ request }) => {
  const res = await request.get("/api/v1/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({
    appEnv: "preview",
    vercelEnv: "preview",
    backend: "not_configured",
    externalActions: "disabled",
  });
});

test("readiness is explicitly not ready", async ({ request }) => {
  const res = await request.get("/api/v1/ready");
  expect(res.status()).toBe(503);
  expect(await res.json()).toMatchObject({ status: "not_ready", checks: { configuration: "not_configured" } });
});

test("the API refuses every data request without contacting a database", async ({ request }) => {
  const id = "00000000-0000-4000-8000-000000000001";
  for (const res of [
    await request.get("/api/v1/workspaces"),
    await request.get(`/api/v1/workspaces/${id}/properties`),
    await request.post(`/api/v1/workspaces/${id}/properties`, { data: { label: "x" } }),
  ]) {
    expect(res.status()).toBe(503);
    expect((await res.json()).error.code).toBe("backend_unavailable");
  }
});

test("home explains the preview and sign-in is not offered", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("This deployment has no data backend")).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Preview");
  await page.goto("/login");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Email address")).toHaveCount(0);
});

test("protected routes lead to the explanation, not to data or a login form", async ({ page }) => {
  for (const path of ["/workspaces", "/w/00000000-0000-4000-8000-000000000001/properties"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("This deployment has no data backend")).toBeVisible();
  }
});

test("the CSP allows no Supabase host", async ({ request }) => {
  const res = await request.get("/");
  expect(res.headers()["content-security-policy"]).toContain("connect-src 'self';");
});

test("the hosted auth callback never exchanges a code in a preview", async ({ request }) => {
  const res = await request.get("/auth/callback?code=fixture", { maxRedirects: 0 });
  expect(res.status()).toBe(303);
  const location = res.headers()["location"];
  expect(location).toBeDefined();
  expect(new URL(location ?? "", res.url()).pathname).toBe("/");
  expect(res.headers()["cache-control"]).toContain("no-store");
});

test("the local review surface does not exist in a preview deployment", async ({ request }) => {
  expect((await request.get("/local-review/owner-journey")).status()).toBe(404);
});
