# Plan 8: Owner hand-offs that really reach the owner

**Ask:** shared groundwork for plans 9 to 12. Liam's 8 December list (complaints, move-out, renewals, notices) all end with "the SMS agent passes this to the owner". Today that pass does not happen. **Risk:** medium: it changes what tenants are promised, but nothing is sent while `LIVE_CHANNELS_RELEASED = false` (`src/integrations/policy.ts`).

This plan fixes audit finding **H3** (`/mnt/project-files/audit/AUDIT_REPORT.md`, 8 December): "Tenants are told 'passed to the landlord', but nothing notifies the landlord."

## Built (8 December 2026)

- Every tenant hand-off now opens a typed item in the owner's SMS inbox (plan 14's `OwnerDesk.handoff`): `TestLineResponderOptions.ownerHandoffs`, wired in `scripts/sms-test-line.ts` and the playground. Kinds come from the sub-agent: `lease_question`, `complaint`, `move_out_notice`, `renewal_request`, `notice_reply`, else `general`; the item carries the tenant's number, the conversation, what the tenant was told, and the record (subject) it is about.
- The audit thread's H3 rule is kept: the tenant hears "passed on" only if the item was saved or the owner was texted. If the inbox item can't be saved, the app review flag and the owner text are the fallback; if nothing worked, the tenant is told to contact the landlord directly.
- Not built: the code-answered "any update?" for general hand-offs (only complaints, move-outs and renewals answer it in code).

## Current state on main (`f04db58`)

- The general agent sets `needsLandlord` and a `landlordNote` (`src/intelligence/agents.ts:91-103`). `FOLLOW_UP_PROMISE` forces the flag when the reply promises a follow-up, and the model-failure fallback says "I've passed it to the landlord."
- `test-line-responder.ts` passes the flag on; the only consumer is `scripts/sms-test-line.ts:195`, which logs "flagged for the landlord". No table stores it, the owner gets no text, and the owner app shows nothing. The `LEASE_NOT_FOUND` path does not set the flag at all.
- Working pieces to reuse:
  - `OwnerNotifier` (`src/intelligence/owner-notifier.ts`) sends an owner or backup text and returns `sent: true` only when it was really sent. Its header already says "callers must not tell a tenant the owner was told unless notify() returned sent: true".
  - Legal cases (`legal_cases`, migration `20261203220000`) already do open → alert owner → remind → backup with `owner_alerted_at` and `owner_acknowledged_at`. That is the pattern.
  - The owner inbox page (`src/app/w/[workspaceId]/inbox/`) lists approvals; `src/modules/cases/inbox.ts` has an `InboxItem` shape that is still fixtures only.

## Design

### 1. One owner inbox item for everything the owner must answer

