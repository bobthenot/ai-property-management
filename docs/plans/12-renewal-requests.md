# Plan 12: Lease renewal requests passed to the owner

**Ask (Liam, 8 December 2026):** "Lease renewal conversation: not started. Owner-side renewals exist (new lease version), nothing tenant-facing. The SMS agent should pass this along to the owner." **Risk:** low to medium: the agent only passes requests on; rent and terms are always the owner's call.

## Built (8 December 2026)

- Code spots renewal requests (renew, stay on, another year, renovar, quedarme), opens a `renewal_requests` row and an owner item `renewal_request` straight away, and asks one question ("Are you hoping for another 12 months, or something different?") unless the term was already given. A rent question is added to the request: "That's up to the landlord".
- Migration `20261211050000_renewal_requests.sql`: `renewal_requests`, `renewal_request_events`, `agent_open_renewal_request`, `agent_record_renewal_reply`, `cmd_answer_renewal_request`.
- Owner page **Tenant requests**: offer or not renewing, with the complaint reminder.
- Not built: the pre-filled renewal offer with the rent filled from the draft lease version, the tenant's yes to an offer by text, and the owner-started "ask the tenant if they want to stay".

## Current state on main (`f04db58`)

- Owner side: a renewal is a new confirmed lease version (`renewTenancy` in `src/modules/records/tenancy/lifecycle.ts`). `tenancyAlerts` already raises "Fixed term ends in N days. Decide whether to renew, continue periodically or end it." Acceptance step 17a covers a renewal.
- Tenant side: "can I renew?" goes to the lease agent, which can only quote the lease's end date or renewal clause. Nothing reaches the owner.

## Design

### 1. Tenant asks

- Renewal questions use the lease topic `move_out_and_notice` (plus `rent_and_payments` for rent); a code check on the tenant's words (renew, stay on, another year, *renovar*, *quedarme*) marks them as a renewal request. When the tenant asks to renew, stay on, or asks about next year's rent, a small `src/intelligence/renewals/` step takes over after the lease answer.
- The agent asks **one** question to make the request useful: "I'll ask the landlord. Are you hoping for another 12 months, or something different?" Code records the answer (term wanted, any questions such as rent or changes) and stops asking.
- A `renewal_requests` row and an owner inbox item of kind `renewal_request` (plan 8) are created, with the lease end date, current rent and the tenant's words. The tenant hears only what plan 8 allows ("I've passed it to the landlord" only when the alert was sent).
- **The agent never** quotes a new rent, says whether the owner will renew, or negotiates. "Will the rent go up?" → "That's up to the landlord. I've added your question to the request."

### 2. Owner answers

From the inbox item the owner picks one:

- **Offer a renewal:** opens the existing renewal screen pre-filled (new term, rent, start date). Saving it as a draft version, the owner writes or picks the offer text and approves it ("The landlord is happy to renew for 12 months from 1 April at €950 a month. Want to go ahead?"). Because it changes rent or terms, approval uses the one-time code from plan 14 (owner agent). The rent figure in the text is filled from the draft version in code, so text and record can't differ.
- **Not renewing:** the owner picks a message; if it is a landlord notice to end the tenancy, the app sends them to the notice screen (plan 9 copy, plan 11 move-out). The plan 10 protected-activity warning shows if the tenant complained recently.
- **Reply:** a free text the owner approves (`tenant_message`).

### 3. Tenant accepts

- "Yes" to an offer → the request moves to `accepted` and the owner is told. The **lease itself** is still signed outside the agent (owner uploads the signed renewal, or a later e-sign plan). The draft version is confirmed by the owner, using the existing flow; the agent never confirms a lease version.
- "No" or "let me think" → `declined` or left `offered`; a reminder text after 7 days only if the owner ticked it.

### 4. Owner starts it (optional)

90 days before the fixed term ends (setting), the owner's existing "Fixed term ends" alert gets a button **"Ask the tenant if they want to stay"**. It drafts a short text ("Your lease ends on 31 March. Are you planning to stay on?") that the owner approves; the reply lands in a `renewal_requests` row like section 1.

## Schema and migration changes

Forward migration `20261211050000_renewal_requests.sql`:

- `renewal_requests` (tenancy, conversation, initiated_by `tenant`/`owner`, term_wanted text, tenant_questions text, lease_ends_on, status `requested` → `offered` → `accepted`/`declined`, or `not_renewing`/`withdrawn`; offer_version_id linking the draft lease version; offer_action_id linking the approved `outbound_actions` row).
- Commands: `agent_open_renewal_request`, `agent_record_renewal_reply`, `cmd_offer_renewal` (checks the offer text's rent matches the draft version).
- Readiness version bump.

## Tests

- Unit: "can I renew?" opens one request and asks one question; "will rent go up?" never produces a number.
- Unit: an offer text's amount comes from the draft version; a mismatch is refused by the command.
- Unit: accept/decline transitions; the agent never calls the confirm-version command.
- Acceptance: tenant asks → inbox item → owner offers → tenant says yes → owner confirms the new version (extends step 17a).
- Eval: four renewal conversations (simple yes, rent question, wants 6 months, owner-started).

## Open questions

1. 90 days before end for the owner prompt: right for Spain and NSW? (Both have rules on notice for rent increases and ending terms; the jurisdiction table should set it.)
2. Should a tenant's "yes" to an offer be captured as a plan 7 signed form instead of a text?
