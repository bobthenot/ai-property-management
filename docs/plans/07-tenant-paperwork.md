# Plan 7: Agent-sent paperwork for tenant requests

**Ask (Liam, 7 December 2026):** "We need to create a way for the agent itself to send paperwork. IE when we asked our landlord if we could have a dog he sent us paperwork to fill out where we agreed to be responsible for all damages related to the dog etc. But there are many other scenarios where you would need another approval."

**Status (8 December 2026):** built on branch `claude/tenant-paperwork-plan` (local, no PR). See "What was built" at the end.

**Risk:** medium. The tenant signs something with legal weight, so the words they sign must always be ones the owner approved, and the decision always stays with the owner. Live sends stay disabled by `LIVE_CHANNELS_RELEASED = false` (`src/integrations/policy.ts`); the link page works locally and in the playground.

## What it should feel like

> **Tenant:** can I get a dog?
> **Agent:** Yes, pets are OK with the landlord's sign-off. Want me to send you the pet form?
> **Tenant:** yes please
> **Agent:** Here it is: https://…/f/7Kq2… It takes about 2 minutes. I'll pass it to the landlord as soon as you sign.
>
> *(tenant fills in the dog's name, breed, weight, vaccination photo, reads the agreement, types their name, ticks "I agree")*
>
> **Owner, in the app inbox:** "Maria (Apt 2B) asked to keep a dog: Luna, Labrador, 28 kg. She signed the pet agreement." **Approve** / **Decline** / **Ask a question**
>
> **Agent, after Approve:** Good news, the landlord said yes to Luna. Here's your signed copy: https://…/f/7Kq2…/copy

## Current state on main (`b6eab27`)

- Lease rules already carry `effect = needs_consent` (`src/integrations/contracts/lease-rules.ts`, `RULE_EFFECTS`), described to the extractor as "the tenant must ask the landlord first". Pets, subletting, long guest stays and alterations come out of the 2434 Fulton lease this way.
- The lease agent answers from those rules and, after PR #23's style change, ends with a natural question such as "Want me to ask the landlord for you?" Nothing happens when the tenant says yes: there is no request, no alert and no form (also noted in plan 6's follow-ups).
- `outbound_actions` (migration `20261205020000`) is the propose → approve → begin → finish lifecycle with the payload hash bound at approval. Kinds today: `contractor_dispatch`, `contractor_message`, `tenant_message`.
- `documents` (migration `20261203230000`) stores files per property with `document_kind in ('lease', 'other')` and `source_kind in ('upload')`.
- The job page (`src/intelligence/maintenance/job-page.ts`, `/j/<token>`) is the pattern for a tokenised page: hashed token in the database, POST-only actions (email scanners open every link), `noindex`, `no-referrer`, works on a phone.
- `dispatch_mandates` (migration `20261208010000`) is the pattern for an owner-granted standing rule.

## Design

### 1. Request types

A **request type** is one kind of thing a tenant can ask permission for. Built-in starter set (owner can switch each off, rename it, or add their own):

| Type | Typical form asks for | Typical agreement |
|---|---|---|
| Pet | species, breed, weight, name, vaccination proof (photo) | tenant pays for pet damage, cleaning, noise complaints; pet deposit or rent if the owner sets one |
| Sublet or room-mate | who, dates, contact, ID check consent | original tenant stays responsible for rent and damage |
| Long-stay guest | who, dates | guest follows house rules; becomes an occupant after N days |
| Alterations | what (paint, shelves, TV mount), where, photos, who does it | restore on move-out or leave in place, at tenant's cost |
| Appliance or equipment | what (washer, AC unit, satellite dish), installer | install and damage at tenant's cost |
| Lock or key change | reason, number of keys | owner gets a key |
| Early move-out | requested date, reason | fees and notice per the lease |
| Parking or storage | vehicle or items, dates | fee, liability |

The lease agent links a `needs_consent` rule to a request type by topic (the director topic plus the rule's subject: `pets` to Pet, `subletting` to Sublet, and so on). An owner can also map a rule by hand. A request type with no lease rule behind it still works: the tenant can ask, and the agent offers the form.

### 2. Form templates (the paperwork itself)

Each request type has one **form template** per property (or per workspace as the default):

- **Questions**: a short list of fields: text, number, date, yes/no, choice, photo or file.
- **Agreement text**: the paragraphs the tenant agrees to. Two ways to get it:
  1. **Starter text** we ship per type, plain-English and editable. The owner reads and edits it in the app.
  2. **Owner's own document**: the owner uploads their existing PDF addendum (like the one Liam's landlord sent). The tenant reads the PDF on the page and signs below it.
  A model may help draft or simplify the starter text in the editor, but **no template goes to a tenant until the owner has published it**. Published templates are versioned and immutable; editing makes a new version.
- **Optional fee line** (for example a pet deposit): shown as text only. Collecting money is out of scope.

### 3. The tenant's form page (`/f/<token>`)

- Same build as the job page: tokenised link (only the hash is stored), POST-only, `noindex`, `no-referrer`, phone first, Spanish and English (from the tenant's language).
- Shows the property, the request in one line, the questions, then the agreement text (or the embedded PDF), then **Sign**: full name typed, a box "I have read and agree", and a button.
- On submit we store the answers, the typed name, the time, IP and user agent, the template version, and the SHA-256 of the exact agreement text the tenant saw. The page then shows "Sent to the landlord" and a link to a copy.
- Links expire after 14 days. One reminder text after 3 days if unsigned, then nothing.

### 4. The owner decides

- A signed form creates an inbox item for the owner: one plain line (who, what, key details), the answers, photos, and the signed agreement. Buttons: **Approve**, **Decline** (optional reason), **Ask a question** (sends the tenant a text in the agent's voice, owner-approved like any `tenant_message`).
- **Approve** adds the owner's acceptance (name and time) and produces the final PDF: agreement text, answers, both signatures, audit footer (template version, hash, times). It is stored as a `documents` row with `document_kind = 'agreement'`, `source_kind = 'generated'`, linked to the tenant and the request. The tenant gets a short text with a link to their copy.
- **Decline** sends a kind, short text drafted by the agent and approved by the owner. The agent never says "approved" or "declined" on its own.
- Every step is in the audit trail.

### 5. When does the form go out?

Two options (see open question 1):

- **A (recommended): automatic for published templates.** Sending the form only hands the tenant the owner's own pre-approved paperwork; it commits the owner to nothing. The agent sends it as soon as the tenant says yes, under a recorded per-property setting, like the dispatch mandate. The owner still makes every decision.
- **B: owner approves each send.** The form link waits in the inbox as an `outbound_actions` row of kind `tenant_form` until the owner clicks Send.

Either way the send is an `outbound_actions` row of the new kind `tenant_form`, so payload hashing, begin-once and audit work as today.

### 6. Owner-started forms

The owner can send any published form from the tenant's page in the app (for example a renewal or a move-out checklist). The agent texts the link in the same style.

## Schema and migration changes

Forward migration `2026120907xxxx_tenant_paperwork.sql`:

- `consent_request_types` (workspace-level catalogue, starter rows seeded per workspace on first use): key, names (en, es), enabled, lease-rule subject mapping.
- `consent_form_templates`: workspace, optional property, request type, version, status (`draft`, `published`, `retired`), questions (jsonb, validated), agreement text or `document_id` for an uploaded PDF, `agreement_sha256`, published by and at. Published rows immutable.
- `consent_requests`: property, tenant phone or occupant, request type, template version, origin (`agent` or `owner`), conversation id, status (`offered`, `sent`, `signed`, `approved`, `declined`, `expired`, `withdrawn`), token hash, expires at, decided by, decided at, decision note, final `document_id`.
- `consent_signatures`: request, signer kind (`tenant` or `owner`), typed name, signed at, ip, user agent, `agreement_sha256`, answers (jsonb). Append-only.
- `paperwork_autosend` (or a column on the existing property agent settings): per-property opt-in for option A, granted by an editor or above, revocable, audited.
- `outbound_actions`: add kind `tenant_form` and subject kind `consent_request`.
- `documents`: allow `document_kind = 'agreement'` and `source_kind = 'generated'`.
- Commands: `agent_offer_consent_request`, `agent_send_consent_form` (checks published template and autosend or approval), `submit_consent_form` (token, anonymous, rate limited), `cmd_decide_consent_request` (editor or above), `cmd_publish_form_template`, `cmd_set_paperwork_autosend`.
- Readiness version bump.

## Code changes

- `src/intelligence/agents.ts` (lease agent): when the answer rests on a `needs_consent` rule and the property has a published template for the matching type, the reply offers the form ("Want me to send you the pet form?") and returns `offer: { requestType }`. If no template exists, it offers to ask the landlord, and a yes raises a `needsLandlord` alert instead (this also closes the gap from plan 6).
- `src/intelligence/test-line-responder.ts`: a short "yes" after an offer sends the form (option A) or proposes the send (option B). The pending offer is kept on the conversation so the yes doesn't go back through the director.
- `src/intelligence/paperwork/` (new): template validation, the form page renderer (`form-page.ts`, same style as `job-page.ts`), PDF builder, Supabase store.
- `src/app/f/[token]/route.ts`: GET page, POST submit.
- Owner app: a **Paperwork** section in property settings (request types, templates, autosend toggle) and inbox items for signed forms.
- `scripts/agent-playground.ts`: print the form link and allow `/sign` to simulate the tenant signing.

## Tests

- Database (pgTAP): only published templates can be sent; a published template can't change; the tenant can submit once, only with a live token, only before expiry; a submitted hash must match the template's; only an editor or above decides; autosend off means the send waits; everything is audited.
- Unit: "can I get a dog?" offers the pet form when a template exists and offers to ask the landlord when not; "yes" sends one link; a second "yes" doesn't send another; the agent never tells the tenant they're approved before the owner decides; Spanish forms render in Spanish.
- Security: the form route rejects GET submits, unknown and expired tokens, and oversized uploads; the page leaks no other tenant's data.
- Eval: three playground conversations (pet, sublet, alterations) with the scripted signer.

## Legal note

A typed name, an "I agree" box, and a stored record of exactly what was signed and when is a simple electronic signature. In the US (ESIGN Act and UETA) and the EU (eIDAS), that is generally accepted for agreements like these, but it is not a qualified signature and some documents or countries may need more. The owner's own lawyer should look at the starter agreement text before it is used for real. A DocuSign or similar integration can replace the sign step later without changing the rest.

## Open questions for Liam

1. **Send automatically or approve each?** Recommendation: automatic for templates the owner has published (option A).
2. **Which request types in the first version?** Recommendation: Pet, Sublet, Long-stay guest, Alterations; the rest later.
3. **Where does the paperwork come from?** Recommendation: both: our editable starter text, and upload your own PDF.
4. **Signature:** typed name and "I agree" for now (recommended), or a DocuSign-style service from the start?
5. **Owner countersign:** does Approve count as the owner's signature on the PDF (recommended), or should the owner type their name too?

## Decisions (Liam, 8 December 2026)

1. **The owner approves every send.** Option B: each form link is an `outbound_actions` row of kind `tenant_form` that waits for the owner, and every request (with or without a form) waits for the owner's approve or decline. There is no autosend setting.
2. Request types: pet, sublet, long-stay guest, alterations.
3. Paperwork: editable starter text, or the owner's own words (pasted into the form editor).
4. Signature: typed name and an "I agree" box. DocuSign can come later.
5. The owner's Approve on a signed form is recorded as the owner's signature.

## What was built

- **Migration `20261209200000_tenant_paperwork.sql`**: `consent_form_templates` (versioned, immutable once published, agreement SHA-256), `consent_requests` (`requested → form_sent → signed → approved | declined`, one open per tenant and type, token hash only), `consent_signatures` (append-only). Outbound kind `tenant_form` and subject `consent_request`; the generic propose command still refuses that kind, so a form link only comes from `agent_propose_consent_form`, which attaches the current published form and a fresh token in the same step. A confirmed send moves the request to `form_sent` and starts the link's 14 days. Owner commands `publish_form_template` and `decide_consent_request` (editor or above); the decision queues the tenant's text as an approved `tenant_message`, since the owner's click is the approval of the text shown with the button. Runtime commands (service role only): `agent_request_consent`, `agent_consent_requests_needing_form`, `agent_propose_consent_form`, `agent_consent_form`, `agent_sign_consent_form`. Anon still has no access to anything: the tenant's page is served by the agent runtime, like the job page.
- **Agent side** (`src/intelligence/paperwork/`): a lease answer resting on a `needs_consent` rule for pets, guests, subletting or alterations offers to ask the landlord (and adds the question if the model didn't); a short "yes" records the request in code without a model call. The owner is told, and when a form is published the text with the link is proposed for approval. `tick()` prepares links for requests that arrived before the form was published. The tenant is never told they're approved by the agent.
- **Tenant page** `/f/<token>` (runtime HTTP server: `sms:test-line`, and the playground on `localhost:8787`): the form, the agreement, typed signature; POST only; then a read-only signed record and `/f/<token>/pdf`.
- **Signed PDF**: built from the locked records (published template plus append-only signatures), so it is the same document every time; owner copy at `/api/v1/workspaces/<ws>/consent-requests/<id>/pdf`. It is not stored as a file in Documents yet.
- **Owner app**: property page "Tenant paperwork" card (use the starter form, or edit and publish); inbox "Tenant requests" card (status, answers, signed copy, Approve / Approve and sign / Decline, with the tenant's text shown before sending). The form link itself appears in "Waiting for your decision" as "Form link prepared by the assistant".
- **Tests**: `supabase/tests/database/13_tenant_paperwork.test.sql` (37), `tests/unit/sms/paperwork.test.ts` (13, including the page over HTTP and the PDF).

## Not done yet

- Uploading the owner's own PDF addendum (the editor takes text only).
- Storing the signed PDF as a document in Documents.
- Request types beyond the four, and owner-started forms (for example a renewal).
- Photo uploads on the form (vaccination proof).
