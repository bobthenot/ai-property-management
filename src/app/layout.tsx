import type { Metadata } from "next";
import { Nunito } from "next/font/google";
import type { ReactNode } from "react";

import { getAppConfig } from "@/lib/env";

import "./globals.css";

// Every response is rendered per request: authenticated data must never be
// served from a shared cache, and the strict CSP needs a per-request nonce.
export const dynamic = "force-dynamic";

// Self-hosted at build time by next/font, so the CSP's font-src 'self' holds.
const brandFont = Nunito({ subsets: ["latin"], weight: ["400", "600", "700", "800"], variable: "--font-brand", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Property OS", template: "%s · Property OS" },
  description: "The digital property: a shared, evidence-ready record of each property.",
  robots: { index: false, follow: false },
};

const ENV_LABELS: Record<string, string> = {
  local: "Local development",
  ci: "Continuous integration",
  preview: "Preview",
  staging: "Shared staging",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  let banner = "Configuration error";
  try {
    const config = getAppConfig();
    banner = `${ENV_LABELS[config.appEnv] ?? config.appEnv} · synthetic data only · no external messages, payments or dispatch`;
  } catch {
    // Pages surface the configuration error themselves.
  }
  return (
    <html lang="en" className={brandFont.variable}>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <div className="env-banner" role="note">
          {banner}
        </div>
        {children}
      </body>
    </html>
  );
}
