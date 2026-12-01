# Applicant Screening Agent: Architecture

Nov 30, 2026 · @Liam

## Summary

The Applicant Screener turns a submitted rental application into a decision-ready packet, and a person makes every decision. It collects documents, verifies facts, orders the background checks after written consent, and scores the file against the property's written criteria with deterministic rules code. The language model reads documents and writes messages. It never scores, ranks or judges an applicant.

**Built for:** individual landlords with 1 to 10 properties who either manage themselves or use a property management (PM) company. Each property has one decider: the owner, or the PM company when one is appointed. There is no staff queue, no second reviewer and no on-call rota, so the platform carries those safeguards in code. It works with no PMS software at all, using its own application portal, document store, e-signature and tenant record.

Some very small landlords are partly exempt from the federal Fair Housing Act (for example an owner renting up to three single-family homes without a broker, or an owner-occupied building of up to four units). The platform does not rely on this. Exemptions never cover discriminatory advertising, many state and city laws have no such exemption, and the FCRA applies to every landlord who uses a consumer report.

**In scope:** intake from the Leasing Marketer's application link, completeness checks and document chasing, data extraction and verification, consent capture, bureau orders, rules-based scoring, decision packets, the human decision queue, outcome and adverse action notices, disputes and human-review requests, lease offer handoff.

**Out of scope:** marketing and lead replies (Leasing Marketer), collecting the application fee or deposit itself (payment processor), lease negotiation, renewals of existing tenants, and any "tenant score".

**Five guardrails the design enforces in code, not in prompts:**

1. **Same rules for everyone.** One versioned criteria set per property, applied identically, in first-complete-first-reviewed order.
2. **No protected-class data in the decision path.** The rules engine and the model never see race, religion, national origin, familial status, disability, or local extras such as source of income. Proxies (name, age, zip, language, household size) are also kept out.
3. **A person decides.** Every approval, conditional approval and denial is signed off by the owner, or their PM company, before the applicant hears anything. Denials and conditional approvals can never become automatic.
4. **FCRA by construction.** No bureau order without signed consent and a permissible purpose. Every adverse decision that relied on a consumer report produces a compliant adverse action notice, generated from a counsel-approved template.
5. **Local rules first.** Fair-chance (criminal history) and source-of-income rules from the jurisdiction rules table decide what is even fetched, when, and what may count.

## Assumptions

This is a general-purpose platform with no pilot market and no fixed PMS. Jurisdictions come from data tables and software sits behind adapters, so adding either never touches the workflow or the rules engine.

| Area | Assumption | How it stays pluggable |
| --- | --- | --- |
| Customer | Individual landlords with 1 to 10 properties, self-managed or with a PM company. The decider is the owner, or the PM company when appointed | Each property has one decider and an optional backup (for example a co-owner) |
| PMS | Optional. Most small landlords have none, so the platform's own portal, document store, e-signature and tenant record are the default. A PM company's software (AppFolio, Buildium, Rent Manager or similar) can plug in instead | `PMSAdapter` interface with a built-in native implementation for no-PMS mode: read unit and rent, receive application, write applicant status, create tenant and lease |
| Jurisdictions | Any US state or city. A jurisdiction is switched on only once its rules are in the table | Jurisdiction rules table (owned by the Compliance Agent) supplies fair-chance timing, lookback limits, source-of-income protection, fee caps, notice language and deadlines |
| Screening bureau | An FCRA-compliant screening service that individual landlords can use without bureau membership, typically applicant-initiated (for example TransUnion SmartMove or RentPrep), or the PM company's own partner | `BureauAdapter`: order, poll or webhook, fetch report, cancel. Bureau name and contact details for notices come from its config record |
| Income verification | Pay stubs and offer letters, with optional payroll or bank connection (Plaid, Argyle or Truv) | `IncomeVerifier` adapter; documents remain the fallback |
| ID and document checks | A vendor such as Persona for ID match and tamper signals | `IdentityVerifier` adapter; vendor output is a signal for a person, never an automatic fail |
| Application fee | Collected by the screening service or a payment processor, not by this agent | The agent reads fee status; fee caps per jurisdiction come from the rules table |
| Residential only | Single-family and multifamily residential | Commercial would need a separate criteria model |
| Language | English and Spanish templates at launch, more via counsel-approved translations | Templates are keyed by language; the model may not free-translate legal notices |

This is a design, not legal advice. Owners will not have their own lawyers, so the platform should have counsel review the default criteria templates, consent forms, notices and each jurisdiction's rules before that jurisdiction is switched on.

## Components

