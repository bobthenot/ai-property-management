import type { InboxItem, MaintenanceCase, RequiredAction } from "@/modules/cases";

import { FALLBACK_LOCALE, formatMoney } from "@/modules/locale";
import { Badge, Card, EmptyState } from "../primitives";

/** Server-safe presentational panels for the cases module. They render computed state only. */

const PRIORITY = { urgent: { label: "Urgent", tone: "danger" }, soon: { label: "Soon", tone: "warning" }, routine: { label: "When you can", tone: "neutral" } } as const;

export function RequiredActionsList({ actions, hrefFor }: { actions: RequiredAction[]; hrefFor?: (a: RequiredAction) => string | null }) {
  if (actions.length === 0) return <EmptyState title="Nothing needs you right now" />;
  return (
    <Card title={`Needs your attention (${actions.length})`} id="required-actions">
      <ul className="action-list">
        {actions.map((a) => {
          const href = hrefFor?.(a) ?? null;
          return (
            <li key={a.id}>
              <Badge tone={PRIORITY[a.priority].tone}>{PRIORITY[a.priority].label}</Badge> {href ? <a href={href}>{a.title}</a> : <strong>{a.title}</strong>}
              <div className="muted">
                {a.detail}
                {a.dueOn && ` · due ${a.dueOn}`}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

const REPAIR_LABEL: Record<MaintenanceCase["repairStatus"], string> = {
  reported: "Reported",
  triaged: "Triaged",
  awaiting_quote: "Waiting for a quote",
  awaiting_approval: "Waiting for your approval",
  approved: "Approved",
  scheduled: "Scheduled",
  completed: "Completed",
  closed: "Closed",
  cancelled: "Cancelled",
};
const BASIS_LABEL = { exclusive_space: "their own space", shared_space: "a shared space", whole_premises: "the whole home", reported_by: "reported it", location_unknown: "reported it; location unknown" } as const;

export function MaintenanceCaseCard({ c, spaceLabels, tenancyLabels, locale = FALLBACK_LOCALE }: { c: MaintenanceCase; spaceLabels: Record<string, string>; tenancyLabels: Record<string, string>; locale?: string }) {
  const resp = c.responsibility;
  return (
    <Card title={c.title} id={`case-${c.id}`} as="article">
      <p>
        <Badge tone={c.urgency === "emergency" ? "danger" : c.urgency === "urgent" ? "warning" : "neutral"}>{c.urgency}</Badge>{" "}
        <Badge tone="info">{REPAIR_LABEL[c.repairStatus]}</Badge>{" "}
        <Badge tone={resp.status === "disputed" ? "warning" : "neutral"} title="Who pays is tracked separately from the repair">
          {resp.status === "not_assessed" ? "Responsibility not assessed" : resp.status === "disputed" ? "Responsibility disputed" : `Responsibility ${resp.status}: ${resp.party}`}
        </Badge>
      </p>
      <dl>
        <dt>Where</dt>
        <dd>{c.spaceIds.length ? c.spaceIds.map((s) => spaceLabels[s] ?? s).join(", ") : "Not confirmed yet"} ({c.locationCertainty})</dd>
        <dt>Affects</dt>
        <dd>{c.affected.length ? c.affected.map((a) => `${tenancyLabels[a.tenancyId] ?? a.tenancyId} (${BASIS_LABEL[a.basis]})`).join("; ") : "Nobody identified yet"}</dd>
        <dt>Reports</dt>
        <dd>{c.reports.length}</dd>
        {c.quotes.length > 0 && (
          <>
            <dt>Quotes</dt>
            <dd>{c.quotes.map((q) => `${q.contractorName}: ${formatMoney(q.amount.amountMinor, q.amount.currency, locale)} (${q.status})`).join("; ")}</dd>
          </>
        )}
        {c.dispatches.length > 0 && (
          <>
            <dt>Contractor contact</dt>
            <dd>{c.dispatches.map((d) => `${d.contactName}: ${d.status.replaceAll("_", " ")}`).join("; ")}</dd>
          </>
        )}
      </dl>
    </Card>
  );
}

export function InboxList({ items }: { items: InboxItem[] }) {
  if (items.length === 0) return <EmptyState title="Inbox is empty" />;
  return (
    <ul>
      {items.map((m) => (
        <li key={m.id}>
          {m.status === "new" && <Badge tone="accent">New</Badge>} {m.simulated && <Badge tone="warning">Simulated</Badge>} <strong>{m.fromLabel}</strong>: {m.summary}
          <div className="muted">{m.receivedAt.replace("T", " ").slice(0, 16)} UTC · {m.status}</div>
        </li>
      ))}
    </ul>
  );
}
