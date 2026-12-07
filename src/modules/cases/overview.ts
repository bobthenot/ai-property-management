import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { localDate, tenancyFinance, type TenancyFinance } from "@/modules/money";
import { listOpenIntakes, listTenancies, tenancy, workspaceFormatting } from "@/modules/records";

import { requiredActions, type RequiredAction } from "./required-actions";
import { listActions, listCases, listInbox, listLoggedRequests } from "./service";

/**
 * The owner's Overview, computed from persisted records only. No metric is
 * shown that is not derived from stored, confirmed data: rent expected comes
 * from activated agreements, rent received from recorded payments.
 */

type Client = SupabaseClient<Database>;

export interface MoneyByCurrency {
  currency: string;
  expectedThisMonthMinor: number;
  receivedThisMonthMinor: number;
  outstandingMinor: number;
  creditMinor: number;
}

export interface OwnerOverview {
  today: string;
  activeTenancies: number;
  draftIntakes: number;
  openCases: number;
  awaitingApproval: number;
  money: MoneyByCurrency[];
  expiring: { tenancyId: string; label: string; propertyLabel: string; endsOn: string; daysRemaining: number }[];
  upcomingRent: { tenancyId: string; label: string; dueOn: string; amountMinor: number; currency: string }[];
  actions: RequiredAction[];
  finances: TenancyFinance[];
}