The agent is a deterministic workflow with a language model inside three narrow boxes: document reading, applicant messages, and packet summaries. Everything that affects the outcome runs in plain code.

| Component | Kind | Responsibility | Model use |
| --- | --- | --- | --- |
| Intake listener | Event consumer | Picks up `application.submitted` from the Leasing Marketer handoff and document uploads from the PMS portal | None |
| Screening workflow | Job queue with a state table (a managed workflow engine only if volume ever demands it) | Owns the application state machine, timers, retries and the queue order | None |
| Completeness checker | Rules code | Compares uploaded items to the property's required list; schedules standard reminders | None |
| Document reader | LLM tool with structured output | Extracts fields (employer, pay period, gross pay, dates, names) from stubs, letters, statements and voucher paperwork, with page citations | Yes, extraction only |
| Verification service | Adapters | ID match, tamper signals, payroll or bank income checks, landlord reference requests | None (vendor output) |
| Consent and disclosure service | Rules code + e-signature | Presents the FCRA disclosure and authorization, stores the signed copy, gates bureau orders | None |
| Bureau gateway | Adapter | Orders credit and eviction reports, and criminal reports only when the rules table allows at that stage | None |
| Redaction filter | Rules code | Strips protected-class fields and proxies before anything reaches the rules engine, the model or reviewers who do not need them | None |
| Criteria rules engine | Versioned rules code | Applies the property's written criteria to normalized facts. Same inputs, same version, same result | None |
| Packet builder | Rules code + LLM summary | Assembles each criterion, pass or fail, evidence links, rule version and a plain-English summary that may only restate engine output | Yes, summary only, checked against engine output |
| Decision queue | Owner approval inbox, mobile-first (app, email or SMS link) | Shows packets to the owner or PM company in order, with reminders; records decision, reason codes and who decided | None |
| Individual assessment module | Form + checklist | Guides the owner, step by step, through criminal-history and mitigating-evidence review under the written policy | None |
| Notice generator | Template engine | Fills counsel-approved outcome and adverse action templates; no free-text legal content | None |
| Applicant messenger | LLM drafting inside templates | Status updates, document requests and FAQ answers via the Tenant Concierge channels | Yes, constrained |
| Dispute and review handler | Workflow branch | Handles disputes of report accuracy and requests for human review or reconsideration | None |
| Audit writer | Append-only log | Records every input, rule version, model output, notice and approval | None |

The diagram below shows how these parts call each other and where the human gate sits.

