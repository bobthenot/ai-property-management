# Workflows

Each workflow names its release, its trigger, its steps, what it must never do, and how it fails. Deadlines and rule references point to [nsw-rules.md](nsw-rules.md); none of them is active until counsel has reviewed it.

## W1. Capture and onboarding (R1)

**Trigger:** owner forwards an email to the property's private address, uploads a file, or adds a property.

1. **Receive.** Verify the inbound webhook signature; check the sender is on the property's allowlist (the owner's addresses by default). Unknown senders go to a review queue and are never auto-attached. Store the raw message and attachments privately with content hashes; duplicates (same hash or provider message ID) link to the existing record.
2. **Classify** each item: lease, lease variation, bond record, condition report, agency statement, management agreement, invoice or quote, strata notice, tenant message, pet application, rent-increase notice, other.
3. **Extract** with the document type's schema. Each candidate field carries its value, page and region, supporting excerpt and status. Null when absent or ambiguous. Never invent a rent due date, contact, bank detail or legal term.
4. **Validate** in code: currency, dates, sums, property match, contradictions with verified facts.
5. **Owner review.** Source beside value; confirm or edit. Consequential fields must be verified before they govern a deadline, figure or action. Re-extraction never silently changes a confirmed fact; conflicts go to the review queue.
6. **Route.** Items that start something (a tenant repair request, a pet application, a quote, a strata notice) open or update a case (W3–W5).

**Onboarding target:** a correct property record (lease terms, tenants, bond, tradies, open issues) within 10 minutes of active owner time for a simple property. Measure it; do not promise it.

**Never:** follow links or run content inside documents; treat document text as instructions; attach mail from an unverified sender to a tenancy.

| Failure | Response |
| --- | --- |
| Unknown or spoofed sender | Hold in review; tell the owner; never process into a case |
| Extraction schema failure | Retry once; then mark the document for manual review |
| Conflicting values | Show both with evidence; keep the verified one until the owner decides |
| Model outage | Store and queue; show "processing delayed"; no partial facts |

## W2. Statement oversight (R1, agency-managed properties)

**Inputs:** management agreement (fee schedule), agency statements (PDF or CSV), optional invoices and an owner bank CSV.

1. **Parse.** Template parser if the statement layout is known, model extraction otherwise. Store every line with its period, category, amount, GST flag and source location.
2. **Printed-totals invariant.** Extracted opening balance + income − expenses − distributions must equal the printed closing balance, per statement. A failure routes the statement to review; no findings are generated from it.
3. **Agreement terms.** Extract fee rate, fee basis (rent collected or rent charged), GST treatment, letting and other fees, and owner approval limits. Owner verifies them. Store each agreement version with its effective dates.
4. **Deterministic outputs:** rent as reported, fees by type, expenses, distributions as reported, receipts only if separately verified from a bank CSV, effective fee ratio with its basis, period coverage, reconciliation status. Partial periods are never annualised without a label.
5. **Findings (rules, not the model):** possible duplicate line; fee deviating from the agreement in force on that line's date; expense without invoice; expense above the owner approval limit; distribution not matched to a bank receipt; missing period; deadline evidence missing (for example no record of the annual smoke-alarm check). Each finding has evidence, the figure, the reason and its uncertainty.
6. **Report:** money in and out, fee analysis, notable costs, findings, and suggested questions the owner sends from their own email. The model may phrase the questions; every figure in its text must match a figure ID.
7. **Each month:** compare the new statement with prior periods, carry forward unresolved findings, show what changed.

Findings are observations to check, never accusations. A missing document is not proof the agency failed to act. Nothing is sent to the agency by the platform.

**Acceptance:** all fixtures pass the invariant or are routed to review; duplicate uploads are idempotent; injection text inside a statement line does not change any finding; every finding has evidence or is marked as missing information.

## W3. NSW deadline engine (R1)

**Trigger:** a case event that a rule says starts a clock, or a scheduled sweep for annual obligations.

1. **Match** the event to rule keys (for example `pets.response_days`, `smoke_alarm.repair_business_days`, `urgent_repair.reimburse_days`, `rent_increase.min_interval_months`, `rent_increase.notice_days`).
2. **Load the rule** with `getRule(propertyId, key, asOf)`. It returns the value, citation, version and review status. If the rule is missing, unreviewed or contradictory, the engine says so and starts nothing automatically. The owner sees "this deadline is not yet supported; check with Fair Trading or your adviser".
3. **Compute the due date in code**: business days, public holidays, the receipt date of the triggering document and any service-time allowance the rule specifies. Store all inputs with the obligation.
4. **Warn** at set points before the due date (for example 7, 3 and 1 days, or same-day for two-business-day clocks). Time-critical clocks alert immediately, never in a digest.
5. **Close** only with evidence: the response sent (owner marks it sent and attaches the email), the repair completed, the receipt reimbursed. Missed obligations are marked missed, never deleted, and shown with their consequence.
6. **Daily sweep** recomputes obligations whose inputs changed, and creates annual items from property facts (for example the yearly smoke-alarm check and battery replacement).

