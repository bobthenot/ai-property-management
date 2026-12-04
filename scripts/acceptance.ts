/**
 * Integrated owner acceptance (Phase 2 brief, section 3), against the LOCAL
 * stack only:
 *
 *   npm run build && npm run test:acceptance
 *
 * 1. starts the production app; 2. runs phase 1 (steps 1-17);
 * 3. stops the app and restarts the database API container (fresh
 *    database clients); 4. starts the app again; 5. runs phase 2 (18-22).
 * Honours SUPABASE_WORKDIR (a separate, disposable stack) and E2E_PORT.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { readLocalStack } from "./lib/local-stack";

const port = Number(process.env.E2E_PORT ?? 3300);
const baseURL = `http://localhost:${port}`;
readLocalStack(); // refuses a non-loopback stack
const configPath = join(process.env.SUPABASE_WORKDIR ?? ".", "supabase", "config.jsonc");
const projectId = /"project_id":\s*"([^"]+)"/.exec(readFileSync(configPath, "utf8"))?.[1] ?? "property-os";

// The scenario restarts the stack's API container and drains its extraction
// queue: only on an explicitly chosen stack.
if (!process.env.SUPABASE_WORKDIR && process.env.ACCEPTANCE_ALLOW_DEFAULT_STACK !== "1") {
  throw new Error("Set SUPABASE_WORKDIR to a disposable stack (or ACCEPTANCE_ALLOW_DEFAULT_STACK=1 if the repository stack is disposable).");
}

const healthy = () => fetch(`${baseURL}/api/v1/health`).then((r) => r.ok).catch(() => false);

async function startApp(): Promise<ChildProcess> {
  if (await healthy()) throw new Error(`Port ${port} is already serving something; stop it first.`);
  // Spawn next directly in its own process group, so stopping it stops everything it started.
  const child = spawn(join("node_modules", ".bin", "next"), ["start", "-p", String(port)], { stdio: ["ignore", "inherit", "inherit"], env: process.env, detached: true });
  for (let i = 0; i < 60; i += 1) {
    if (await healthy()) return child;
    await new Promise((r) => setTimeout(r, 1000));
  }
  await stopApp(child);
  throw new Error("The app did not start.");
}

async function stopApp(child: ChildProcess) {
  if (child.pid) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  for (let i = 0; i < 20 && (await healthy()); i += 1) await new Promise((r) => setTimeout(r, 500));
  if (await healthy()) throw new Error(`The app on port ${port} did not stop.`);
}

function phase(file: string) {
  execFileSync("npx", ["playwright", "test", "-c", "playwright.acceptance.config.ts", file], { stdio: "inherit", env: { ...process.env, E2E_BASE_URL: baseURL } });
}

async function main() {
  let app = await startApp();
  try {
    phase("tests/acceptance/phase-1.spec.ts");
  } finally {
    await stopApp(app);
  }
  console.info(`Restarting the app and supabase_rest_${projectId} (database clients)…`);
  execFileSync("docker", ["restart", `supabase_rest_${projectId}`], { stdio: "inherit" });
  await new Promise((r) => setTimeout(r, 3000));
  app = await startApp();
  try {
    phase("tests/acceptance/phase-2.spec.ts");
  } finally {
    await stopApp(app);
  }
  console.info("Acceptance scenario passed.");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
