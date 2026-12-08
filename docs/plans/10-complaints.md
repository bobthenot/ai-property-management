# Plan 10: A complaint case type (noise, neighbours, shared spaces)

**Ask (Liam, 8 December 2026):** "Complaints, noise, neighbour issues: partly built. General agent takes them and can flag the landlord; no complaint case type. Create a complaint type." **Risk:** medium: complaints involve other tenants' privacy, and a complaint can be protected activity (retaliation rules). Live sends stay disabled.

## Built (8 December 2026)

- Director route `complaint` (sixth route); legal and safety still win.
- `src/intelligence/tenant-cases/complaints.ts`: a small model reads category, timing, place and a summary; code decides completion (category and timing known, or two questions asked) and writes the closing text. A complaint that turns out to be about danger goes to the safety desk.
- Migration `20261211030000_tenant_complaints.sql`: `tenant_complaints`, `tenant_complaint_events`, `agent_open_complaint` (a repeat from the same number in the same category within 14 days joins the open complaint; other tenants' reports come back as a count only), `cmd_update_complaint`, protected for 6 months.
- Owner item `complaint`, urgency `today` when it is happening now. Owner page **Tenant requests** moves complaints on and shows the protected-activity reminder before a renewal refusal.
- Not built: the owner's "send a reminder to the other tenancy" button (use a plan 9 house-rule reminder notice), and the warning on landlord notices and rent changes in the tenancy page.

## Current state on main (`f04db58`)

- The director (`src/intelligence/director.ts`) has five routes: `safety`, `legal`, `maintenance`, `lease`, `general`. A noise or neighbour complaint goes to `general`, or to `lease` if the tenant asks "what are the quiet hours?".
- The general agent may set `needsLandlord`, which today goes nowhere (audit H3; plan 8 fixes it). There is no record of the complaint, so repeat complaints about the same thing are invisible.
- Harassment, discrimination and threats already route to `legal` or `safety`, and those paths keep priority.
- The lease rules carry house rules by topic (`noise_and_conduct`, `shared_spaces`, `smoking`).

## Design

### 1. Director: a sixth route, `complaint`

- Prompt line: "complaint: the tenant is unhappy about another person or a shared space: noise, smells or smoke from another home, a neighbour's behaviour, guests, pets of others, mess or misuse of a shared kitchen, bathroom, laundry, yard or parking, rubbish."
- Order of precedence is unchanged for danger and legal: a threat of violence is `safety`, harassment or discrimination is `legal`, a broken thing is `maintenance`. "My neighbour's leak is coming through my ceiling" is maintenance.
- A code check: if the director picks `complaint` but `hasLegalTrigger` matches, `legal` wins.

### 2. The complaint sub-agent (`src/intelligence/complaints/`)

A small model (Haiku 5.5, like the director) gathers just enough, in the human texting style, then code decides when it is complete.

- **Fields:** category (`noise`, `smoke_smell`, `neighbour_behaviour`, `shared_space`, `parking`, `pets`, `rubbish`, `other`), what happened, when (now, tonight, recurring), where (which room or unit, if the tenant says), whether it is happening right now.
- **One or two questions at most**, for example: "Sorry, that sounds rough. Is it happening right now, or has it been going on a while?" Code marks the complaint complete once category and timing are known.
- **What the agent never does:** names or confirms who lives where, shares another tenant's details, promises action against anyone, or tells the tenant to confront a neighbour. It never says whether a rule was broken unless the tenant asks what the house rules say; then the lease agent's answer style applies (no clause numbers unless asked).
- **What it says at the end** (subject to plan 8's rule on promises): "Thanks, I've passed this to the landlord." If quiet hours exist and the noise is happening now during them, it may add the house rule in plain words when asked.
- **Danger check stays first:** if the tenant mentions a weapon, violence or feeling unsafe at any point, the safety desk takes over.

### 3. Complaint cases

- Saving a complete complaint creates a `tenant_complaints` row and opens an owner inbox item of kind `complaint` (plan 8), urgency `today` when happening now, else routine.
- **Repeats:** a new complaint from the same tenant in the same category within 14 days appends to the open case (event) instead of opening another, and the owner sees "3rd report this fortnight".
- **Across tenants:** when two or more tenants complain about the same space in 14 days, the owner sees a link between the cases ("also reported by another tenant") without names unless the owner opens them. Tenants never see each other's complaints.
- **The other side:** the owner can, from the case, send a reminder to the tenancy concerned using a plan 9 one-tenant notice (template "a reminder about quiet hours"), owner-approved, which **never names or hints at the complainant**. The agent never contacts the other tenant on its own.
- **Status:** `open` → `acknowledged` → `resolved` or `no_action` (owner's choice with optional note). The tenant's "any update?" is answered from status in code (plan 8, section 4).
- **Protected activity:** a complaint case is marked as protected for 6 months (configurable per jurisdiction) like legal cases, so that a landlord notice, rent increase or renewal refusal recorded for that tenancy in that window shows a warning in the app: "This tenant made a complaint on 3 March. Make sure this decision is not because of it." This is a prompt for the owner, not a block.

## Schema and migration changes

Forward migration `20261211030000_tenant_complaints.sql`:

- `tenant_complaints` (property, tenancy nullable, conversation, category, happening_now, about_space_id nullable, summary, status, protected_until, opened_at, resolved_at, resolution_note) and `tenant_complaint_events` (append-only: tenant report, owner action, reminder sent).
- Commands: `agent_open_complaint`, `agent_append_complaint`, `cmd_resolve_complaint`. RLS: workspace members read; the other tenant never gets access (there is no tenant login today; the rule is written down for when there is).
- Readiness version bump. Owner inbox item kind `complaint` comes from plan 8's table.

## Tests

- Unit (director, with a fake model and the code check): "the guy upstairs is blasting music at 2am" → `complaint`; "my neighbour threatened me" → `safety`; "my neighbour keeps calling me names because I'm Muslim" → `legal`; "water from upstairs is coming through my ceiling" → `maintenance`.
- Unit (sub-agent): never more than two questions; never outputs a name or unit number that the tenant did not say; complete after category and timing.
- Unit: repeat within 14 days appends; second tenant about the same space links; happening-now gets urgency `today`.
- Unit: the protected-activity warning shows on a landlord notice recorded within 6 months.
- Eval: add six complaint conversations to the SMS eval set (noise now, smoke smell, shared kitchen mess, barking dog, parking, a complaint that turns into a threat). Run on Liam's machine.

## Open questions

1. Is 14 days right for "repeat", and 6 months for the protected window? Both are settings per jurisdiction.
2. Should the agent ever tell a tenant to call the police for noise in the middle of the night? The plan says no unless there is danger (then the safety desk handles it).