Plan 14 (owner agent, [PR #27](https://github.com/bobthenot/ai-property-management/pull/27), section 5) owns the owner side: tables `owner_inbox_items` and `owner_inbox_events` (migration slot `20261210010000`) that the owner agent texts the owner about, and that carries the owner's typed answer back (approve, reject or a reply text, read with `agent_owner_item_answer(item_id)`). Every tenant-side hand-off in plans 8 to 13 writes one of these rows through `agent_open_owner_item(...)`. This plan does not add a second table.

What the tenant side needs from that table (agreed with plan 14 on 8 December):

| Need | Field or rule |
|---|---|
| Kinds | `general`, `lease_question`, `notice_reply` (plan 9), `complaint` (plan 10), `move_out_notice` (plan 11), `renewal_request` (plan 12), `notice_approval` (agent-proposed notice drafts only), `screening_decision` (plan 13) |
| Who asked | `conversation_id`, `tenancy_id` (null when the sender is not a verified tenant), `contact_address` |
| What it belongs to | `subject_kind`, `subject_id`: the complaint, move-out or renewal row |
| Summary | Plain one-liner written in code from the agent's structured output (not the model's free text), max 300 chars |
| Delivery truth | `owner_alerted_at`, `backup_alerted_at`, `owner_acknowledged_at`, `last_alert_error`, as on `legal_cases` |
| No duplicates | One open item per (conversation, kind, subject). A second text on the same topic appends an event instead of opening another item. |
| Tenant changed their mind | status `withdrawn` |

If plan 14's design changes, this plan follows it; the rules in section 2 stay the same whichever table holds the row.

### 2. The order of operations in the responder

1. Sub-agent returns `needsLandlord` (or a typed hand-off from plans 10 to 12).
2. **Save first:** `agent_open_owner_item(...)` writes the row. If that fails, the tenant gets the fixed text "Sorry, something went wrong on my side. Please call or text the landlord directly." No promise.
3. **Alert:** `ownerNotifier.notify({ kind: "handoff_new", caseId, text })`. The text is short and has a link to the hand-off in the app: "Maria (Apt 2B) asked about renewing her lease. Open: https://…".
4. **Then reply:** the tenant hears "I've passed it to the landlord" **only** when the alert returned `sent: true`. If the row is saved but the alert failed, the reply is "Got it, I've noted that for the landlord." and the retry job below keeps trying. If both owner and backup alerts fail for 30 minutes, the tenant gets one more text: "I haven't been able to reach the landlord yet. If it's urgent, please call them directly."
5. A code check (extend `FOLLOW_UP_PROMISE`) rewrites any sub-agent reply that promises a follow-up when step 3 did not return `sent: true`. The model cannot make the promise on its own.

### 3. Reminders and backup

- A timer (the same tick as the legal case reminders) re-alerts the owner after 24 hours unacknowledged and alerts the backup contact after 48 hours, if one is set. Times are per kind: `complaint` with "happening right now" uses 2 hours and 6 hours instead.
- The owner acknowledges by opening the link (POST-only button, like the job page) or in the app. Acknowledging stops reminders; it does not tell the tenant anything.
- Timer errors are caught and logged (audit H5: an unhandled rejection crashes the runtime).

### 4. Owner side

Plan 14 decides how the owner is texted and answers. In the app:

- Inbox gets a **"Tenants waiting on you"** card listing open hand-offs, newest first, with kind, tenant, summary, age and alert status ("texted you 2h ago", "couldn't text you: number not on the allowed list").
- Each hand-off has three buttons: **Reply to tenant** (writes a `tenant_message` outbound action the owner approves by sending), **Mark handled** (resolved, optional note) and **Open** (the complaint, move-out or renewal page).
- The tenant's later "any update?" is answered from the hand-off status in code: "Not yet, the landlord has it." or "The landlord has seen it." Never a made-up update.

### 5. Every existing hand-off path is moved onto this

- General agent `needsLandlord` (all three branches, including refusal and fallback).
- Lease agent "I'll check with the landlord" (today `LEASE_NOT_FOUND` sets nothing; it becomes a `lease_question` hand-off).
- Maintenance visit clash (`test-line-responder.ts:318`) keeps its alert but also writes a row, so it shows in the inbox.
- Legal cases and safety incidents keep their own tables and timers (they have stricter rules); the inbox card shows them alongside so the owner has one list.

## Schema and migration changes

None of its own. It depends on plan 14's migration `20261210010000` (`owner_inbox_items`, its events table and `agent_open_owner_item`). If that plan is not built first, this plan adds the table in the same slot with the fields above, and plan 14 extends it later.

## Tests

- Unit: each `needsLandlord` branch writes one row and calls `notify` once; a second text on the same topic appends an event, no second row or alert.
- Unit: with `RecordingOwnerNotifier({ sent: false })` the tenant reply contains no "passed it on" phrase; with `sent: true` it does.
- Unit: save failure gives the fixed "call the landlord directly" text and no notify.
- Unit: reminder at 24h, backup at 48h, none after acknowledge; a throwing notifier does not crash the tick.
- pgTAP: RLS (other workspace cannot read), scope checks, one-open-per-subject index.
- Acceptance: a playground text that needs the landlord shows up in the owner inbox with "texted you" status.

## Open questions

1. Should the owner also get hand-offs by email once the email channel comes back? Today only SMS and the app.
2. Is 24h / 48h right for routine hand-offs, or does Liam want a daily digest instead of one text per hand-off?
