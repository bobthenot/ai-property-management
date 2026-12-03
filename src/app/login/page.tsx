import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getAppConfig } from "@/lib/env";
import { createRequestClient, getSessionUser } from "@/lib/supabase/server";
import { Card, Notice } from "@/ui/primitives";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const config = getAppConfig();
  if (config.status !== "ready") redirect("/");
  const user = await getSessionUser(await createRequestClient());
  if (user) redirect("/workspaces");

  return (
    <main id="main" className="auth-shell">
      <div className="auth-card stack">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" /> Property OS
        </div>
        <Card title="Sign in">
          <p className="muted">Access is by invitation. Each person uses their own account.</p>
          {(await searchParams).error === "link" && (
            <Notice tone="info">This sign-in link could not be used. Request a new link and open it in the same browser.</Notice>
          )}
          <LoginForm hostedLink={config.appEnv === "staging"} />
        </Card>
        <Notice tone="neutral">
          <p className="faint">
            This environment holds synthetic data only. Do not enter real tenant information or upload real documents.
          </p>
        </Notice>
      </div>
    </main>
  );
}