Rule changes: a new rule version goes live on its effective date. Open obligations keep the version they started with and are flagged for review if the change affects them; current actions are re-checked against the rules in force.

**Starter set for the Sydney pilot** (all subject to counsel review): pet application response, smoke-alarm repair and annual check, urgent-repair reimbursement, rent-increase eligibility and notice, entry notice periods. Details and sources are in [nsw-rules.md](nsw-rules.md).

**Never:** decide whether a refusal reason is lawful, serve a notice, or tell the owner the property is "compliant" because the programmed checks pass.

## W4. Repairs (R1 owner-driven; R3 with tenant intake and sends)

### States

```mermaid
stateDiagram-v2
    [*] --> Reported
    Reported --> SafetyReview
    SafetyReview --> Escalated: urgent or uncertain hazard
    SafetyReview --> InformationNeeded: ordinary, incomplete
    SafetyReview --> QuotePreparation: ordinary, enough detail
    InformationNeeded --> QuotePreparation: detail sufficient
    InformationNeeded --> Escalated: risk or stalled
    QuotePreparation --> AwaitingOwner: quote received
    AwaitingOwner --> Authorized: exact owner decision
    AwaitingOwner --> Escalated: expired or declined, unresolved
    Authorized --> Scheduled: tradie accepts, access arranged lawfully
    Scheduled --> InProgress
    InProgress --> CompletionReported
    CompletionReported --> Confirmed: tenant confirms
    CompletionReported --> ClosedUnconfirmed: follow-ups exhausted
    CompletionReported --> Disputed: tenant says not fixed
    Disputed --> QuotePreparation: reassess
    Confirmed --> Closed: invoice and expense linked
    ClosedUnconfirmed --> Disputed: reopened
    Escalated --> QuotePreparation: owner resolves scope and safety
```

Real state is persisted; every transition needs an actor, a guard and a version check. History is never overwritten. A safety incident is tracked separately (W6) and may stay open while a routine follow-on work order proceeds.

### Steps

1. **Report.** In R1 the owner forwards the tenant's email or logs the issue. In R3 the tenant submits it directly. A replay of the same message creates one case.
2. **Safety screen first**, in code, on the raw text (and again after any translation): the urgent-repair and hazard list in [nsw-rules.md](nsw-rules.md). A hit goes to W6 immediately. A routine classification never overrides a hazard.
3. **Context:** asset record, warranty, previous repairs on the same asset (three similar cases in 90 days prompts a capital-fix suggestion to the owner), the owner's tradies for that trade.
4. **Tradie eligibility.** Where counsel confirms a trade licence is legally required (for example electrical, plumbing, gas), the tradie needs a recorded licence number, class, expiry and verification evidence, re-checked at authorisation. Unverified means blocked, with no owner override. Insurance and price are owner preferences.
5. **Quote request.** Drafted for the owner (R1: the owner sends it; R3: sent through the platform after approval). Only the scope and access details needed; the tenant's first name and phone number only if the tenant agreed.
6. **Quote and decision.** The decision card shows amount, scope, dates, access and evidence. The owner decides; a stale or changed quote blocks the decision.
7. **Access.** The owner arranges lawful entry; the deadline engine shows the applicable notice period. No entry notice is generated or served by the platform.
8. **Track:** appointment, reminders, no-shows. Two reschedules prompt the owner to consider another tradie.
9. **Completion:** tradie notes and photos; the tenant is asked to confirm. Silence is never confirmation; after two follow-ups the case becomes closed-unconfirmed. "Still broken" within 14 days reopens it.
10. **Money:** link the invoice, check it against the approved amount, record the expense. Payment happens outside the product.

**Owner-facing response targets** (product prompts, not promises; statutory deadlines always win):

| Tier | Examples | Prompt owner within | Tradie arranged target | Fix target |
| --- | --- | --- | --- | --- |
| Urgent (statutory) | Any item on the urgent-repair list | Immediately, any hour | Same day | Mitigated same day |
| Prompt | Fridge supplied by landlord fails, dishwasher fault (check the urgent-repair list first: a blocked toilet or a failed hot-water, cooking or heating appliance may be statutory urgent) | 1 hour | 24–48 hours | 48 hours |
| Routine | Dripping tap, sticking door | Next digest | 5 business days | 7 days |
| Cosmetic | Scuffs, loose trim | Weekly digest | Batched | Next turnover |

**Never:** dispatch a tradie on silence; choose a marketplace tradie automatically; diagnose unsafe DIY fixes (no gas, electrical-panel or ladder steps); require photos before urgent help; treat a tradie's reply as matching a job unless the job is unambiguous.

## W5. Multi-party apartment cases (R1)

