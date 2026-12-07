# Operations (Priority 4): maintenance cases, approvals, inbox, deadlines, required actions

> **Phase 2 (3 December 2026):** persisted and integrated. Cases, reports, quotes and one outbound-action approval lifecycle are tables and commands (`20261205020000_operations_and_approvals.sql`, `20261205030000_review_fixes.sql`). Nothing is sent without a member (editor or above) approving the exact payload, and sending uses the fake provider only. The status line below describes the pre-integration branch. See [phase-2.md](phase-2.md).

Module: `src/modules/cases/`. Panels: `src/ui/operations/operations-panels.tsx`. Tests: `tests/unit/cases/` (the seven maintenance scenarios, deadlines, inbox and required actions).

**Status: domain logic and synthetic fixtures only.** Nothing is persisted. No message is sent, no contractor is contacted, nothing is paid. Inbox items are simulated.

## Relationship to Liam's work (no duplication)

| Liam (PRs under consolidation) | This module |
|---|---|
| Inbound SMS/email, maintenance intake agent, `maintenance_requests` (collecting → logged) | Consumes a logged request as a `CaseReport` (`source.kind = "maintenance_request"`) |
| `maintenanceProposalV1` | Same category vocabulary; `source.kind = "maintenance_proposal"` keyed by its idempotency key |
| `maintenance_contacts`, `maintenance_dispatches` (`awaiting_owner`, `sent`, …), live-send gate | Reads dispatch status as input (`recordDispatchStatus`) and raises "approve contacting…" for `awaiting_owner`. Never sends |
| Agent entry points | Not modified. No new standalone agent |

## Cases

A case keeps three things apart, because they resolve at different times and are decided by different people:

| Dimension | Values | Who changes it |
|---|---|---|
| Repair status | reported → triaged → awaiting quote → awaiting approval → approved → scheduled → completed → closed (or cancelled; completed can reopen) | Owner commands. The domain model (`recordDispatchStatus`, TypeScript) moves an approved case to scheduled when a dispatch is scheduled, but the database does not do this yet, so a member updates the case. Nothing infers completion |
| Responsibility | not assessed / proposed / agreed / disputed | An agent may only **propose**; agreeing or recording a dispute is the owner's record |
| Impact | affected tenancies with a basis: exclusive space, shared space, whole premises, reported by, location unknown | Derived deterministically from location and space access |

**Impact rules.** An exclusive right affects that tenancy. A shared space affects every tenancy with access. A space inherits access from its nearest ancestor, so a bathroom inside Room A affects Room A. With no room-level rights recorded (a whole-house lease), the whole tenancy is affected. An unknown location affects nobody yet: the reporter is listed, and the owner is asked "where is it?". Room-level access comes from the optional occupancy extension or owner entry.

**Intake and duplicates.**
- A redelivered event (the same request ID or proposal key) is recorded once.
- A new report joins an open case only if it has the same category **and** an overlapping space or asset. Anything else opens a new case, which the owner can merge (`mergeCases`).
- Safety signals (gas, fire, flood…) raise urgency to emergency. The signals come from Liam's deterministic safety screen, not a model.

**Approvals.**
- Quotes are approved or declined only with `confirmedByOwner: true`. Expired quotes cannot be approved.
- Approving one quote supersedes the other open ones.
- Approval records a decision. It does not contact anyone: sending goes through the central executor (ADR-0004), which is not built.

**Expenses.** `expenseForApprovedQuote` produces a `money.Expense` linked to the case. It is `estimated` until paid, `disputed` if responsibility is disputed, and shows a missing invoice as missing.

### The seven scenarios (tests/unit/cases/scenarios.test.ts)

1. Broken fridge in the shared kitchen: all three room agreements are affected through the shared space.
2. Private bathroom leak inside Room A: only Room A. The whole-house NSW lease is affected as "whole premises".
3. Uncertain source: the location is unknown and not guessed. The owner's triage confirms it, and unknown spaces are refused.
4. Several tenants report the same fault: one case with several reports. A different fault in the same room is a new case.
5. Completed repair with disputed liability: the repair closes, the dispute stays open as its own required action, and the expense is marked disputed.
6. Duplicate event: recorded once.
7. Contractor dispatch requiring approval: `awaiting_owner` creates an urgent "approve contacting…" item. Approval needs explicit owner confirmation, an expired quote is refused, and a scheduled dispatch never completes a repair.

## Inbox

`InboxItem`s are simulated or owner-entered here. A sender is linked to a tenancy only by the platform's identity resolver, never guessed from a handle. Items are linked to a case, tenancy or document, or archived; nothing replies.

## Deadlines and reminders

Sources are kept distinct:

- **contract**: dates in the confirmed agreement (fixed-term end, notice end);
- **rule**: a jurisdiction rule, versioned, with a review status;
- **operational**: quote expiry, the owner's own targets.

Every rule today is `draft_unreviewed`, for example `AU-NSW.bond_lodgement` v`2026-12-03.draft`. It is shown as "check the rule", is a placeholder until reviewed, and is not legal advice. Contractual terms are not treated as automatically lawful: obligations carry a `lawfulnessReview` status (tenancy domain). `remindersDue` classifies deadlines as overdue, due soon (≤ 3 days) or upcoming (within the window).

## Required actions

`requiredActions` builds the owner's Overview list from the other modules' outputs:

- pending term reviews;
- tenancy attention;
- overdue rent (based on recorded payments only, with "check the bank before contacting anyone");
- unmatched payments;
- emergencies;
- cases to triage or locate;
- quotes and dispatches awaiting the owner;
- disputed responsibility;
- new inbox items;
- deadlines;
- expenses without invoices.

It is sorted by priority, then due date, with duplicates removed: a fixed-term end shows once.

## Persistence later (proposed, not built)

These would be additive migrations after consolidation:

- `maintenance_cases` (referencing Liam's `maintenance_requests` by id);
- `case_reports`, `case_quotes`, `case_impacts`, `case_events`;
- approval records written by command wrappers with audit and outbox, as for M1.

Dispatch stays in Liam's tables.
