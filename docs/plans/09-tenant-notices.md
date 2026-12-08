# Plan 9: Outbound and building-wide notices through the SMS agent

**Ask (Liam, 8 December 2026):** "Tenancy notice records exist for the owner; nothing is sent. Why is this not a part of the SMS agent?" Plus building-wide notices. **Risk:** medium: messages go to many tenants at once, and some notices have legal weight. Live sends stay disabled by `LIVE_CHANNELS_RELEASED = false`.

## Built (8 December 2026)

- Migration `20261211020000_tenant_notices.sql`: `notice_broadcasts`, `notice_recipients`, outbound kind `tenant_notice` (subject `notice_recipient`), `tenancy_notices.served_by`, `channel_contacts.language`, `agent_recent_notice`.
- Owner page **Notices** (property menu): templates (water or power off, someone entering the homes, pest treatment, shared area works, house-rule reminder, copy of a tenancy notice, free text), audience (whole property, rooms or units, tenancies), English and Spanish. The database lists who gets it and who opted out; the owner approves the exact texts (checked by SHA-256), which creates one approved action per tenant with its own execution key.
- Quiet hours: routine notices wait until 8 am where the property is (`holdUntil`); the executor leaves them approved until then. Urgent ones go at once. Live sends stay off.
- Replies within 72 hours: the agents see the notice as context; anything they can't answer goes to the owner as `notice_reply`.
- Not built yet: the per-tenant entry-notice check for "someone will enter" templates (the page shows a warning instead), the "text the tenant a copy" box on the tenancy page (use the "Copy of a tenancy notice" template), and a delivery report beyond sent / not sent.

## Current state on main (`f04db58`)

- `tenancy_notices` (migration `20261205010000`) records a notice to end a tenancy (`given_by` landlord or tenant, `given_on`, `ends_on`, optional document). The owner records it in the tenancy page. Nothing is sent to anyone.
- The only messages the platform starts itself are maintenance ones: the visit text (notice of entry for repairs) and the contractor dispatch, both through `outbound_actions` (`src/intelligence/outbound-approvals.ts`, kinds `contractor_dispatch`, `contractor_message`, `tenant_message`) and the executor (`action-executor.ts`).
- Entry-notice hours are parsed from the lease in code (`src/intelligence/maintenance/scheduling.ts`, `entryNotice`).
- `sms_consent_events` records opt-in and opt-out (STOP) per number. `channel_contacts` with `role = 'tenant'` and `tenancy_space_rights` give who lives where.
- There is no way to message all tenants of a property.

## Design

Two kinds of notice, one sending path.

### 1. One-tenant notices (a copy of a tenancy notice)

- When the owner records or withdraws a landlord notice in the tenancy page, a new **"Text the tenant a copy"** box is ticked by default. The text is fixed per language and kind, for example: "Hi Maria, the landlord has given notice to end your tenancy on 31 March. A copy is here: https://…/d/… Any questions, just text me."
- **A text is a courtesy copy, never the legal service of the notice.** NSW and Spain both set how a termination notice must be given (in writing, by post, in person, or by email with consent; burofax is the norm in Spain). The tenancy page keeps a required "How was it served?" field and says so in plain words. The jurisdiction rules table decides whether SMS may count; for now it never does.
- When the tenant gives notice by text, plan 11 handles it.

### 2. Building-wide notices

The owner writes one notice and it goes to everyone it concerns.

- **Starting points:** templates per kind: water or power shut-off, contractor entry for several homes, pest treatment, fire alarm test, common area cleaning or works, rubbish and recycling days, a house-rule reminder, free text. Each template has fields (date, time window, what to do).
- **Audience:** whole property, chosen spaces (rooms or units from `spaces`), or chosen tenancies. Resolved in code to active tenancies → tenant contacts. The owner sees the list with names before sending.
- **Language:** each tenant gets the notice in their language (`en` or `es` today). The model may draft the wording and translate, but the owner sees and approves **the exact text of every language version** before anything goes out. The model never writes the final text unseen.
- **Entry notices:** if the template is "someone will enter your home", the send time is checked against each tenant's lease entry-notice hours (`entryNotice`). A tenant whose lease needs more notice than the date allows is shown in red and left out until the owner changes the date.
- **Quiet hours:** routine notices are held between 9 pm and 8 am property time. The owner can tick "urgent" (for example water off now) to send at once.
- **Opt-out:** numbers whose last `sms_consent_events` row is `opted_out` are skipped and listed for the owner ("2 tenants won't get this by text: they opted out").
- **Send:** one `notice_broadcasts` row, plus one `outbound_actions` row per recipient of new kind `tenant_notice`, each with its own `execution_key` so a retry never sends twice (audit M12). Owner clicking **Send** approves the whole batch: the broadcast stores the SHA-256 of each approved language text, and the executor refuses a recipient row whose payload hash differs.
- **Delivery report:** the broadcast page shows sent, delivered, failed and skipped per tenant.

### 3. Replies to a notice

- For 72 hours after a notice, an inbound text from a recipient carries the notice id. The director sees "the tenant recently got this notice: …" as context.
- The general agent answers questions from the notice text only ("What time is the water back?" → from the template fields). Anything the notice doesn't say becomes a `notice_reply` hand-off to the owner (plan 8), and the tenant is told only what plan 8 allows.
- Replies like "I can't be home then" on an entry notice become a hand-off too, and the owner sees them on the broadcast page.

### 4. Agent-started notices

The agent never starts a building-wide notice itself. Later, other plans can propose one (for example the maintenance agent proposing "water off tomorrow 9 to 12" for a plumber's job), which lands as a draft for the owner to approve, not a send.

## Schema and migration changes

Forward migration `20261211020000_tenant_notices.sql`:

- `notice_templates` (built-in and owner copies; kind, language, body with placeholders, fields).
- `notice_broadcasts` (property, kind, audience spec, approved texts per language with SHA-256, scheduled_at, urgent, status `draft` → `approved` → `sending` → `done`, approved_by).
- `notice_recipients` (broadcast, tenancy, contact, language, outcome: `queued`, `skipped_opted_out`, `skipped_notice_period`, `sent`, `failed`), linked to the `outbound_actions` row.
- `outbound_actions`: add kind `tenant_notice`, subject kinds `notice_broadcast` and `tenancy_notice`.
- `tenancy_notices`: add `served_by text` (how it was legally served) and `tenant_copy_action_id`.
- Commands: `cmd_create_broadcast`, `cmd_approve_broadcast`, `cmd_record_notice_copy`. Readiness version bump.

## Tests

- Unit: audience resolution (whole property, spaces, ended tenancies left out, opted-out skipped); entry-notice check marks a tenant whose lease needs 48h when the date is 24h away.
- Unit: the executor refuses a recipient whose payload hash differs from the approved text; a retried send keeps its execution key.
- Unit: quiet-hours hold for routine, none for urgent.
- Unit: a reply within 72h gets notice context; an unanswerable reply opens one `notice_reply` hand-off.
- pgTAP: only owners and editors can approve; RLS on all three tables.
- Acceptance: owner records a landlord notice, ticks the copy, and the outbound action is created (and stays unsent while live sends are off).

## Open questions

1. Should building-wide notices also go to people who are not tenants (a co-living house manager, cleaners)? The plan sends only to tenant contacts.
2. Does Liam want a "repeat" option (bin day every Tuesday)? Left out for now.
3. Spanish and English only for now. Any other language needed?

## Overlap with Sol's Phase 2 policy

Sol's rule is that a message goes out only after the owner approves its exact text. This plan follows it: the owner approves every language version before the batch sends. No notice is sent automatically.
