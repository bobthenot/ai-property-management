import { defineConfig, devices } from "@playwright/test";

/**
 * Preview-deployment regression (review item A). Serves the bundle built by
 * `npm run build:preview` exactly as a Vercel preview would run it: Vercel
 * metadata says "preview", APP_ENV=preview, and no Supabase variables. Empty
 * values are passed explicitly so a developer's .env.local cannot leak in
 * (Next.js never overrides variables that are already set).
 */
const port = 3100;

export default defineConfig({
  testDir: "tests/preview",
  workers: 1,
  timeout: 30_000,
  reporter: "list",
  use: { baseURL: `http://localhost:${port}`, trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx next start -p ${port}`,
    url: `http://localhost:${port}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NEXT_DIST_DIR: ".next-preview",
      APP_ENV: "preview",
      VERCEL: "1",
      VERCEL_ENV: "preview",
      APP_BASE_URL: "",
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
      SUPABASE_EXPECTED_PROJECT_REF: "",
    },
  },
});
