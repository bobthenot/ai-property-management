# Maintenance dispatch: photos, the maintenance person, and the visit

Once the SMS maintenance agent logs a request, the agent gets a maintenance person to come and books the visit. The tenant is asked nothing more until they're told the time. Code lives in `src/intelligence/maintenance/` (`dispatch.ts`, `dispatch-store.ts`, `scheduling.ts`, `photos.ts`, `job-page.ts`). Migration: [`20261204000000_maintenance_dispatch.sql`](../../supabase/migrations/20261204000000_maintenance_dispatch.sql) (schema contract `2026-12-04.m3-maintenance-dispatch`). Tests: `tests/unit/sms/maintenance-dispatch.test.ts`, the photo cases in `tests/unit/sms/maintenance.test.ts`, and [`08_maintenance_dispatch.test.sql`](../../supabase/tests/database/08_maintenance_dispatch.test.sql).

> **Retired in Phase 2 (3 December 2026):** a contractor is contacted only after a member (editor or above, since 5 December) approves the exact message (`outbound_actions`, [phase-2.md](../platform/phase-2.md)). The paragraph below is the earlier decision, kept for history; the flow table describes the current behaviour.

Decision (Liam, 2026-12-03): **never ask, always send.** Every logged request goes straight to the matching contact, and the owner gets a copy of each step. The table keeps an `awaiting_owner` status for a future per-property "ask me first" setting.

## The flow

| Step | What happens | Decided by |
| --- | --- | --- |
| Photos | MMS images are downloaded at once (provider links expire), checked by their bytes (JPEG, PNG, GIF, WebP, HEIC), up to 5 per text and 10 MB each. The model sees the ones it can read. Once the request exists they go to the private `maintenance-photos` bucket, keyed workspace/property/request/photo. | Code |
| Offer | The first contact from `agent_maintenance_contacts_for` (owner's priority order) who can be reached by text or email is prepared an offer: what, where, access, pets, a job link and a reply code. The tenant's number is never sent. The attempt waits as `awaiting_owner` and the owner is asked to approve the exact message in Property OS. | Code |
| Approve | Urgent and emergency jobs at a property whose owner granted the standing rule ("Send urgent jobs automatically" on the property page; `dispatch_mandates`) are approved by the runtime at once (`agent_mandate_approve_outbound_action`: the database checks the rule against the request's stored urgency and records the owner who granted it) and sent; the owner gets a copy. Routine jobs, and every job without the rule, wait: approved, the runtime sends it once (`executeApproved`). Declined: the next contact is prepared for approval. Not approved in time (at least 1 hour; the reply wait for longer jobs): the owner is told it is still unassigned and, for urgent and emergency jobs, the tenant is told the landlord is arranging it. | Owner (or the owner's standing rule), then code |
| Wait | After sending: 15 minutes for an emergency, 2 hours urgent, 24 hours routine. NO, a send failure, or no answer moves on to the next contact (up to 5), again for approval. Nobody left: the owner is asked to arrange it. | Code (`tick()` every minute) |
| YES | The agent asks when they can come, giving the earliest time the lease allows and the tenant's times. | Code |
| Time | A small model reads their answer ("thu 9-11") into a window. Code checks it: a real time, at most 8 hours long, within 30 days, and after the notice of entry. A time outside the tenant's times is sent back unless the tenant said someone may go in while they're out. | Model reads, code checks |
| Booked | The visit is stored, the tenant gets the notice of entry, the maintenance person gets a confirmation, the owner gets a copy, and the tenant's conversation keeps the time for status questions. | Code |

Anything else a maintenance person texts (a question, a reply after booking) is forwarded to the owner, and they're told it was. A tenant who says the booked time doesn't work is told the landlord will rearrange it, and the owner is alerted; the agent doesn't rebook on its own.

## Notice of entry comes from the lease

`entryNotice()` reads the lease rules on `entry_and_access` and `repairs_and_maintenance` (from `npm run lease:extract`, rejected rules skipped) and takes the longest notice they state ("24 hours", "two days", "48 hours"). Code parses the number, not a model. The tenant's text quotes the clause:

> Repair visit booked (ref 3F9A2C): Ana Plumbing will come Tuesday 8 December, between 10:00 and 12:00. This is your notice of entry under your lease (Clause 7), which asks for 24 hours' notice. If that doesn't work, reply here.

If the lease says nothing, 24 hours applies and the owner's copy says so, to check it suits local law. Emergencies need no notice: the tenant is told the person is on the way.

## The job link

`PUBLIC_BASE_URL/j/<token>` opens a page with the job details, photos (signed links, one hour) and buttons to accept or decline, then a time picker. Buttons are POST forms, because email scanners open every link. The token is 24 random bytes; only its SHA-256 is stored. Once a job is declined, timed out or cancelled, the page shows nothing about it. Email jobs need the link (there is no inbound email yet); SMS jobs work with reply codes alone.

## Settings

`PUBLIC_BASE_URL`, `SCHEDULE_MODEL`, `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_LIVE_SENDS`, `EMAIL_ALLOWED_ADDRESSES` (see `.env.example`). Same gates as every text: nothing is sent unless live sends are on and the number or address is allowlisted. The maintenance person's number must be on `SMS_ALLOWED_NUMBERS` on the test line.

## Database

- `maintenance_photos` (append-only): one row per stored photo, unique per request and evidence ref.
- `maintenance_dispatches`: one row per attempt, with status (`awaiting_owner` until approved, `owner_declined`, `sent`, `accepted`, `scheduled`, `declined`, `timed_out`, `failed`, `cancelled`), reply code, token hash, deadline, visit window and the notice hours it was booked with. One open attempt per request.
- `maintenance_dispatch_events` (append-only): what happened, each also an audit and domain event (`maintenance_dispatch.<kind>`). Event details hold reasons and notice hours, never names, numbers or message text.
- Commands (service key only): `agent_save_maintenance_photo`, `agent_maintenance_photos`, `agent_open_dispatch`, `agent_update_dispatch`, `agent_find_dispatch` (by reply code, link token, or sender), `agent_maintenance_dispatches`.
