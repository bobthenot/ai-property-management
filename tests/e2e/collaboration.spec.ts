import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { admin, createTestUser, createWorkspace, grant, latestOtpCode, type TestUser } from "../support/local";

/**
 * Two-founder collaboration through the real application (brief §66, §69):
 * separate browser contexts and accounts, real one-time-code sign-in via the
 * local mail catcher, the production build, and the local Supabase stack.
 * All names are fictional.
 */

test.describe.configure({ mode: "serial" });

const DEV_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const T35_PROPERTY_ID = "00000000-0000-4000-8000-0000000000a1";

let founderA: TestUser;
let founderB: TestUser;
let outsider: TestUser;
let workspaceId: string;
let contextA: BrowserContext;
let contextB: BrowserContext;
let pageA: Page;
let pageB: Page;
let propertyUrl: string;
let propertyApi: string;

async function signIn(browser: Browser, user: TestUser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(user.email);
  const since = new Date();
  await page.getByRole("button", { name: "Email me a sign-in code" }).click();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  const code = await latestOtpCode(user.email, since);
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/workspaces");
  return { context, page };
}

test.beforeAll(async () => {
  [founderA, founderB, outsider] = await Promise.all([
    createTestUser("e2e-founder-a", false),
    createTestUser("e2e-founder-b", false),
    createTestUser("e2e-outsider", false),
  ]);
  const ws = await createWorkspace("E2E");
  workspaceId = ws.id;
  await grant(workspaceId, founderA, "owner", "Founder A (e2e)");
  await grant(workspaceId, founderB, "editor", "Founder B (e2e)");
  const other = await createWorkspace("E2E outsider");
  await grant(other.id, outsider, "owner", "Outsider (e2e)");
  // Read-only access to the seeded development workspace to check T35.
  await grant(DEV_WORKSPACE_ID, founderA, "viewer", "Founder A (e2e viewer)");
});

test.afterAll(async () => {
  await admin().rpc("admin_revoke_membership", { p_workspace_id: DEV_WORKSPACE_ID, p_user_id: founderA.id });
  await contextA?.close();
  await contextB?.close();
});

test("unauthenticated visitors are sent to sign-in and the API refuses them", async ({ page, request }) => {
  await page.goto("/workspaces");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const res = await request.get("/api/v1/workspaces");
  expect(res.status()).toBe(401);
  // Readiness proves Auth and the database (with the expected schema) answer, using public endpoints only.
  const ready = await request.get("/api/v1/ready");
  expect(ready.status()).toBe(200);
  expect(await ready.json()).toMatchObject({
    status: "ready",
    checks: { configuration: "ok", auth: "ok", database: "ok", schema: "ok" },
  });
  expect((await res.json()).error.code).toBe("unauthenticated");
});