export async function ownerOverview(client: Client, workspaceId: string, opts: { today?: string } = {}): Promise<OwnerOverview> {
  const today = opts.today ?? localDate("UTC");
  const [tenancies, intakes, cases, actions, requests, inbox] = await Promise.all([
    listTenancies(client, workspaceId),
    listOpenIntakes(client, workspaceId),
    listCases(client, workspaceId, { openOnly: true }),
    listActions(client, workspaceId, { status: ["awaiting_approval", "unknown"] }),
    listLoggedRequests(client, workspaceId),
    listInbox(client, workspaceId),
  ]);
  const active = tenancies.filter((t) => t.status === "active");
  const finances = await Promise.all(active.map((t) => tenancyFinance(client, workspaceId, t.id, opts.today)));

  const money = new Map<string, MoneyByCurrency>();
  for (const f of finances) {
    if (!f.balance) continue;
    const m = money.get(f.balance.currency) ?? { currency: f.balance.currency, expectedThisMonthMinor: 0, receivedThisMonthMinor: 0, outstandingMinor: 0, creditMinor: 0 };
    m.expectedThisMonthMinor += f.scheduled.filter((c) => c.dueOn.startsWith(f.asOf.slice(0, 7))).reduce((s, c) => s + c.amount.amountMinor, 0);
    m.receivedThisMonthMinor += f.payments.filter((p) => p.status === "recorded" && p.receivedOn.startsWith(f.asOf.slice(0, 7))).reduce((s, p) => s + p.amountMinor, 0);
    m.outstandingMinor += f.balance.arrearsMinor;
    m.creditMinor += f.balance.creditMinor;
    money.set(m.currency, m);
  }

  const records = finances.flatMap((f) => (f.tenancy.record ? [f.tenancy.record] : []));
  const expiring = records.flatMap((r) => {
    const s = tenancy.tenancyStateAt(r, today);
    const row = active.find((t) => t.id === r.id)!;
    return s.state === "fixed_term" && s.daysRemaining <= 90 && !tenancy.renewalAfter(r, today) ? [{ tenancyId: r.id, label: r.label, propertyLabel: row.propertyLabel, endsOn: s.endsOn, daysRemaining: s.daysRemaining }] : [];
  });
  const upcomingRent = finances.flatMap((f) => (f.upcoming[0] && f.balance ? [{ tenancyId: f.tenancy.row.id, label: f.tenancy.row.label, dueOn: f.upcoming[0].dueOn, amountMinor: f.upcoming[0].amount.amountMinor, currency: f.balance.currency }] : []))
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));

  const format = await workspaceFormatting(client, workspaceId);
  const base = requiredActions({
    today,
    money: format.money,
    tenancies: records,
    balances: finances.flatMap((f) => (f.balance ? [{ tenancyLabel: f.tenancy.row.label, balance: f.balance }] : [])),
  });
  const extra: RequiredAction[] = [];
  for (const i of intakes) {
    extra.push({
      id: `intake:${i.id}`, kind: "review_extracted_terms", priority: "soon",
      title: i.status === "awaiting_upload" ? `Finish uploading the agreement for ${i.propertyLabel}` : `Review the agreement for ${i.propertyLabel}`,
      detail: i.status === "awaiting_upload" ? "No document uploaded yet." : i.documentState === "ready" ? "Confirm the terms and activate the tenancy." : "The document is being checked and read.",
      dueOn: null, link: { section: "tenancies", id: `intake/${i.id}` },
    });
  }
  for (const a of actions) {
    extra.push({
      id: `action:${a.id}`, kind: a.kind === "contractor_dispatch" ? "dispatch_awaiting_owner" : "quote_approval",
      priority: a.status === "unknown" ? "urgent" : "urgent",
      title: a.status === "unknown" ? `Check whether this was sent: ${a.summary}` : `Approve or reject: ${a.summary}`,
      detail: a.status === "unknown" ? "The provider did not confirm the outcome. It will not be sent again automatically." : "Nothing is sent until you approve.",
      dueOn: a.expiresAt.slice(0, 10), link: { section: "inbox", id: null },
    });
  }
  for (const c of cases) {
    if (c.urgency === "emergency") extra.push({ id: `case:${c.id}:emergency`, kind: "maintenance_emergency", priority: "urgent", title: `Emergency: ${c.title}`, detail: `${c.propertyLabel}. Make sure the occupants know what to do and arrange help; nothing is sent automatically.`, dueOn: today, link: { section: "maintenance", id: c.id } });
    if (c.repairStatus === "reported") extra.push({ id: `case:${c.id}:triage`, kind: "maintenance_triage", priority: c.urgency === "routine" ? "soon" : "urgent", title: `New repair: ${c.title}`, detail: `${c.propertyLabel}. Confirm where it is and what happens next.`, dueOn: null, link: { section: "maintenance", id: c.id } });
    if (c.responsibilityStatus === "disputed") extra.push({ id: `case:${c.id}:resp`, kind: "responsibility_disputed", priority: "routine", title: `Who pays is disputed: ${c.title}`, detail: "The repair status is unaffected.", dueOn: null, link: { section: "maintenance", id: c.id } });
  }
  for (const r of requests.filter((x) => !x.caseId)) {
    extra.push({ id: `request:${r.id}`, kind: "maintenance_triage", priority: r.urgency === "routine" ? "soon" : "urgent", title: `Maintenance request: ${r.summary}`, detail: `${r.propertyLabel}. Not on a case yet.`, dueOn: null, link: { section: "maintenance", id: null } });
  }
  for (const e of inbox.filter((x) => x.attention && x.kind !== "conversation")) {
    extra.push({ id: `inbox:${e.id}`, kind: "inbox_new", priority: e.kind === "safety_incident" ? "urgent" : "soon", title: e.title, detail: `${e.propertyLabel}. ${e.detail}`, dueOn: null, link: { section: "inbox", id: null } });
  }
  const rank = { urgent: 0, soon: 1, routine: 2 } as const;
  const actionsAll = [...base, ...extra].sort((a, b) => rank[a.priority] - rank[b.priority] || (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || a.id.localeCompare(b.id));

  return {
    today,
    activeTenancies: active.length,
    draftIntakes: intakes.length,
    openCases: cases.length,
    awaitingApproval: actions.filter((a) => a.status === "awaiting_approval").length,
    money: [...money.values()],
    expiring,
    upcomingRent,
    actions: actionsAll,
    finances,
  };
}