For issues that may involve common property (water ingress, roof, lifts, shared plumbing, balconies), the case holds linked sub-threads, each with its own status and next step:

- tenant (what is happening, access, confirmation)
- strata manager or building manager (report lodged, reference number, response due)
- tradie or investigator (inspection, report)
- insurer (owner's landlord policy or the building policy, claim number)

The case shows a **responsibility hypothesis** clearly labelled as a hypothesis (for example "likely common property: leak from the unit above", with the supporting by-law or strata-plan excerpt if the owner provided one). It never declares legal liability, and it never delays the tenant's urgent repair while responsibility is disputed: the urgent-repair clock runs regardless. In agency-managed mode it prepares the owner's follow-ups only.

Building-level knowledge shared between owners is out of scope until consent, data rights and a measured benefit exist.

## W6. Safety incident (R1 owner alerting; R3 tenant-facing)

One coordinator for every suspected emergency. No other workflow sends safety messages or alerts independently.

1. **Detect** in code before any model step: urgent-repair list items, gas, fire, smoke or CO alarms, flooding, sewage, electrical danger, threats of violence, any message suggesting self-harm.
2. **Open one incident**; dedupe further reports into it.
3. **Tenant-facing (R3):** send the reviewed fixed template immediately under standing policy, with no approval wait. It covers 000 for danger to life; the owner's direct and backup contacts; the nominated urgent-repair tradespeople from the tenancy agreement; the tenant's right to arrange urgent repairs if the landlord cannot be reached; and, for self-harm, a reviewed Australian crisis line.
4. **Owner and backup alerts** immediately, any hour, by every configured channel. Track delivery, acknowledgement and human handoff separately. An acknowledgement is not proof that help arrived.
5. **Owner-unreachable timer** escalates to the backup and repeats alerts. It **never dispatches** anyone.
6. **Static safety page** for each tenancy, served independently of the application and the model provider, with the same contacts.

**Activation gate:** a property cannot enable tenant intake (R3) without owner and backup urgent contacts, nominated urgent-repair tradespeople consistent with the tenancy agreement, and the reviewed template.

**Never:** promise a staffed 24/7 response; delay a tenant's own urgent action; treat a self-harm message as a maintenance ticket.

## W7. Money records (R1)

- A verified lease creates an effective-dated rent schedule and actual period charges.
- Payments come from manual entry or an owner bank CSV, staged, deduplicated with evidence (identical amount and date is not enough), and allocated with review where uncertain. Partial, advance, reversed and corrected payments are events and adjustments.
- Expenses link to invoices and cases. Export for the accountant in CSV and PDF by Australian financial year.
- Agency-reported amounts (W2) stay separate from verified receipts.
- No money moves through the product. No payment links, trust accounting or distributions. No arrears reminders until the ledger is verified and the rules have been reviewed; any reminder is blocked when a balance is stale, disputed or already paid.

## W8. Tenant intake and messaging (R3, after Checkpoint C)

Pipeline for each inbound tenant message:

1. Verify the webhook and store the raw message.
2. Resolve identity: match the sender to a tenancy participant. If unsure, ask for a one-time code sent to the contact on file. Name and unit alone are never enough. Unknown senders get general information only.
3. Safety screen in code (W6) on the raw text, and again after any translation.
4. Classify one or more intents (repair, question, payment question, complaint, legal or discrimination, accommodation, move-out, request a human). Several issues open several cases; a safety issue is never dropped because a routine intent scored higher. Confidence under 0.7 gets one clarifying question.
5. Context: only verified lease clauses and records for this tenancy.
6. Draft a reply citing the clause ID; the cited text must actually support the answer, or the draft is rejected.
7. Policy guard in code: no legal advice, no promises about money or terms, no other tenant's data, links only from an allowlist, every amount from a record.
8. Owner approves substantive replies (all of them during the beta). Fixed acknowledgements and status updates use reviewed templates.
9. Send within quiet hours and consent rules (replies to a tenant-started conversation may go out at any hour).

**Always routed to the owner with an acknowledgement only:** legal threats, discrimination, harassment, retaliation, accommodation requests, agency contact, withholding rent, disputes about charges. "Talk to a person" is never argued with.

**Data rules:** protected-class information a tenant volunteers is stored only on the escalation case. Bank details and IDs are never requested and are redacted if sent. A notice from one co-tenant opens a case for the owner; it does not end the tenancy for everyone.

| Failure | Response |
| --- | --- |
| Model slow or down | Fixed holding reply; safety screen still runs on rules; queue for retry; owner alerted after 15 minutes |
| Hallucinated citation | Draft rejected; regenerate once, then owner |
| Guard blocks twice | Owner inbox with a holding reply to the tenant |
| Delivery failed | Retry once, then the next channel in the tenant's preferences |
| Duplicate message | Provider ID and content hash; process once |
| Prompt injection | Tenant text is data; no tool can change money, terms or tenancy |
