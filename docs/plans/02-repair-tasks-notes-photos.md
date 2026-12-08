# Plan 2: Repair tasks with notes and photos

**Ledger:** TRI-011 (assignable tasks) and TRI-013 (case notes, photos and verified closure), Sol's PR #21. **Workflows:** 3 (unpaid rent becomes a follow-up task), 5 (Cleaning & inspection verifies and attaches a photo), 7 (repair completion is verified). **Risk:** high: new schema and a new kind of staff participation.

## Goal

1. **Tasks.** Someone can be given a piece of work with a due date, see it, and mark it done: chase rent for room 3, inspect the leak in the kitchen, confirm the boiler repair.
2. **Case notes.** After a case is opened, members and staff add notes over time; the case keeps a timeline.
3. **Photos after opening.** A photo can be added to a case at any point (by a member on the web, or by staff and the contractor by message), not only in the tenant's first report.
4. **Confirmed close.** A repair is closed only after someone other than the contractor confirms it is fixed, usually Cleaning & inspection, with a note and ideally a photo.

## Current state on main

- `public.maintenance_cases` has `repair_status` (`reported`, `triaged`, `awaiting_quote`, `awaiting_approval`, ..., `completed`, `closed`, `cancelled`) and `completed_on`. `update_maintenance_case` lets any editor move it to closed, with no confirmation (gap analysis, workflow 7).
- `public.case_reports` links tenant requests to a case (append-only), and `case_quotes` holds quotes. There is no free-text note on a case.
- Photos exist only for tenant SMS reports: bucket `maintenance-photos` and table `maintenance_photos` (migration `20261204000000`), written by the agent runtime. Members cannot upload a photo to a case.
- No task concept exists. The overdue-rent alert is computed on each Overview view, with no assignee and no "done".
- Roles are workspace-wide (`owner`, `admin`, `editor`, `viewer`); staff such as Cleaning & inspection have no narrower role (TRI-012).

## Design

### Tasks

- A task has a kind (`rent_follow_up`, `inspection`, `repair_verification`, `purchase`, `general`), a subject (a case, a tenancy, or a supply list from plan 3), an assignee, a due date and a status (`open`, `done`, `cancelled`).
- The **assignee is a party**, not only a member. Cleaning & inspection and the contractor work by WhatsApp or SMS (gap analysis answer 1), so a task can be assigned to a staff party reachable through a channel contact. Members see and complete tasks on the web; staff complete them by message once plan 4 and the live-channel gate allow it.
- Some tasks are created by the system: an overdue rent (workflow 3) creates one `rent_follow_up` for Local operations; a case moving to `completed` creates one `repair_verification`. Both are idempotent per subject.
- The Overview's "required actions" list reads tasks instead of computing alerts.

### Case notes and timeline

- `case_notes` is append-only: author (member or party), body, optional photo ids, created at. Corrections are new notes.
- The case page shows one timeline: reports, notes, photos, quotes, dispatch events and status changes, in order.

### Photos

- Reuse the bucket `maintenance-photos` and table `maintenance_photos`. Add a `case_id` and a `source` (`tenant_sms`, `member_upload`, `staff_message`, `contractor_message`), so there is one photo store, not two.
- Members upload through the same reserve, signed upload, finalise pattern as documents (`docs/platform/consolidation.md` §4), with a size limit and image types only.
- Staff and contractor photos arrive by message and are attached by the agent to the open case or task they reply to.

### Confirmed close

- New status path: `completed` (the contractor says it is done) leads to `verified` (someone confirms) and then `closed`.
- `close_maintenance_case` requires a verification note, from a party other than the contractor who did the job. An owner may override with a reason (audited), for jobs nobody can inspect.
- Contractor "done" messages are recorded as notes and move the case to `completed`; they never close it.

## Schema and migration changes

Forward migration `2026120903xxxx_tasks_and_case_notes.sql`:

- `public.tasks` (workspace, property, kind, subject_kind, subject_id, assignee_party_id or assignee_user_id, due_on, status, created_by, done_by, done_at, done_note, version), with composite FKs carrying `workspace_id` like every scoped table, and RLS for members (select only).
- Commands: `create_task`, `complete_task`, `cancel_task`, `reassign_task` (editor or above); `agent_complete_task` for staff replies (agent runtime, bound scope per plan 4).
- `public.case_notes` (append-only via `private.reject_mutation()`), commands `add_case_note` and `agent_add_case_note`.
- `maintenance_photos`: add `case_id`, `source`, `uploaded_by`; new member upload commands with storage policies limited to the workspace prefix.
- `maintenance_cases.repair_status`: add `verified`. The existing check constraint is in a released migration, so drop and recreate it in the new migration rather than editing the old file. Add `verified_by`, `verified_at`, `verification_note`.
- A trigger or command change so closing needs `verified` (or the owner override).
- Bump the readiness version.

## Tests

- pgTAP: closing without verification fails; the contractor cannot verify their own job; the owner override needs a 10+ character reason and is audited; notes are append-only; tasks are idempotent per subject.
- Security: members of another workspace cannot see tasks, notes or photos; a viewer cannot create tasks; storage refuses uploads outside the workspace prefix.
- Unit: the overdue rent task appears once, closes when the payment is recorded.
- Acceptance: extend steps 11 to 16 with a contractor "done" note, a verification with a photo, then close.

## Open questions

1. Who confirms repairs today, and are photos taken? (Operator question 3 in the gap analysis.) The design assumes Cleaning & inspection.
2. Staff access (TRI-012): do staff need any web screen, or only messages? The plan assumes messages first, with desktop accounts only for the Owner, Local operations and the founders.
3. Should tasks notify the assignee by message as soon as live channels open, or only appear in a daily digest?

## Overlap with Sol's PR #21

This is TRI-011 and TRI-013 in Sol's ledger, which says both wait for "approval of the design and the schema change (high risk)" and for observing current practice. This plan is that design for review. Sol's `CLAUDE.md` rule "discovery first" means the schema should not be built until the operator questions above are answered.