test("founder A creates a co-living property with nested rooms and an asset", async ({ browser }) => {
  ({ context: contextA, page: pageA } = await signIn(browser, founderA));
  await pageA.getByRole("link", { name: /E2E .* \(synthetic\)/ }).first().click();
  await expect(pageA.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(pageA.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Tenancies" })).toBeVisible();
  await pageA.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Properties" }).click();
  await expect(pageA.getByRole("heading", { name: "Properties" })).toBeVisible();

  await pageA.getByRole("button", { name: "Add a property" }).click();
  await pageA.getByLabel("Name").fill("E2E co-living fixture (fictional)");
  await pageA.getByLabel("Jurisdiction").selectOption("ES-MD");
  await expect(pageA.getByText("Properties outside NSW are learning-only")).toBeVisible();
  await pageA.getByRole("button", { name: "Create property" }).click();
  await pageA.waitForURL(/\/properties\/[0-9a-f-]{36}$/);
  propertyUrl = new URL(pageA.url()).pathname;
  propertyApi = `/api/v1/workspaces/${workspaceId}${propertyUrl.replace(`/w/${workspaceId}`, "")}`;

  await expect(pageA.getByRole("heading", { name: "E2E co-living fixture (fictional)" })).toBeVisible();
  await expect(pageA.getByText("Learning only").first()).toBeVisible();
  await expect(pageA.getByText("Rooms and spaces not recorded yet")).toBeVisible();

  await pageA.getByRole("link", { name: "Spaces and rooms" }).click();
  await expect(pageA.getByText("No spaces recorded yet")).toBeVisible();

  // Validation error is shown, nothing is created.
  await pageA.getByRole("button", { name: "Add space" }).first().click();
  await pageA.getByRole("button", { name: "Add space" }).last().click();
  // Wait for the server's answer (the form is "Saving…" until then), not just any "Required" text.
  await expect(pageA.getByText("Please correct the highlighted fields.")).toBeVisible();
  await expect(pageA.getByText("Required", { exact: true })).toBeVisible();

  const addSpace = async (name: string, kind: string, access: string, parent?: string) => {
    await pageA.getByLabel("Name").fill(name);
    await pageA.getByLabel("Type").selectOption(kind);
    await pageA.getByLabel("Access", { exact: true }).selectOption(access);
    if (parent) await pageA.getByLabel("Located in").selectOption({ label: parent });
    await pageA.getByRole("button", { name: "Add space" }).last().click();
    await expect(pageA.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
  };
  await addSpace("Bedroom A", "bedroom", "private");
  await pageA.getByRole("button", { name: "Add space" }).first().click();
  await addSpace("Shared kitchen", "kitchen", "shared");
  // Nest a private bathroom inside Bedroom A from the bedroom's own panel.
  await pageA.getByRole("button", { name: /^Bedroom A/ }).click();
  await pageA.getByRole("button", { name: "Add a space inside" }).click();
  await expect(pageA.getByRole("heading", { name: "Add a space inside “Bedroom A”" })).toBeVisible();
  await expect(pageA.getByLabel("Located in")).toHaveValue(/[0-9a-f-]{36}/);
  await addSpace("Bathroom A", "bathroom", "private");

  // Bathroom A is nested under Bedroom A; the shared kitchen stays at the top level.
  const bedroomItem = pageA.locator("li", { has: pageA.getByRole("button", { name: /^Bedroom A/ }) });
  await expect(bedroomItem.getByRole("button", { name: /^Bathroom A/ })).toBeVisible();
  await expect(bedroomItem.getByRole("button", { name: /^Shared kitchen/ })).toHaveCount(0);

  await pageA.getByRole("link", { name: "Assets" }).click();
  await pageA.getByRole("button", { name: "Add asset" }).first().click();
  await pageA.getByLabel("Name").fill("Refrigerator");
  await pageA.getByLabel("Location").selectOption({ label: "Shared kitchen (Shared)" });
  await pageA.getByRole("button", { name: "Add asset" }).last().click();
  await expect(pageA.getByRole("cell", { name: /Refrigerator/ })).toBeVisible();
  await expect(pageA.getByRole("cell", { name: /Shared kitchen/ })).toBeVisible();
});

test("founder B sees A's records; B's edit reaches A; A's stale edit is reconciled explicitly", async ({ browser }) => {
  ({ context: contextB, page: pageB } = await signIn(browser, founderB));
  await pageB.goto(`${propertyUrl}/spaces`);
  await expect(pageB.getByRole("button", { name: /^Bedroom A/ })).toBeVisible();
  await expect(pageB.getByRole("button", { name: /^Shared kitchen/ })).toBeVisible();

  // A opens the kitchen for editing at version 1.
  await pageA.goto(`${propertyUrl}/spaces`);
  await pageA.getByRole("button", { name: /^Shared kitchen/ }).click();
  await pageA.getByRole("button", { name: "Edit" }).click();
  await expect(pageA.getByLabel("Name")).toHaveValue("Shared kitchen");

  // B renames it (version 1 -> 2).
  await pageB.getByRole("button", { name: /^Shared kitchen/ }).click();
  await pageB.getByRole("button", { name: "Edit" }).click();
  await pageB.getByLabel("Name").fill("Shared kitchen (ground floor)");
  await pageB.getByRole("button", { name: "Save" }).click();
  await expect(pageB.getByRole("heading", { name: "Shared kitchen (ground floor)" })).toBeVisible();

  // A's open form learns about the change from polling (no reload).
  await expect(pageA.getByText("Someone else saved this space while you were editing")).toBeVisible({ timeout: 20_000 });

  // A saves a stale edit: rejected, then reconciled by choice.
  await pageA.getByLabel("Description (optional)").fill("Fridge, oven and two hobs.");
  await pageA.getByRole("button", { name: "Save" }).click();
  await expect(pageA.getByText("This space was changed by someone else (now version 2).")).toBeVisible();
  await expect(pageA.getByRole("row", { name: /Name Shared kitchen Shared kitchen \(ground floor\)/ })).toBeVisible();
  await pageA.getByRole("button", { name: "Keep my edits on top of the latest" }).click();
  await expect(pageA.getByLabel("Name")).toHaveValue("Shared kitchen");
  await pageA.getByLabel("Name").fill("Shared kitchen (ground floor)");
  await pageA.getByRole("button", { name: "Save" }).click();
  await expect(pageA.getByRole("heading", { name: "Shared kitchen (ground floor)" })).toBeVisible();
  await expect(pageA.getByText("Fridge, oven and two hobs.")).toBeVisible();

  // B sees A's description after polling, without reloading.
  await expect(pageB.getByText("Fridge, oven and two hobs.")).toBeVisible({ timeout: 20_000 });

  // Both actors are attributed in the shared activity feed.
  await pageA.getByRole("link", { name: "Activity" }).click();
  const feed = pageA.getByRole("list", { name: "Property activity" });
  await expect(feed.getByText(/Founder B \(e2e\) updated the space “Shared kitchen \(ground floor\)”/).first()).toBeVisible();
  await expect(feed.getByText(/Founder A \(e2e\) added the space “Bathroom A”/)).toBeVisible();
  await expect(feed.getByText(/Founder A \(e2e\) recorded the asset “Refrigerator”/)).toBeVisible();
});

test("the API rejects stale versions and cross-origin mutations", async () => {
  const list = await pageA.request.get(`${propertyApi}/spaces`);
  expect(list.status()).toBe(200);
  expect(list.headers()["cache-control"]).toContain("no-store");
  const kitchen = ((await list.json()).spaces as { id: string; label: string; version: number }[]).find((s) =>
    s.label.startsWith("Shared kitchen"),
  )!;
  expect(kitchen.version).toBe(3);

  const stale = await pageA.request.patch(`${propertyApi}/spaces/${kitchen.id}`, {
    data: { expectedVersion: 1, label: "Stale API edit" },
  });
  expect(stale.status()).toBe(409);
  const body = await stale.json();
  expect(body.error).toMatchObject({ code: "version_conflict", details: { current_version: 3 } });
  expect(body.error.correlationId).toMatch(/[0-9a-f-]{36}/);

  const crossOrigin = await pageA.request.patch(`${propertyApi}/spaces/${kitchen.id}`, {
    data: { expectedVersion: 3, label: "Cross-site edit" },
    headers: { Origin: "https://attacker.example" },
  });
  expect(crossOrigin.status()).toBe(403);

  const invalid = await pageA.request.post(`${propertyApi}/spaces`, { data: { label: "", kind: "dungeon" } });
  expect(invalid.status()).toBe(422);
  expect(Object.keys((await invalid.json()).error.details.fields)).toEqual(expect.arrayContaining(["label", "kind"]));
});

test("an outsider cannot reach the property by URL or API", async ({ browser }) => {
  const { context, page } = await signIn(browser, outsider);
  await page.goto(propertyUrl);
  await expect(page.getByText("This page does not exist, or you do not have access to it.")).toBeVisible();
  await expect(page.getByText("E2E co-living fixture")).toHaveCount(0);
  expect((await page.request.get(propertyApi)).status()).toBe(404);
  expect((await page.request.get(`${propertyApi}/spaces`)).status()).toBe(404);
  expect(
    (await page.request.post(`${propertyApi}/spaces`, { data: { label: "Intruder", kind: "bedroom" } })).status(),
  ).toBe(404);
  const ctx = await page.request.get(`${propertyApi}/context`);
  expect(ctx.status()).toBe(404);
  // Portable export and import dry run are scoped like every other route.
  expect((await page.request.get(`${propertyApi}/export`)).status()).toBe(404);
  expect((await page.request.post(`/api/v1/workspaces/${workspaceId}/property-imports/dry-run`, { data: { file: {} } })).status()).toBe(404);
  await context.close();
});

test("revoking founder B ends access on the next request", async () => {
  await admin().rpc("admin_revoke_membership", { p_workspace_id: workspaceId, p_user_id: founderB.id });
  await pageB.goto(propertyUrl);
  await expect(pageB.getByText("This page does not exist, or you do not have access to it.")).toBeVisible();
  expect((await pageB.request.get(`${propertyApi}/spaces`)).status()).toBe(404);
});

test("T35 is an empty, labelled learning property", async () => {
  await pageA.goto(`/w/${DEV_WORKSPACE_ID}/properties/${T35_PROPERTY_ID}`);
  await expect(pageA.getByRole("heading", { name: "T35", exact: true })).toBeVisible();
  await expect(pageA.getByText("ES-MD").first()).toBeVisible();
  await expect(pageA.getByText("Learning only").first()).toBeVisible();
  await expect(pageA.getByText("EUR", { exact: true })).toBeVisible();
  await expect(pageA.getByText("Europe/Madrid", { exact: true })).toBeVisible();
  await expect(pageA.getByText("Rooms and spaces not recorded yet")).toBeVisible();
  await expect(pageA.getByText("Assets not recorded yet")).toBeVisible();
  // Founder A is only a viewer here: no editing controls.
  await expect(pageA.getByRole("button", { name: "Edit details" })).toHaveCount(0);
  await pageA.getByRole("link", { name: "Occupancy" }).click();
  await expect(pageA.getByText("Not available yet — planned for milestone M2")).toBeVisible();
});

test("a member exports the property and dry-runs an import that writes nothing", async () => {
  const exported = await pageA.request.get(`${propertyApi}/export`);
  expect(exported.status()).toBe(200);
  const doc = await exported.json();
  expect(doc).toMatchObject({ format: "property-os.portable-property", formatVersion: 1, dataClassification: "synthetic" });
  expect(doc.spaces.length).toBeGreaterThan(0);
  const text = JSON.stringify(doc);
  expect(text).not.toContain(founderA.id);
  expect(text).not.toContain(workspaceId);

  const before = (await (await pageA.request.get(`/api/v1/workspaces/${workspaceId}/properties`)).json()).properties.length;
  const dryRun = await pageA.request.post(`/api/v1/workspaces/${workspaceId}/property-imports/dry-run`, { data: { file: doc } });
  expect(dryRun.status()).toBe(200);
  const result = await dryRun.json();
  expect(result).toMatchObject({ dryRun: true, applied: false, plan: { ok: true } });
  expect(result.plan.issues.map((i: { code: string }) => i.code)).toContain("possible_duplicate_property");
  expect(result.plan.counts.spaces).toBe(doc.spaces.length);
  const after = (await (await pageA.request.get(`/api/v1/workspaces/${workspaceId}/properties`)).json()).properties.length;
  expect(after).toBe(before);

  const crossOrigin = await pageA.request.post(`/api/v1/workspaces/${workspaceId}/property-imports/dry-run`, { data: { file: doc }, headers: { Origin: "https://attacker.example" } });
  expect(crossOrigin.status()).toBe(403);
});
