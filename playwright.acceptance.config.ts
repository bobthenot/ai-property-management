import { defineConfig, devices } from "@playwright/test";

/**
 * The integrated owner acceptance scenario (Phase 2), run by
 * `npm run test:acceptance` (scripts/acceptance.ts), which starts the app,
 * runs phase 1, restarts the app and the database API, then runs phase 2.
 * Against a LOCAL stack only; synthetic data only.
 */
export default defineConfig({
  testDir: "tests/acceptance",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: "list",
  use: { baseURL: process.env.E2E_BASE_URL, trace: "off", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
