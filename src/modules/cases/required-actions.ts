import type { TenancyBalance } from "@/modules/money";
import { formatMoney } from "@/modules/locale";
import { tenancy } from "@/modules/records";

import { isOpen } from "./commands";
import type { Reminder } from "./deadlines";
import type { InboxItem } from "./inbox";
import type { MaintenanceCase } from "./types";

/**
 * "What needs me?" — one deterministic list for the owner's Overview,
 * assembled from the other modules' own outputs. It decides nothing and
 * sends nothing; each item links to where the owner acts.
 */

export type ActionPriority = "urgent" | "soon" | "routine";
export type ActionKind =
  | "review_extracted_terms"
  | "tenancy_attention"
  | "rent_overdue"
  | "payment_unallocated"
  | "maintenance_emergency"
  | "maintenance_triage"
  | "maintenance_location_unknown"
  | "quote_approval"
  | "dispatch_awaiting_owner"
  | "responsibility_disputed"
  | "inbox_new"
  | "deadline"
  | "expense_missing_invoice";

export interface RequiredAction {
  id: string;
  kind: ActionKind;
  priority: ActionPriority;
  title: string;
  detail: string;
  dueOn: string | null;
  link: { section: "overview" | "tenancies" | "inbox" | "maintenance" | "finances" | "documents"; id: string | null };
}

export interface RequiredActionsInput {
  today: string;
  pendingReviews?: { documentId: string; label: string; essentialsOutstanding: number }[];
  tenancies?: tenancy.TenancyRecord[];
  balances?: { tenancyLabel: string; balance: TenancyBalance }[];
  cases?: MaintenanceCase[];
  inbox?: InboxItem[];
  reminders?: Reminder[];
  expensesWithoutInvoice?: number;
  /** Formats money in the property's style; defaults to the platform fallback locale. */
  money?: (amountMinor: number, currency: string) => string;
}

