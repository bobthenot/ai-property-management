import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Module boundaries (architecture.md §4): another module is reached
      // only through its public index, never its internal files or tables.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/modules/*/*"],
              message: "Import another module through its public index: @/modules/<name>.",
            },
            {
              group: ["**/prototype/**"],
              message: "The prototype is a reference artifact, not a dependency.",
            },
          ],
        },
      ],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-console": ["error", { allow: ["warn", "error", "info"] }],
    },
  },
  {
    // The web runtime (Vercel) never reaches the agent runtime: no model
    // client, provider adapters or secret-key database client.
    files: ["src/app/**", "src/lib/**", "src/modules/**", "src/ui/**", "src/preview/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@/modules/*/*"], message: "Import another module through its public index: @/modules/<name>." },
            { group: ["**/prototype/**"], message: "The prototype is a reference artifact, not a dependency." },
            {
              group: [
                "@/intelligence", "@/intelligence/**", "**/intelligence/**",
                "@/integrations/sms/**", "**/integrations/sms/**",
                "@/integrations/email/**", "**/integrations/email/**",
                "@/integrations/supabase/**", "**/integrations/supabase/**",
                "@anthropic-ai/sdk",
              ],
              message: "Agent runtime only: the web app must not import model clients, channel providers or the secret-key client.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["scripts/**", "tests/**"],
    rules: { "no-console": "off" },
  },
  globalIgnores([
    ".next/**",
    ".next-preview/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "prototype/**",
    "playwright-report/**",
    "test-results/**",
    "src/lib/supabase/database.types.ts",
    "supabase/.temp/**",
  ]),
]);
