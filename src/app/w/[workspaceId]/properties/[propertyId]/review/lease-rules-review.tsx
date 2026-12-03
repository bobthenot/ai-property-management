"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { LeaseReview } from "@/modules/records";
import { apiRequest, errorMessage } from "@/ui/api-client";
import { Badge } from "@/ui/primitives";

import { SourceLink } from "./source-link";

type Rule = NonNullable<LeaseReview["rules"]>["items"][number];
const STATUS: Record<string, { label: string; tone: "info" | "success" | "danger" }> = {
  proposed: { label: "To check", tone: "info" },
  verified: { label: "Confirmed", tone: "success" },
  rejected: { label: "Wrong", tone: "danger" },
};
const topicLabel = (t: string) => t.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

export function LeaseRulesReview({ workspaceId, propertyId, documentId, ruleSetId, rules, canEdit }: { workspaceId: string; propertyId: string; documentId: string | null; ruleSetId: string; rules: Rule[]; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const topics = [...new Set(rules.map((r) => r.topic))];

  async function review(ruleKeys: string[], status: "verified" | "rejected" | "proposed") {
    setBusy(true);
    setError(null);
    const res = await apiRequest(`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/lease-rules/${ruleSetId}/review`, { method: "POST", body: { ruleKeys, status } });
    setBusy(false);
    if (!res.ok) setError(errorMessage(res.code, res.correlationId));
    else router.refresh();
  }

  return (
    <div className="stack">
      <p className="faint">The tenant text assistant answers lease questions from these rules and the matching lease sections, one topic at a time.</p>
      {error && <div className="error" role="alert">{error}</div>}
      {topics.map((topic) => {
        const inTopic = rules.filter((r) => r.topic === topic);
        const open = inTopic.filter((r) => r.status === "proposed").map((r) => r.key);
        return (
          <details key={topic}>
            <summary>
              {topicLabel(topic)} ({inTopic.length}){open.length ? ` · ${open.length} to check` : ""}
            </summary>
            {canEdit && open.length > 0 && (
              <button className="btn btn-secondary btn-small" type="button" disabled={busy} onClick={() => review(open, "verified")}>
                Confirm all {open.length} in this topic
              </button>
            )}
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {inTopic.map((r) => (
                    <tr key={r.key}>
                      <td>
                        <div>
                          {r.statement} <span className="faint">({r.clause ?? "no clause number"})</span>
                        </div>
                        {r.evidence.slice(0, 2).map((e, i) => (
                          <blockquote className="faint" key={i}>
                            “{e.excerpt.length > 240 ? `${e.excerpt.slice(0, 240)}…` : e.excerpt}”{" "}
                            <SourceLink workspaceId={workspaceId} propertyId={propertyId} documentId={documentId} page={e.page}>
                              {e.locator}
                            </SourceLink>
                          </blockquote>
                        ))}
                      </td>
                      <td>
                        <Badge tone={STATUS[r.status]?.tone}>{STATUS[r.status]?.label ?? r.status}</Badge>
                        {canEdit && (
                          <div className="row">
                            {r.status !== "verified" && (
                              <button className="btn btn-primary btn-small" type="button" disabled={busy} onClick={() => review([r.key], "verified")}>
                                Confirm
                              </button>
                            )}
                            {r.status !== "rejected" && (
                              <button className="btn btn-ghost btn-small" type="button" disabled={busy} onClick={() => review([r.key], "rejected")}>
                                Wrong
                              </button>
                            )}
                            {r.status !== "proposed" && (
                              <button className="btn btn-ghost btn-small" type="button" disabled={busy} onClick={() => review([r.key], "proposed")}>
                                Undo
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        );
      })}
    </div>
  );
}
