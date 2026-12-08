import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { getProperty, getWorkspace } from "@/modules/records";
import { applicantQuestions, docLabel, documentUrl, getApplication } from "@/modules/screening";
import { Badge, Card, Notice } from "@/ui/primitives";
import { DecisionForm, EvaluateButton, FactForm, ResolveAccommodation } from "@/ui/screening/application-actions";

import { formatRent } from "../../../../../../a/[token]/parts";

export const metadata: Metadata = { title: "Application" };

const RESULT: Record<string, { label: string; tone: "success" | "danger" | "warning" | "neutral" }> = {
  pass: { label: "Met", tone: "success" },
  fail: { label: "Not met", tone: "danger" },
  needs_review: { label: "Needs a confirmed fact", tone: "warning" },
  not_applicable: { label: "Does not apply", tone: "neutral" },
};
const REC: Record<string, string> = {
  approve: "Recommendation: approve. Every criterion is met.",
  approve_with_conditions: "Recommendation: approve with conditions.",
  deny: "Recommendation: decline. A criterion that leads to a decline is not met.",
  hold: "Recommendation: none yet. Something needs your review first.",
};

export default async function ApplicationPage({ params }: { params: Promise<{ workspaceId: string; propertyId: string; applicationId: string }> }) {
  const { workspaceId, propertyId, applicationId } = await params;
  requireUuid(applicationId);
  const { supabase, user } = await requirePageSession();
  const [{ role }, property, app] = await loadOrNotFound(() =>
    Promise.all([getWorkspace(supabase, workspaceId, user.id), getProperty(supabase, workspaceId, propertyId), getApplication(supabase, applicationId)]),
  );
  if (app.propertyId !== propertyId) return loadOrNotFound(async () => Promise.reject(new Error("not_found")));
  const editable = canEdit(role) && property.status === "active" && app.status === "submitted";
  const url = `/api/v1/workspaces/${workspaceId}/applications/${applicationId}`;
  const docs = await Promise.all(app.documents.filter((d) => d.state === "ready").map(async (d) => ({ ...d, url: await documentUrl(supabase, d.objectKey) })));
  const questions = applicantQuestions(app.vacancy.criteria, "en");
  const facts = new Map(app.facts.map((f) => [f.name, f]));
  const today = new Date().toISOString().slice(0, 10);
  const shown = (kind: string, v: unknown) =>
    v === undefined ? "" : kind === "money" && typeof v === "number" ? String(v / 100) : Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "yes" : "no") : String(v);
  const failed = (app.evaluation?.results ?? []).filter((r) => r.result === "fail").map((r) => ({ key: r.key, label: r.label }));

  return (
    <div className="stack">
      <p>
        <Link href={`/w/${workspaceId}/properties/${propertyId}/screening`}>← All applications</Link>
      </p>
      <Card title={app.people.find((p) => p.role === "primary")?.fullName ?? "Applicant"} >
<p className="muted">{`${app.vacancy.label} · ${formatRent(app.vacancy.monthlyRentMinor, app.vacancy.currency, "en")} a month · status: ${app.status.replace(/_/g, " ")}`}</p>
        <ul>
          {app.people.map((p) => (
            <li key={p.id}>
              {p.fullName} {p.role !== "primary" && <span className="faint">({p.role.replace("_", " ")})</span>}
            </li>
          ))}
        </ul>
        <p className="muted">
          {[app.contactPhone, app.contactEmail].filter(Boolean).join(" · ")} · language {app.language} · completed {app.submittedAt?.slice(0, 10) ?? "not yet"}
        </p>
      </Card>

      {app.accommodationNote && (
        <Card title="Adjustment requested">
          <p>{app.accommodationNote}</p>
          {app.accommodationOpen ? (
            <>
              <Notice tone="warning">No decision can be recorded until you have handled this. Respond to the applicant directly; don&apos;t treat it as a reason to decline.</Notice>
              {canEdit(role) && <ResolveAccommodation url={url} />}
            </>
          ) : (
            <p className="faint">Handled.</p>
          )}
        </Card>
      )}

      <Card title="Facts" >
<p className="muted">The applicant&apos;s answers are drafts until you confirm them against the documents. Only confirmed facts are checked.</p>
        <table className="table">
          <thead>
            <tr>
              <th>Question</th>
              <th>Value</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {questions.map((q) => {
              const f = facts.get(q.fact);
              return (
                <tr key={q.fact}>
                  <td>{q.label}</td>
                  <td>
                    {editable ? (
                      <FactForm url={url} name={q.fact} kind={q.kind} current={shown(q.kind, f?.value)} confirmed={f?.status === "confirmed"} />
                    ) : (
                      shown(q.kind, f?.value) || <span className="faint">none</span>
                    )}
                  </td>
                  <td>{f ? <Badge tone={f.status === "confirmed" ? "success" : "warning"}>{f.status === "confirmed" ? "Confirmed" : `Draft (${f.source})`}</Badge> : <span className="faint">Missing</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <Card title="Documents">
        {docs.length === 0 ? (
          <p className="faint">No documents.</p>
        ) : (
          <ul>
            {docs.map((d) => (
              <li key={d.id}>
                {docLabel(d.docType, "en")}: {d.url ? <a href={d.url} target="_blank" rel="noreferrer noopener">{d.fileName}</a> : d.fileName}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Check against the criteria">
        {app.evaluation ? (
          <div className="stack">
            {app.evaluation.stale && <Notice tone="warning">Facts changed since this check. Run it again before deciding.</Notice>}
            <table className="table">
              <tbody>
                {app.evaluation.results.map((r) => (
                  <tr key={r.key}>
                    <td>{r.label}</td>
                    <td>
                      <Badge tone={RESULT[r.result]!.tone}>{RESULT[r.result]!.label}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              <strong>{REC[app.evaluation.recommendation]}</strong>
            </p>
            <p className="muted">{app.evaluation.summary}</p>
          </div>
        ) : (
          <p className="faint">Not checked yet.</p>
        )}
        {editable && <EvaluateButton url={url} asOf={today} />}
      </Card>

      {app.decision ? (
        <Card title="Decision">
          <p>
            <strong>{app.decision.outcome.replace(/_/g, " ")}</strong> on {app.decision.decidedAt.slice(0, 10)}
            {app.decision.departure && <> · differs from the recommendation: {app.decision.departureReason ?? "non-screening reason"}</>}
          </p>
          {app.notices.map((n, i) => (
            <p key={i} className="muted" style={{ whiteSpace: "pre-line" }}>
              {n.body}
            </p>
          ))}
        </Card>
      ) : (
        editable &&
        app.evaluation &&
        !app.evaluation.stale && (
          <Card title="Your decision" >
<p className="muted">You decide. The check recommends; a decline must point to criteria that weren&apos;t met.</p>
            <DecisionForm url={url} recommendation={app.evaluation.recommendation} failed={failed} conditions={app.vacancy.criteria.conditions} />
          </Card>
        )
      )}
    </div>
  );
}
