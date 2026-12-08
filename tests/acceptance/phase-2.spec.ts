import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { tenancyFinance } from "../../src/modules/money";
import { signInBrowser } from "../support/browser";
import { signIn, type TestUser } from "../support/local";

/**
 * Integrated owner acceptance, phase 2 (steps 18-22), after the app server
 * and the database API were restarted (scripts/acceptance.ts): records and
 * calculations persist, both founders see the same records, and another
 * workspace's member is refused.
 */

const state = JSON.parse(readFileSync("acceptance-results/acceptance-state.json", "utf8")) as {
  workspaceId: string; tenancyId: string; caseId: string; propertyId: string; expectedArrears: number; received: number;
  founderA: TestUser; founderB: TestUser; outsider: TestUser;
};
const money = (minor: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(minor / 100);

test("phase 2: after a restart, both founders see the same persisted records; outsiders are refused", async ({ browser }) => {
  // 18-19. Fresh sign-in after the restart: records and calculations persist.
  const apiA = await signIn(state.founderA);
  const fA = await tenancyFinance(apiA, state.workspaceId, state.tenancyId);
  expect(fA.balance).toMatchObject({ arrearsMinor: state.expectedArrears, receivedMinor: state.received });
  const a = await signInBrowser(browser, state.founderA);
  await a.page.goto(`/w/${state.workspaceId}/tenancies/${state.tenancyId}`);
  await expect(a.page.getByText("Riley Chen (fictional)").first()).toBeVisible();
  await a.page.goto(`/w/${state.workspaceId}/maintenance/${state.caseId}`);
  await expect(a.page.getByText(/completed \d{1,2} [A-Z][a-z]{2} \d{4}/)).toBeVisible();

  // 20-21. The second founder sees the same records and the same figures.
  const apiB = await signIn(state.founderB);
  const fB = await tenancyFinance(apiB, state.workspaceId, state.tenancyId);
  expect(fB.balance).toEqual(fA.balance);
  const b = await signInBrowser(browser, state.founderB);
  await b.page.goto(`/w/${state.workspaceId}/finances`);
  await expect(b.page.getByRole("cell", { name: money(state.expectedArrears) }).first()).toBeVisible();
  await b.page.goto(`/w/${state.workspaceId}/tenancies/${state.tenancyId}`);
  await expect(b.page.getByText("Sam Okafor (fictional)").first()).toBeVisible();
  // Founder B (an editor) sees the same case, already approved and completed by founder A.
  await b.page.goto(`/w/${state.workspaceId}/maintenance/${state.caseId}`);
  await expect(b.page.getByText("Dishwasher leaking onto the kitchen floor").first()).toBeVisible();
  await expect(b.page.getByRole("button", { name: "Approve spending" })).toHaveCount(0);
  await b.page.screenshot({ path: "acceptance-results/acceptance-founder-b-case.png", fullPage: true });

  // 22. Unauthorised workspace access fails.
  const x = await signInBrowser(browser, state.outsider);
  await x.page.goto(`/w/${state.workspaceId}/tenancies/${state.tenancyId}`);
  await expect(x.page.getByText("This page does not exist, or you do not have access to it.")).toBeVisible();
  for (const url of [
    `/api/v1/workspaces/${state.workspaceId}/lease-versions/00000000-0000-4000-8000-000000000000/activation`,
    `/api/v1/workspaces/${state.workspaceId}/properties/${state.propertyId}`,
  ]) {
    expect((await x.page.request.get(url)).status()).toBe(404);
  }
  const post = await x.page.request.post(`/api/v1/workspaces/${state.workspaceId}/tenancies/${state.tenancyId}/payments`, { data: { receivedOn: "2026-12-01", amountMinor: 100 } });
  expect(post.status()).toBe(404);
  const apiX = await signIn(state.outsider);
  expect((await apiX.from("payments_received").select("id").eq("tenancy_id", state.tenancyId)).data).toEqual([]);
});