> *Diagram: applicant screening components · 16 parts, 1 human gate. See the [original doc](https://claude.ai/artifact/SzNMSZPx2KxyN6YUXkspbP).*

Work snakes through the workflow from intake to the packet; nothing reaches the applicant until the Compliance Agent has audited the packet and a reviewer has signed it.

## Data model

The data splits into three zones with different access: the decision zone the rules engine and reviewers see, the restricted zone (raw reports, IDs, SSNs) that only adapters and named roles open, and the monitoring zone (voluntary demographics) that no agent ever reads.

### Entities

| Entity | Key fields | Zone | Notes |
| --- | --- | --- | --- |
| `Application` | id, unit\_id, property\_id, lead\_id, status, submitted\_at, completed\_at, queue\_position, criteria\_version\_id, jurisdiction\_rules\_version | Decision | One per household per unit. `completed_at` sets processing order |
| `Applicant` | id, application\_id, role (primary, co-applicant, guarantor), legal\_name\_ref, contact\_ref, preferred\_language | Decision (name redacted in engine input) | Each adult who will live there is screened the same way |
| `Document` | id, applicant\_id, type, storage\_ref, sha256, uploaded\_at, tamper\_signal, extraction\_id | Restricted | Originals are immutable; hash detects later swaps |
| `Extraction` | id, document\_id, model\_version, prompt\_version, fields (JSON with page cites), confidence, human\_corrected | Decision | Model output is a draft until verified or confirmed by a person |
| `Consent` | id, applicant\_id, disclosure\_version, signed\_at, signature\_ref, scope (credit, eviction, criminal), ip, revoked\_at | Restricted | No bureau order without an active consent row |
| `BureauOrder` | id, applicant\_id, bureau\_id, products, permissible\_purpose, ordered\_at, status, report\_ref | Restricted | Criminal product only when the rules table allows at this stage |
| `Fact` | id, application\_id, name (gross\_monthly\_income, rent\_to\_income, eviction\_judgments\_in\_lookback, etc.), value, source (document, verifier, bureau, applicant), evidence\_refs, status (draft, verified, disputed) | Decision | The only input the rules engine reads |
| `CriteriaSet` | id, property\_id, version, effective\_from, rules (JSON or DSL), required\_documents, approved\_by, published\_url | Decision | Immutable once published; edits create a new version |
| `CriterionResult` | id, application\_id, criterion\_key, result (pass, fail, needs\_review, not\_applicable), inputs, rule\_version, explanation\_code | Decision | One row per criterion per evaluation |
| `DecisionPacket` | id, application\_id, results\[\], recommendation, conditions\_offered, accommodation\_pending, summary\_text, built\_at, compliance\_review\_id | Decision | Recommendation comes from the engine's mapping table, not the model |
| `IndividualAssessment` | id, application\_id, record\_refs, factors (nature, time elapsed, evidence of rehabilitation, mitigating info), reviewer\_id, outcome | Restricted | Created only when a criminal record is lawfully considered |
| `Decision` | id, application\_id, outcome (approve, approve\_with\_conditions, deny, withdrawn), conditions, reason\_codes\[\], decided\_by (owner, PM company user or backup), departure\_reason, decided\_at, relied\_on\_report (bool) | Decision | Reason codes map to notice text |
| `Notice` | id, decision\_id, type (approval, conditional, adverse\_action, incomplete, withdrawal), template\_version, language, channel, sent\_at, delivery\_status, content\_hash | Decision | Template-only content |
| `Dispute` | id, application\_id, type (report\_accuracy, human\_review, accommodation), opened\_at, status, resolution, bureau\_case\_ref | Decision | Pauses the clock on the unit hold where policy says so |
| `AccommodationRequest` | id, application\_id, request\_text, received\_via, routed\_to, status | Restricted | Always routed to a person and the Compliance Agent |
| `UnitHold` | unit\_id, application\_id, held\_until | Decision | Keeps the queue fair when several households apply |
| `AuditEvent` | id, ts, actor (agent, person, system), action, object\_ref, inputs\_hash, rule\_version, model\_version, output\_ref | Append-only | Shared platform log |
| `DemographicSurvey` | id, application\_id, voluntary answers | Monitoring | Separate store, separate key, read only by the fairness review job |

### Retention and access

- Raw consumer reports and SSNs are encrypted with field-level keys and opened only by the bureau gateway and, when needed, the decider. Deciders see facts and summaries by default and click through to the report, which is logged.
- Retention windows come from the rules table and counsel. As a working default, keep application files, decision packets and adverse action records for 3 years, since Fair Housing Act suits can be filed up to 2 years after an event and FCRA claims generally within 2 years of discovery. Counsel sets the final number, and may choose 5 years to cover the FCRA outer limit. Delete or archive reports for applicants who never became tenants at the end of the window.
- Applicants can request their file; the export comes from the audit log and decision records.

## Workflows

Eleven workflows cover the life of an application. W0 to W5 are the main path; W3b and W6 to W9 branch off it. The end-to-end diagram follows the step lists.

> *Diagram: end-to-end screening flow · W0 to W9. See the [original doc](https://claude.ai/artifact/SzNMSZPx2KxyN6YUXkspbP).*

The main path runs straight down; a dispute or review loops back to the decision queue, and an accommodation request can pause the file at any stage.

### W0. Publish screening criteria (before any application)

1. The owner (or PM company) starts from the platform's default criteria template for the jurisdiction and adjusts it: income multiple, credit rules, rental history rules, lookbacks, required documents, conditions menu (extra deposit within the legal cap, guarantor).
2. The rules engine validates it against the jurisdiction rules table: blocks banned criteria (for example a minimum credit score where the city bars it, or rejecting voucher holders where source of income is protected), and checks lookbacks and fee caps.
3. The Compliance Agent reviews it and the owner approves. Counsel reviews the platform's default templates per jurisdiction, not each owner's set.
4. The set is versioned, frozen and published to the listing so the Leasing Marketer shares the identical text with every prospect.

### W1. Intake and completeness

1. `application.submitted` arrives with lead history from the Leasing Marketer. The workflow creates the `Application`, records `submitted_at`, binds the current criteria version and rules version, and places a `UnitHold` if policy allows.
2. The completeness checker compares uploads and form answers to the required list for every adult applicant and guarantor.
3. Missing items trigger standard reminders at fixed intervals (for example day 1, day 3, day 5), the same for everyone, in the applicant's language.
4. When everything is in, `completed_at` is stamped and the application joins the queue in completion order.
5. If the deadline passes (for example 7 days), the application moves to `incomplete_closed` with a standard notice. No bureau report was used, so no adverse action notice is needed.

### W2. Consent and verification

1. The applicant signs the stand-alone FCRA disclosure and authorization (and any state-specific consent). No signature, no order.
2. The document reader extracts fields from each document with page citations; the verification service runs ID match, tamper signals and income verification.
3. Mismatches (name on stub differs, pay math does not add up, tamper signal) become `needs_review` items for the owner, with the vendor's signal explained in plain words. The agent never labels a document as fraud on its own.
4. Facts are normalized: monthly gross income from all lawful sources, including voucher tenant portion rules where source of income is protected (the ratio is applied to the tenant's share of rent, if the rules table says so).
5. The bureau gateway orders credit and eviction products. Criminal products wait for W3b if the jurisdiction requires a conditional offer first, or are skipped entirely where barred.

### W3. Score and build the packet

1. The redaction filter passes only criteria fields to the rules engine.
2. The engine evaluates each criterion and writes `CriterionResult` rows with rule version and explanation codes. Records outside the lookback, sealed or expunged records, and arrests without conviction are excluded by rule.
3. The engine maps results to a recommendation using a fixed table: all pass means approve; specific fails that the criteria allow to be cured mean approve with conditions; other fails mean deny; any `needs_review` means hold for a person.
4. The packet builder assembles results, evidence links and a model-written summary. A checker compares every number and verdict in the summary to engine output and rejects any mismatch.
5. The packet goes to the Compliance Agent for its screening audit (criteria used, no extra factors, notice type correct), per the platform handoff table.

### W3b. Criminal history, where lawful

1. Only runs if the rules table permits it, at the stage it permits it (often after a conditional offer).
2. Only records the written policy lists (for example specific convictions within a lookback) are surfaced. Everything else is filtered before a person sees it.
3. Any surfaced record opens an `IndividualAssessment`. The applicant is invited to give mitigating information within a set window.
4. The owner reviews nature and severity, time elapsed, age at the time, evidence of rehabilitation, and the information provided, and records the outcome. No automatic denial on criminal history.

### W4. Human decision

1. The packet appears in the owner's approval inbox (app, email or SMS link) in completion order. Reminders go out at 24 and 48 hours; after 48 hours it also goes to the backup decider, if one is set.
2. The owner sees criteria results, evidence and the summary in plain words, but no protected-class data and no free-text notes from other agents about the person.
3. The owner picks approve, approve with conditions (from the published menu only) or deny, and selects reason codes. A private note is allowed but never replaces codes.
4. With no second reviewer, the platform constrains the choice instead. A denial must cite criteria the engine marked as failed. Denying an applicant who passed every criterion is blocked unless the owner picks a non-screening reason from a fixed list (unit no longer available, applicant withdrew). Any departure from the recommendation needs a written reason and is flagged to the Compliance Agent.
5. The decision is locked and logged with who decided.

### W5. Outcome and notices

1. Approve: approval notice, then lease offer via the e-signature tool with a response deadline.
2. Approve with conditions or deny: the notice generator builds the outcome letter and, when a consumer report contributed, the FCRA adverse action notice. It names the bureau with address and phone, states that the bureau did not make the decision, explains the right to a free copy of the report within 60 days and to dispute its accuracy, and includes any credit score disclosure the report requires. State and city additions come from the rules table.
3. The notice also explains how to ask for a human review or reconsideration, and how to request a reasonable accommodation.
4. Delivery uses the applicant's channel and language, with a durable copy (email or mail). Delivery status is tracked; a bounce triggers a second channel.
5. The `UnitHold` is released and the next complete application in the queue moves forward.

### W6. Dispute and human review

1. The applicant disputes report accuracy or asks for review, through any channel. The Tenant Concierge routes it here.
2. Report accuracy: the agent gives the bureau contact details and opens a case; the decision can be reopened when a corrected report arrives.
3. Human review: the decider re-examines the packet and any new evidence with a structured checklist. Where a PM company made the decision, the owner can take the second look. Outcomes go out through W5.

### W7. Reasonable accommodation

1. Any request, in any words, is detected and routed to the owner (or PM company) with the Compliance Agent's guidance on how to respond. The agent never refuses or evaluates it.
2. Typical examples: an assistance animal in a no-pet building, an alternative way to show income, an exception to a rental history rule related to a disability.
3. The application clock pauses where needed so the request does not cost the applicant their place. The packet is marked accommodation\_pending, and the decision queue will not accept a decision on it until a person has handled the request.

### W8. Lease signed handoff

1. On a signed lease the agent creates the new tenant record, lease and deposit records in the PMS, or in the platform's own records in no-PMS mode.
2. It hands off to the Tenant Concierge (welcome and move-in) and the Accounting Agent (deposit and first charges), per the platform handoff table.

### W9. Withdrawal, expiry and re-application

1. Applicant withdraws, or does not sign the lease by the deadline: application closes, hold released, standard notice.
2. Re-applying later starts a new application with the criteria version current at that time.

## States and escalation

Each application has exactly one state, owned by the workflow engine. Only the transitions below are legal; any other is rejected and logged. The workflow diagram above shows the same path visually.

| State | Entered when | Leaves to | Owner |
| --- | --- | --- | --- |
| `submitted` | Application received | `awaiting_documents`, `complete_queued` | Agent |
| `awaiting_documents` | Required items missing | `complete_queued`, `incomplete_closed`, `withdrawn` | Agent |
| `complete_queued` | All items in; `completed_at` stamped | `consent_pending` | Agent |
| `consent_pending` | Waiting for FCRA authorization | `verifying`, `withdrawn` | Applicant |
| `verifying` | Extraction, ID, income checks, bureau orders running | `scoring`, `needs_review` | Agent |
| `needs_review` | Mismatch, tamper signal, low-confidence extraction, unmatched bureau record | `verifying`, `scoring` | Person |
| `scoring` | Facts verified | `compliance_review` | Rules engine |
| `compliance_review` | Packet built | `awaiting_decision`, `needs_review` | Compliance Agent |
| `awaiting_decision` | Packet in the queue | `conditional_offer`, `decided` | Person |
| `conditional_offer` | Non-criminal criteria passed where fair-chance rules require an offer first | `individual_assessment`, `decided` | Person |
| `individual_assessment` | A lawfully considered record surfaced | `decided` | Person |
| `decided` | Approve, conditional or deny locked | `notice_sent` | Person |
| `notice_sent` | Outcome and any adverse action notice delivered | `lease_offered`, `disputed`, `closed` | Agent |
| `disputed` | Accuracy dispute or human review request | `awaiting_decision`, `closed` | Person |
| `lease_offered` | Approved or conditions accepted | `lease_signed`, `expired`, `withdrawn` | Applicant |
| `lease_signed` | Lease executed | terminal, handoff W8 | Agent |
| `paused` | Accommodation request or system hold | prior state | Person |
| `incomplete_closed`, `withdrawn`, `expired`, `closed` | End states | none | Agent |

### Escalation triggers

| Trigger | Goes to | Target response |
| --- | --- | --- |
| Any accommodation or disability-related request | Owner or PM company, with Compliance Agent guidance | Acknowledged to the applicant at once; owner nudged until handled |
| Applicant mentions discrimination, a lawyer, HUD or a fair housing agency | Owner or PM company + Compliance Agent; agent sends acknowledgement only | Same day |
| Document tamper signal or identity mismatch | Owner, with the vendor's signal explained | 1 day |
| Bureau returns a possible mismatched record (wrong person, common name) | Owner; no fail until resolved | 1 day |
| Criminal record surfaced where lawful | Owner, guided by the individual assessment checklist | Per rules table timing |
| Packet waits past its reminders | Backup decider if set; applicant told of the delay | 48 hours |
| Owner departs from the engine's recommendation | Compliance Agent flag, written reason required | Before notice is sent |
| Engine, bureau or software failure past retry budget | Platform operations team, not the owner; owner and applicant told of the delay | 4 hours |
| Two applications for the same unit overlap | System applies the first-complete rule; owner sees why | Before either decision |

## Integrations and handoffs

### Handoffs with other agents

These match the platform handoff table. Every handoff is a record with an owner and a status, picked up from an event, never a chat between agents.

| Direction | Other agent | Record | When |
| --- | --- | --- | --- |
| In | Leasing Marketer | Application record: lead id, unit, listing version and criteria version shown, conversation and showing history, timestamps | Prospect applies |
| In | Tenant Concierge | Applicant question, dispute, review request or accommodation request | Applicant writes in on any channel |
| Out | Compliance Agent | Decision packet for screening audit | Before any decision reaches the applicant |
| Out | Compliance Agent | Escalation case | Accommodation, discrimination claim, legal threat |
| Out | Compliance Agent | Criteria set draft | W0, before publishing |
| In | Compliance Agent | Jurisdiction rules version, audit findings, monthly disparate-outcome sample | On change, monthly |
| Out | Leasing Marketer | Events: application.closed (withdrawn, denied, expired, incomplete, conditions declined) and lease.signed, plus hold status | On each close (Marketer returns the vacancy to marketing); on lease signed (Marketer takes listings down) |
| Out | Tenant Concierge, Accounting Agent | New tenant record, lease, deposit | Lease signed |

The lead's conversation and showing history is stored by reference for the audit trail and for checking that the applicant got the same criteria as everyone else. It never enters the redaction filter, rules engine, packet summary or reviewer view, because free-text conversations can reveal protected traits. Channels are a shared platform layer (channel adapters, identity resolver, safety screen, shared outbound scheduler), not the Concierge's own conversation. The Screener's templated messages go out through the shared scheduler, and delivery status and the fallback channel come back to the Screener as proof of delivery for adverse action notices. Inbound, the safety screen and the legal and accommodation check run first; then applicant status questions, report-accuracy disputes and human-review requests route to the Screener. Accommodation requests go to Compliance and a person, with a copy to the Screener so it can pause the clock.

### External systems

| System | Adapter | Calls | Notes |
| --- | --- | --- | --- |
| PMS (optional: AppFolio, Buildium, Rent Manager, or none) | `PMSAdapter` | get\_unit, get\_rent, receive\_application, set\_applicant\_status, create\_tenant, create\_lease, create\_deposit | No-PMS mode serves all of these from the platform's native store. If a PM company's PMS has its own screening partner, the bureau adapter wraps it |
| Screening bureau | `BureauAdapter` | create\_order, get\_status (webhook or poll), fetch\_report, cancel\_order | Must be FCRA-compliant and support the permissible-purpose certification |
| Income verification (Plaid, Argyle, Truv) | `IncomeVerifier` | start\_session, get\_income\_summary | Optional; applicant chooses it or uploads documents |
| Identity and document checks (for example Persona) | `IdentityVerifier` | verify\_id, document\_tamper\_signals | Results are signals for review |
| E-signature (DocuSign, Dropbox Sign, or the PMS) | `SignatureAdapter` | send\_consent, send\_lease, get\_status | Also stores the signed FCRA authorization |
| Messaging | Shared outbound scheduler | send\_template\_message | SMS consent (TCPA) and quiet hours enforced there |
| Mail for notices (for example Lob) | `MailAdapter` | send\_letter | Fallback when electronic delivery fails |
| Jurisdiction rules table | Platform service | get\_rules(property\_id, as\_of) | Owned by the Compliance Agent, reviewed by counsel |
| Audit log and approval queue | Platform services | write\_event, enqueue\_approval | Shared with every agent |

## Prompts and tools

The model runs as three separate, narrowly scoped roles. None of them has a tool that can change a decision, order a report, or send a notice. Those calls belong to the workflow engine, which checks state and approvals first.

### Model roles

| Role | Input | Output | Cannot see |
| --- | --- | --- | --- |
| Document reader | One document image or PDF, document type, expected field schema | JSON fields with page and box citations, confidence per field, `unreadable` flags | Other documents, criteria, report data, applicant name beyond what is on the page |
| Packet summarizer | Engine results, evidence references, owner-facing glossary | A short plain-English summary that restates engine results | Protected-class data, raw reports, notes from other agents, photos |
| Applicant messenger | Current state, missing items list, template library, applicant language, FAQ (criteria text, timeline, how to dispute) | A message chosen and filled from approved templates, or a handoff flag | Decision reasoning before the notice is sent, report contents, other applicants |

### System prompt outline (applicant messenger)

1. You help rental applicants finish their application for {property}. You are an AI assistant; say so if asked.
2. Use only the approved templates and the published screening criteria. Give every applicant the same facts and the same answers.
3. Never say or imply whether someone will be approved, and never comment on their credit, income, background, household, origin, religion, disability, or any personal trait.
4. Never discourage anyone from applying. If someone mentions a voucher or benefits, confirm that lawful income counts as the criteria describe.
5. If a message asks for an accommodation or mentions a disability, discrimination, a lawyer or an agency, call `flag_for_human` and send only the acknowledgement template.
6. Decision outcomes are delivered only as notices from the system. If asked about a decision, explain how to request a review.

### System prompt outline (document reader)

1. Extract only the listed fields, exactly as printed, with page and position.
2. If a field is missing, unclear or looks altered, return `null` with a reason. Do not guess, infer or fix numbers.
3. Do not describe or assess the person. Do not add fields.

### System prompt outline (packet summarizer)

1. Restate each criterion and its result in one line, using the reason code glossary.
2. Use only numbers present in the input. Do not recommend, soften or add context.
3. Output is rejected automatically if any number or verdict differs from engine output.

### Tools the model may call

| Tool | Used by | Effect | Guard |
| --- | --- | --- | --- |
| `get_application_status(application_id)` | Messenger | Read current state and missing items | Read only |
| `get_published_criteria(property_id)` | Messenger | Read the criteria text shown to all prospects | Read only |
| `draft_message(template_id, slots, language)` | Messenger | Draft a templated message for the Concierge to send | Slots validated; no free text in legal templates |
| `flag_for_human(application_id, reason_code, excerpt)` | Messenger | Open an escalation and pause automated replies | Always allowed |
| `submit_extraction(document_id, fields)` | Reader | Write a draft `Extraction` | Schema-validated |
| `submit_summary(packet_id, text)` | Summarizer | Attach a summary | Checked against engine output |

### Tools only the workflow engine calls

`order_bureau_report`, `evaluate_criteria`, `build_packet`, `enqueue_decision`, `record_decision` (person only), `generate_notice`, `send_notice`, `place_unit_hold`, `release_unit_hold`, `create_tenant_and_lease`. Each checks the state machine and the approval record before it runs.

### Model evaluation before launch

- Extraction accuracy on a labeled set of stubs, letters and statements, including voucher and benefits paperwork.
- Paired-message tests: the same question with different names, languages and stated household details must get the same answer.
- Red-team prompts that try to get a prediction, a judgment of a person, or a refusal of an accommodation.

## Human approval points

The owner, or their PM company, signs every outcome before the applicant hears it. Self-managing owners decide themselves. When a PM company is appointed, its user decides and the owner can choose to co-sign denials. An optional backup (a co-owner or assistant) receives packets the decider has not handled in 48 hours.

| Gate | Who approves | At launch | Can it become automatic? |
| --- | --- | --- | --- |
| Adopt or change a criteria set | Owner or PM company, after Compliance Agent review of the change | Person approves | Never |
| Resolve a document mismatch or tamper signal | Owner or PM company | Person decides | Never (the agent only flags) |
| Resolve a possible mismatched bureau record | Owner or PM company | Person decides | Never |
| Approve an applicant who passes every criterion | Owner or PM company | Person approves | Possibly, if the owner opts in after a clean audit record, as the platform matrix allows |
| Approve with conditions | Owner or PM company | Person approves | Never |
| Deny | Owner or PM company, citing failed criteria | Person approves | Never |
| Depart from the engine's recommendation | Owner or PM company with a written reason, flagged to Compliance | Person approves | Never |
| Conditional offer before a criminal check (fair-chance jurisdictions) | Owner or PM company | Person approves | Never |
| Individual assessment of a criminal record | Owner or PM company, using the guided checklist | Person decides | Never |
| Reasonable accommodation request | Owner or PM company, with Compliance Agent guidance | Person decides | Never |
| Human review after a decision | Owner or PM company, with a structured checklist | Person decides | Never |
| Send a lease offer | Part of the approval | Person approves | Follows the approve gate |

Each choice takes one tap plus reason codes, and the inbox never shows protected-class data. Because a solo owner is both the only reviewer and the person with the most at stake, the safeguards a staff team would provide (second review, consistency checks) are built into the inbox and the Compliance Agent's audit instead.

## Error handling

The rule for every failure is the same: stop, hold the applicant's place in the queue, tell them plainly that it is delayed, and never let a system error turn into a denial.

| Failure | Detection | Response |
| --- | --- | --- |
| Bureau timeout or outage | Order not returned within the bureau's SLA | Retry with backoff; after the budget, mark `verifying` as delayed, pause the queue timer, notify the applicant, the owner and platform operations |
| Bureau returns no record (thin file) | Empty or no-hit report | Treat as "no credit history", which the criteria must address explicitly (for example allow a guarantor or extra deposit). Never treat as a fail by default |
| Report possibly about the wrong person | Name, date of birth or address mismatch | Exclude the record, route to `needs_review`, ask the applicant to confirm |
| Unreadable or low-confidence extraction | Confidence below threshold or null fields | Ask the applicant for a clearer copy once, then route to a person; never guess values |
| Summary disagrees with engine output | Automatic checker | Drop the summary and show engine results only; log for model review |
| Rules engine error or missing criteria version | Exception or validation failure | Halt the application in its state; no packet built; alert platform operations |
| Jurisdiction rules missing for a property | Rules lookup returns nothing | Block screening for that property and tell the owner it is not yet available in that jurisdiction |
| Notice template missing for language or type | Generator lookup fails | Do not send; queue for a person; fall back to English plus a translated cover only if counsel approved that pattern |
| Notice delivery fails | Bounce or undelivered status | Retry on a second channel, then mail. Keep proof of every attempt |
| PMS write fails | Adapter error | Retry idempotently; the platform record stays the source of truth until sync succeeds |
| Duplicate submission or double order | Idempotency keys on application and order | Merge or ignore the duplicate; never charge or order twice |
| Reviewer decision conflicts with a newer fact (for example a corrected report) | Fact version check at decision time | Reject the decision and re-queue with the new facts |
| Model prompt-injection in an uploaded document | Instructions found in document text | Reader ignores them by design (extraction schema only); flag document for a person |

All retries are idempotent and every failure writes an audit event, so a reviewer or auditor can see exactly why an application was delayed.

## Metrics and fairness monitoring

Speed metrics show whether the agent is useful; consistency and fairness metrics show whether it is safe. A regression in the second group blocks any loosening of approval gates. Targets below are starting proposals to confirm in the pilot.

### Automation target

Platform goal: agents handle 95% of requests, and the rest escalate to a person. **Handled** means closed with no landlord action (the Concierge's definition). The staged target is over 70% at launch, reaching 95% in about 6 months. Legal, accommodation and tenancy decisions stay human and count inside the 5%.

For this agent, a request is any applicant or owner interaction: questions, status checks, document requests and reminders, consent, verification steps and notices. The approve, conditional or deny decision is a tenancy decision. It always takes one owner tap per application, and that tap counts in the 5%.

| Metric | Definition | Target |
| --- | --- | --- |
| Request automation rate | Applicant and owner requests closed with no landlord action | Over 70% at launch, 95% by month 6 |
| Owner touches per application | Landlord actions beyond the one decision tap | Under 0.5 at launch, under 0.1 by month 6 |

**Gates that make 95% hard:**

- **One decision tap per application:** required by design and never automatic for denials or conditions. Keep it to one tap with the packet pre-filled. Opt-in auto-approval of applicants who pass every criterion is the only lever, and only after a clean audit record.
- **Document mismatch and tamper flags:** the biggest driver of extra touches. Reduce them with payroll or bank income verification and better extraction, not by auto-resolving them.
- **Possible wrong-person bureau records:** reduce with stricter identity matching at the bureau, and ask the applicant first.
- **Criminal record individual assessment and accommodation requests:** always human, by law and policy. They are rare, so their effect on the rate is small.
- **Departures from the recommendation and disputes:** always human and expected to be rare.

### Speed and operations

| Metric | Definition | Starting target |
| --- | --- | --- |
| Time to complete | `submitted_at` to `completed_at` | Median under 2 days |
| Time to decision | `completed_at` to `decided` | Median under 1 business day |
| Queue order breaches | Decisions made out of completion order without a logged reason | 0 |
| Extraction accuracy | Fields matching human-verified values | 98% or better on key fields |
| Owner corrections to packets | Packets where a reviewer corrected a fact | Falling month over month |
| Notice delivery | Adverse action notices delivered within the policy window | 100% |

### Consistency and compliance

| Metric | Definition | Starting target |
| --- | --- | --- |
| Engine agreement | Decisions that match the engine recommendation | Tracked, with every override reviewed monthly |
| Determinism check | Re-running archived packets on the same rule version gives the same result | 100% |
| Adverse action completeness | Adverse decisions with a compliant notice and reason codes | 100% |
| Consent before order | Bureau orders with a valid consent row timestamped earlier | 100% |
| Accommodation handling | Requests routed to a person within the target time | 100% |
| Paired-message parity | Matched test inquiries receive equivalent answers and speed | No differences |

### Fairness review (monthly, platform-wide)

1. One owner may decide only a handful of applications a year, far too few for statistics. So fairness is measured across the whole platform, and per owner only for consistency (overrides, out-of-order decisions, denials citing criteria that passed).
2. The fairness job joins decisions to the separate voluntary demographic store and writes only aggregates. Agents and owners never see the store.
3. It reports approval, conditional and denial rates by group where counts are large enough, and which criteria drive denials, so the platform can fix a default criteria template that has an unjustified disparate impact (counsel picks the statistical test).
4. A platform reviewer records what was examined and any template change proposed. Changes go through W0, and owners are told when their adopted template changes.

## Open questions for Liam

- [ ] Should owners be able to opt into automatic approval of applicants who pass every criterion, or always tap to approve? (Assumed: always tap at launch.)
- [ ] Which screening service model: applicant-initiated and applicant-paid (simplest for small landlords) or landlord-paid? (Assumed: applicant-initiated.)
- [ ] Should the platform ship a default criteria template per jurisdiction that owners adopt and adjust? (Assumed: yes.)
- [ ] In what order should jurisdictions be switched on, given each needs counsel-reviewed rules?
- [ ] Will the platform collect voluntary demographic data for fairness monitoring, or rely on outside testing?
- [ ] Is there an attorney for the platform to review templates, consent forms, notices and rules per jurisdiction?
