import { addDays } from "@/modules/money";
import { tenancy } from "@/modules/records";

import { isOpen } from "./commands";
import type { MaintenanceCase } from "./types";

/**
 * Deadlines and reminders (Priority 4). Two kinds of source, never mixed:
 *   - "contract": dates the confirmed agreement states (expiry, notice end);
 *   - "rule": a jurisdiction rule. Rules are VERSIONED and carry a review
 *     status. Every rule here is `draft_unreviewed`: it is shown as
 *     "check this", never as legal advice, and is a placeholder until a
 *     reviewer signs it off.
 *   - "operational": the owner's own targets (quote expiry, repair response).
 */

export interface RuleRef {
  id: string;
  jurisdiction: string;
  version: string;
  reviewStatus: "draft_unreviewed" | "reviewed";
  summary: string;
}

export interface Deadline {
  id: string;
  dueOn: string;
  title: string;
  source: { kind: "contract"; tenancyId: string } | { kind: "rule"; rule: RuleRef; tenancyId: string | null } | { kind: "operational"; caseId?: string };
  link: { section: "tenancies" | "maintenance" | "finances"; id: string };
}

/**
 * Draft jurisdiction rule placeholders. The durations are what the owner
 * should VERIFY, not facts this code asserts.
 */
export const DRAFT_RULES: Record<string, { rule: RuleRef; days: number; workingDays: boolean }> = {
  "AU-NSW.bond_lodgement": {
    rule: {
      id: "AU-NSW.bond_lodgement",
      jurisdiction: "AU-NSW",
      version: "2026-12-03.draft",
      reviewStatus: "draft_unreviewed",
      summary: "Bond lodgement after receipt (draft; verify with the bond authority)",
    },
    days: 10,
    workingDays: true,
  },
  "AU-NSW.urgent_repair_response": {
    rule: {
      id: "AU-NSW.urgent_repair_response",
      jurisdiction: "AU-NSW",
      version: "2026-12-03.draft",
      reviewStatus: "draft_unreviewed",
      summary: "Arrange urgent repairs promptly (draft target; verify current requirements)",
    },
    days: 1,
    workingDays: false,
  },
};

export function addWorkingDays(date: string, n: number): string {
  let d = date;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}

export function tenancyDeadlines(t: tenancy.TenancyRecord, today: string, bondReceivedOn: string | null = null): Deadline[] {
  const out: Deadline[] = [];
  const state = tenancy.tenancyStateAt(t, today);
  if (state.state === "fixed_term" && !tenancy.renewalAfter(t, today)) {
    out.push({ id: `${t.id}:expiry`, dueOn: state.endsOn, title: "Fixed term ends", source: { kind: "contract", tenancyId: t.id }, link: { section: "tenancies", id: t.id } });
  }
  if (state.state === "notice_given") {
    out.push({ id: `${t.id}:notice_end`, dueOn: state.endsOn, title: "Notice period ends", source: { kind: "contract", tenancyId: t.id }, link: { section: "tenancies", id: t.id } });
  }
  const bondRule = DRAFT_RULES[`${t.jurisdictionCode}.bond_lodgement`];
  if (bondRule && bondReceivedOn && t.bond.status === "not_recorded") {
    out.push({
      id: `${t.id}:bond_lodgement`,
      dueOn: bondRule.workingDays ? addWorkingDays(bondReceivedOn, bondRule.days) : addDays(bondReceivedOn, bondRule.days),
      title: "Lodge the bond (check the rule)",
      source: { kind: "rule", rule: bondRule.rule, tenancyId: t.id },
      link: { section: "tenancies", id: t.id },
    });
  }
  return out;
}

export function caseDeadlines(c: MaintenanceCase, jurisdictionCode: string): Deadline[] {
  const out: Deadline[] = [];
  if (!isOpen(c)) return out;
  for (const q of c.quotes) {
    if (q.status === "proposed" && q.validUntil) {
      out.push({ id: `${c.id}:${q.id}:valid`, dueOn: q.validUntil, title: `Quote from ${q.contractorName} expires`, source: { kind: "operational", caseId: c.id }, link: { section: "maintenance", id: c.id } });
    }
  }
  const urgentRule = DRAFT_RULES[`${jurisdictionCode}.urgent_repair_response`];
  const opened = c.events[0]?.at.slice(0, 10);
  if (urgentRule && opened && c.urgency !== "routine" && (c.repairStatus === "reported" || c.repairStatus === "triaged")) {
    out.push({ id: `${c.id}:urgent_response`, dueOn: addDays(opened, urgentRule.days), title: "Arrange the urgent repair (check the rule)", source: { kind: "rule", rule: urgentRule.rule, tenancyId: null }, link: { section: "maintenance", id: c.id } });
  }
  return out;
}

export interface Reminder {
  deadline: Deadline;
  daysLeft: number;
  state: "overdue" | "due_soon" | "upcoming";
}

export function remindersDue(deadlines: Deadline[], today: string, windowDays = 14): Reminder[] {
  return deadlines
    .map((d) => ({ deadline: d, daysLeft: tenancy.daysBetween(today, d.dueOn) }))
    .filter((r) => r.daysLeft <= windowDays)
    .map((r) => ({ ...r, state: r.daysLeft < 0 ? ("overdue" as const) : r.daysLeft <= 3 ? ("due_soon" as const) : ("upcoming" as const) }))
    .sort((a, b) => a.daysLeft - b.daysLeft || a.deadline.id.localeCompare(b.deadline.id));
}
