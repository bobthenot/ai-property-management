import { NextResponse } from "next/server";

import { ConfigurationError, getAppConfig } from "@/lib/env";

/**
 * Liveness and configuration health. Public, but reveals no secrets, user
 * data or project identifiers: only the environment label, data mode and
 * build revision, so a deployment can be checked against its release notes.
 */
export function GET() {
  const revision = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.APP_REVISION ?? "local").slice(0, 12);
  try {
    const config = getAppConfig();
    return NextResponse.json(
      {
        status: config.status === "ready" ? "ok" : "degraded",
        appEnv: config.appEnv,
        dataMode: "synthetic",
        backend: config.status === "ready" ? "configured" : "not_configured",
        externalActions: "disabled",
        // Vercel system metadata as seen by the server (null when not exposed or not on Vercel).
        vercelEnv: process.env.VERCEL_ENV ?? null,
        revision,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const reason = error instanceof ConfigurationError ? "configuration_error" : "error";
    return NextResponse.json({ status: "error", reason, revision }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
