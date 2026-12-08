import type { Metadata } from "next";

import { createAnonClient } from "@/lib/supabase/anon";
import { publicVacancy } from "@/modules/screening";
import { Card, Notice } from "@/ui/primitives";

import { CriteriaList, formatRent } from "../../a/[token]/parts";

export const metadata: Metadata = { title: "Apply", referrer: "no-referrer" };

const ERRORS: Record<string, string> = {
  vacancy_not_open: "This home is no longer taking applications.",
  vacancy_full: "This home has reached its limit of applications.",
  invalid: "Please check your name and give a phone number (with country code, like +34...) or an email.",
};

export default async function ApplyPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ e?: string }> }) {
  const { token } = await params;
  const { e } = await searchParams;
  const v = await publicVacancy(createAnonClient(), token).catch(() => null);
  if (!v) {
    return (
      <main id="main" className="auth-shell">
        <div className="auth-card stack">
          <Card title="Link not found">
            <p>This application link is not valid. Please check the link you were sent.</p>
          </Card>
        </div>
      </main>
    );
  }
  return (
    <main id="main" className="auth-shell">
      <div className="auth-card stack">
        <Card title={`Apply for ${v.label}`}>
          <p className="muted">
            {v.property.label}
            {v.property.locality ? `, ${v.property.locality}` : ""} · {formatRent(v.monthlyRentMinor, v.property.currency, "en")} a month · available from {v.availableFrom}
          </p>
          <h3>How applications are decided</h3>
          <p className="muted">Every application is checked against the same published criteria, in the order they are completed. A person makes every decision.</p>
          <CriteriaList set={v.criteria} lang="en" />
        </Card>
        {v.status !== "open" ? (
          <Notice tone="info">This home is no longer taking applications.</Notice>
        ) : (
          <Card title="Start your application">
            {e && <Notice tone="danger">{ERRORS[e] ?? "Something went wrong. Please try again."}</Notice>}
            <form method="post" action={`/apply/${encodeURIComponent(token)}/start`} className="stack">
              <label>
                Your full name
                <input className="input" name="fullName" required maxLength={120} autoComplete="name" />
              </label>
              <label>
                Mobile number (with country code)
                <input className="input" name="phone" type="tel" maxLength={20} placeholder="+34 600 000 000" autoComplete="tel" />
              </label>
              <label>
                Email
                <input className="input" name="email" type="email" maxLength={254} autoComplete="email" />
              </label>
              <label>
                Language
                <select className="select" name="language" defaultValue="en">
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </select>
              </label>
              <button type="submit" className="btn btn-primary">Start</button>
            </form>
            <p className="faint">You will get a private link to your application. Keep it: it is the only way back in.</p>
          </Card>
        )}
      </div>
    </main>
  );
}
