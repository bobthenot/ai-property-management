import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));

export default defineConfig({
  resolve: { alias: { "@": src } },
  test: {
    projects: [
      {
        resolve: { alias: { "@": src, "server-only": fileURLToPath(new URL("./tests/support/server-only-stub.ts", import.meta.url)) } },
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        // Runs against the local Supabase stack (npm run db:start, db:reset,
        // local:bootstrap). Real GoTrue users, real JWTs, real PostgREST.
        resolve: { alias: { "@": src, "server-only": fileURLToPath(new URL("./tests/support/server-only-stub.ts", import.meta.url)) } },
        test: {
          name: "security",
          include: ["tests/security/**/*.test.ts"],
          environment: "node",
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
