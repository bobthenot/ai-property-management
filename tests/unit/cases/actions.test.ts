import { describe, expect, it } from "vitest";

import { addWorkingDays, archiveInboxItem, caseDeadlines, linkInboxItem, remindersDue, requiredActions, simulatedInbox, sortInbox, tenancyDeadlines, type MaintenanceCase } from "@/modules/cases";
import { allocatePayments, scheduleForTenancy } from "@/modules/money";

import { onboardedTenancy } from "../../support/tenancy-fixtures";

describe("deadlines and reminders", () => {
  it("counts working days and labels draft rules as unreviewed", () => {
    expect(addWorkingDays("2026-12-04", 1)).toBe("2026-12-07"); // Friday → Monday
    const t = onboardedTenancy("nsw");
    const d = tenancyDeadlines(t, "2026-12-03", "2026-12-01");
    const bond = d.find((x) => x.id.endsWith("bond_lodgement"))!;
    expect(bond.dueOn).toBe("2026-12-15");
    expect(bond.source).toMatchObject({ kind: "rule", rule: { reviewStatus: "draft_unreviewed", version: "2026-12-03.draft" } });
    expect(d.find((x) => x.id.endsWith("expiry"))?.dueOn).toBe("2027-01-31");
    const r = remindersDue(d, "2026-12-03");
    expect(r.map((x) => [x.deadline.id, x.state])).toEqual([["ten-nsw:bond_lodgement", "upcoming"]]);
  });

  it("only produces jurisdiction-rule deadlines where a (draft) rule exists", () => {
    const room = onboardedTenancy("room");
    expect(tenancyDeadlines(room, "2026-12-03", "2026-03-01").some((d) => d.source.kind === "rule")).toBe(false);
    const c = { id: "c", quotes: [{ id: "q", status: "proposed", validUntil: "2026-12-05", contractorName: "X" }], urgency: "routine", repairStatus: "awaiting_approval", events: [{ at: "2026-12-03T08:00:00Z" }] } as unknown as MaintenanceCase;
    expect(remindersDue(caseDeadlines(c, "AU-NSW"), "2026-12-03")[0]).toMatchObject({ daysLeft: 2, state: "due_soon" });
  });
});

describe("inbox", () => {
  it("sorts new items first and links or archives explicitly", () => {
    const items = sortInbox(simulatedInbox());
    expect(items.map((i) => i.id)).toEqual(["in-1", "in-2", "in-3"]);
    expect(linkInboxItem(items[0]!, {})).toEqual({ ok: false, error: "nothing_to_link" });
    const linked = linkInboxItem(items[0]!, { caseId: "case-1" });
    expect(linked.ok && linked.item.status).toBe("linked");
    expect(archiveInboxItem(items[2]!)).toEqual({ ok: false, error: "already_archived" });
  });
});

describe("required actions", () => {
  it("combines rent, tenancy, inbox and review items in priority order without duplicates", () => {
    const t = onboardedTenancy("nsw");
    const balance = allocatePayments({ tenancyId: t.id, currency: "AUD", charges: scheduleForTenancy(t, "2026-12-03"), payments: [], asOf: "2026-12-03" });
    const deadlines = tenancyDeadlines(t, "2026-12-03", "2026-12-01");
    const actions = requiredActions({
      today: "2026-12-03",
      pendingReviews: [{ documentId: "doc-2", label: "the renewal agreement", essentialsOutstanding: 1 }],
      tenancies: [t],
      balances: [{ tenancyLabel: t.label, balance }],
      inbox: simulatedInbox(),
      reminders: remindersDue(deadlines, "2026-12-03", 90),
      expensesWithoutInvoice: 2,
    });
    const kinds = actions.map((a) => a.kind);
    expect(kinds[0]).toBe("rent_overdue");
    expect(actions[0]!.detail).toContain("check the bank");
    expect(kinds).toContain("review_extracted_terms");
    expect(kinds).toContain("inbox_new");
    expect(kinds.filter((k) => k === "inbox_new")).toHaveLength(2);
    // The fixed-term expiry appears once (from tenancy attention), not again as a contract deadline.
    expect(actions.filter((a) => a.title.toLowerCase().includes("fixed term"))).toHaveLength(1);
    expect(new Set(actions.map((a) => a.id)).size).toBe(actions.length);
  });
});