const RANK: Record<ActionPriority, number> = { urgent: 0, soon: 1, routine: 2 };
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function requiredActions(input: RequiredActionsInput): RequiredAction[] {
  const out: RequiredAction[] = [];
  const { today } = input;
  const fmt = input.money ?? ((minor: number, currency: string) => formatMoney(minor, currency));

  for (const r of input.pendingReviews ?? []) {
    out.push({
      id: `review:${r.documentId}`,
      kind: "review_extracted_terms",
      priority: "soon",
      title: `Confirm the terms found in ${r.label}`,
      detail: r.essentialsOutstanding > 0 ? `${count(r.essentialsOutstanding, "essential term", "essential terms")} still need you.` : "All essential terms are settled; finish the review.",
      dueOn: null,
      link: { section: "documents", id: r.documentId },
    });
  }

  for (const t of input.tenancies ?? []) {
    for (const a of tenancy.tenancyAttention(t, today)) {
      out.push({
        id: `tenancy:${t.id}:${a.kind}`,
        kind: "tenancy_attention",
        priority: a.severity === "action" ? (a.dueOn && tenancy.daysBetween(today, a.dueOn) <= 14 ? "urgent" : "soon") : "routine",
        title: `${t.label}: ${a.message}`,
        detail: a.kind.replaceAll("_", " "),
        dueOn: a.dueOn,
        link: { section: "tenancies", id: t.id },
      });
    }
  }

  for (const { tenancyLabel, balance } of input.balances ?? []) {
    const overdue = balance.charges.filter((c) => c.overdue && c.status !== "paid");
    if (balance.arrearsMinor > 0 && overdue.length > 0) {
      const oldest = overdue[0]!.charge.dueOn;
      const daysLate = tenancy.daysBetween(oldest, today);
      out.push({
        id: `rent:${balance.tenancyId}`,
        kind: "rent_overdue",
        priority: daysLate >= 14 ? "urgent" : "soon",
        title: `${tenancyLabel}: ${fmt(balance.arrearsMinor, balance.currency)} rent outstanding`,
        detail: `Oldest unpaid period was due ${oldest} (${daysLate} days). Based on payments recorded so far; check the bank before contacting anyone.`,
        dueOn: oldest,
        link: { section: "finances", id: balance.tenancyId },
      });
    }
    if (balance.unallocatedPayments.length > 0) {
      out.push({
        id: `unallocated:${balance.tenancyId}`,
        kind: "payment_unallocated",
        priority: "routine",
        title: `${count(balance.unallocatedPayments.length, "payment", "payments")} could not be matched`,
        detail: "Another tenancy or currency. Check and reassign.",
        dueOn: null,
        link: { section: "finances", id: balance.tenancyId },
      });
    }
  }

  for (const c of input.cases ?? []) {
    const link = { section: "maintenance" as const, id: c.id };
    if (isOpen(c) && c.urgency === "emergency") {
      out.push({ id: `case:${c.id}:emergency`, kind: "maintenance_emergency", priority: "urgent", title: `Emergency: ${c.title}`, detail: "Safety signals were reported. Make sure the occupants know what to do and arrange help yourself; nothing is sent automatically.", dueOn: today, link });
    }
    if (c.repairStatus === "reported") {
      out.push({ id: `case:${c.id}:triage`, kind: c.locationCertainty === "unknown" ? "maintenance_location_unknown" : "maintenance_triage", priority: c.urgency === "routine" ? "soon" : "urgent", title: c.locationCertainty === "unknown" ? `Where is it? ${c.title}` : `New repair: ${c.title}`, detail: `${count(c.reports.length, "report", "reports")}; ${count(c.affected.length, "tenancy", "tenancies")} affected so far.`, dueOn: null, link });
    }
    for (const q of c.quotes.filter((x) => x.status === "proposed")) {
      out.push({ id: `case:${c.id}:quote:${q.id}`, kind: "quote_approval", priority: c.urgency === "routine" ? "soon" : "urgent", title: `Approve or decline ${q.contractorName}'s quote (${fmt(q.amount.amountMinor, q.amount.currency)})`, detail: q.scope, dueOn: q.validUntil, link });
    }
    for (const d of c.dispatches.filter((x) => x.status === "awaiting_owner")) {
      out.push({ id: `case:${c.id}:dispatch:${d.dispatchId}`, kind: "dispatch_awaiting_owner", priority: c.urgency === "routine" ? "soon" : "urgent", title: `Approve contacting ${d.contactName}?`, detail: `For: ${c.title}. Nothing is sent until you approve.`, dueOn: null, link });
    }
    if (c.responsibility.status === "disputed") {
      out.push({ id: `case:${c.id}:responsibility`, kind: "responsibility_disputed", priority: "routine", title: `Who pays is disputed: ${c.title}`, detail: `Disputed by the ${c.responsibility.disputedBy}. The repair status is unaffected.`, dueOn: null, link });
    }
  }

  for (const m of (input.inbox ?? []).filter((x) => x.status === "new")) {
    out.push({ id: `inbox:${m.id}`, kind: "inbox_new", priority: "routine", title: `${m.fromLabel}: ${m.summary}`, detail: m.simulated ? "Simulated message" : m.channel, dueOn: null, link: { section: "inbox", id: m.id } });
  }

  // Contract dates for tenancies already listed above come through tenancy attention.
  const listed = new Set((input.tenancies ?? []).map((t) => t.id));
  for (const r of (input.reminders ?? []).filter((x) => !(x.deadline.source.kind === "contract" && listed.has(x.deadline.source.tenancyId)))) {
    out.push({
      id: `deadline:${r.deadline.id}`,
      kind: "deadline",
      priority: r.state === "upcoming" ? "routine" : "urgent",
      title: `${r.deadline.title} — ${r.state === "overdue" ? `${-r.daysLeft} days overdue` : `in ${r.daysLeft} days`}`,
      detail: r.deadline.source.kind === "rule" ? `Rule ${r.deadline.source.rule.id} v${r.deadline.source.rule.version} (${r.deadline.source.rule.reviewStatus.replace("_", " ")})` : r.deadline.source.kind,
      dueOn: r.deadline.dueOn,
      link: { section: r.deadline.link.section, id: r.deadline.link.id },
    });
  }

  if ((input.expensesWithoutInvoice ?? 0) > 0) {
    out.push({ id: "expenses:invoices", kind: "expense_missing_invoice", priority: "routine", title: `${count(input.expensesWithoutInvoice ?? 0, "expense", "expenses")} without an invoice`, detail: "Attach invoices so the records hold up.", dueOn: null, link: { section: "finances", id: null } });
  }

  const seen = new Set<string>();
  return out
    .filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true)))
    .sort((a, b) => RANK[a.priority] - RANK[b.priority] || (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || a.id.localeCompare(b.id));
}
