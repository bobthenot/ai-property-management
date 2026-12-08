import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { getProperty, getWorkspace, listSpaces } from "@/modules/records";
import { getCriteria, listApplications, listVacancies, starterCriteria } from "@/modules/screening";
import { Badge, Card, EmptyState } from "@/ui/primitives";
import { CommandButton } from "@/ui/command-button";
import { CriteriaEditor } from "@/ui/screening/criteria-editor";
import { OpenVacancy } from "@/ui/screening/open-vacancy";

import { CriteriaList, formatRent } from "../../../../../a/[token]/parts";

export const metadata: Metadata = { title: "Applicant screening" };

const REC: Record<string, { label: string; tone: "success" | "warning" | "danger" | "info" }> = {
  approve: { label: "Meets the criteria", tone: "success" },
  approve_with_conditions: { label: "Meets them with conditions", tone: "info" },
  deny: { label: "Does not meet them", tone: "danger" },
  hold: { label: "Needs your review", tone: "warning" },
};

export default async function ScreeningPage({ params }: { params: Promise<{ workspaceId: string; propertyId: string }> }) {
  const { workspaceId, propertyId } = await params;
  const { supabase, user } = await requirePageSession();
  const [{ role }, property, spaces, criteria, vacancies, applications] = await loadOrNotFound(() =>
    Promise.all([
      getWorkspace(supabase, workspaceId, user.id),
      getProperty(supabase, workspaceId, propertyId),
      listSpaces(supabase, workspaceId, propertyId),
      getCriteria(supabase, propertyId),
      listVacancies(supabase, propertyId),
      listApplications(supabase, propertyId),
    ]),
  );
  const editable = canEdit(role) && property.status === "active";
  const api = `/api/v1/workspaces/${workspaceId}`;
  const base = `/w/${workspaceId}/properties/${propertyId}/screening`;
  const vacancyLabel = new Map(vacancies.map((v) => [v.id, v.label]));
  const waiting = applications.filter((a) => a.status === "submitted");

  return (
    <div className="stack">
      <Card title="Applications waiting for you" >
<p className="muted">In the order they were completed. You decide every application; the check only recommends.</p>
        {waiting.length === 0 ? (
          <EmptyState title="No completed applications waiting" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Applicant</th>
                <th>Home</th>
                <th>Completed</th>
                <th>Check</th>
              </tr>
            </thead>
            <tbody>
              {waiting.map((a, i) => (
                <tr key={a.id}>
                  <td>{i + 1}</td>
                  <td>
                    <Link href={`${base}/${a.id}`}>{a.primaryName}</Link> {a.accommodationOpen && <Badge tone="warning">Adjustment requested</Badge>}
                  </td>
                  <td>{vacancyLabel.get(a.vacancyId)}</td>
                  <td>{a.submittedAt?.slice(0, 10)}</td>
                  <td>{a.recommendation ? <Badge tone={REC[a.recommendation]!.tone}>{REC[a.recommendation]!.label}</Badge> : <span className="faint">Not checked yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {applications.some((a) => a.status !== "submitted") && (
          <details>
            <summary>Other applications ({applications.filter((a) => a.status !== "submitted").length})</summary>
            <ul>
              {applications.filter((a) => a.status !== "submitted").map((a) => (
                <li key={a.id}>
                  <Link href={`${base}/${a.id}`}>{a.primaryName}</Link> · {vacancyLabel.get(a.vacancyId)} · {a.status.replace(/_/g, " ")}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <Card title="Vacancies" >
<p className="muted">Each vacancy has its own application link and keeps the criteria version it was opened with.</p>
        {vacancies.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Listing</th>
                <th>Rent</th>
                <th>From</th>
                <th>Applications</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {vacancies.map((v) => (
                <tr key={v.id}>
                  <td>{v.label}</td>
                  <td>{formatRent(v.monthlyRentMinor, property.currency, "en")}</td>
                  <td>{v.availableFrom}</td>
                  <td>
                    {v.applications.submitted} waiting · {v.applications.started} in progress · {v.applications.decided} decided
                  </td>
                  <td>{v.status}</td>
                  <td>
                    {editable && v.status === "open" && (
                      <CommandButton
                        url={`${api}/vacancies/${v.id}/close`}
                        body={{ status: "filled" }}
                        label="Mark filled"
                        confirm="Close it? Everyone still waiting is told the home is no longer available."
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {editable && (criteria.published ? <OpenVacancy url={`${api}/properties/${propertyId}/vacancies`} spaces={spaces.map((s) => ({ id: s.id, label: s.label }))} /> : <p className="muted">Publish your criteria before opening a vacancy.</p>)}
      </Card>

      <Card title="Screening criteria" >
<p className="muted">The same written criteria apply to every applicant. They are set per landlord; nothing here is tied to one market&apos;s rules.</p>
        {criteria.published ? (
          <div className="stack">
            <p>
              <Badge tone="success">Published</Badge> version {criteria.published.versionNo}
            </p>
            <CriteriaList set={criteria.published.criteria} lang="en" />
          </div>
        ) : (
          <p className="muted">No published criteria yet.</p>
        )}
        <details open={!criteria.published}>
          <summary>{criteria.draft ? `Edit the draft (version ${criteria.draft.versionNo})` : "Write a new version"}</summary>
          <CriteriaEditor
            baseUrl={`${api}/properties/${propertyId}`}
            draftId={criteria.draft?.id ?? null}
            initial={criteria.draft?.criteria ?? criteria.published?.criteria ?? null}
            starter={starterCriteria()}
            editable={editable}
          />
        </details>
      </Card>
    </div>
  );
}
