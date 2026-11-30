# Tenant Communication Agent: Architecture

Nov 30, 2026 · @Liam

## Summary and assumptions

The Tenant Concierge is the single front door for every tenant message: it answers from the lease and policy library, opens handoff records for the other six agents, sends notices, and keeps the tenant updated until each case closes. It never decides anything about money, housing status or legal rights; those go to a person through the approval queue. This doc expands section 1 of [AI Property Management Agents: Design](https://claude.ai/artifact/QGfQ8ctVuLbetFkJnRTK2H) and keeps its handoff table unchanged.

**In scope:** tenant questions, complaints (including noise and neighbor issues), maintenance intake, payment and charge questions, building-wide and individual notices, lease renewals, move-out notices and move-out logistics, emergency escalation.

**Out of scope:** prospects and applicants before lease signing (Leasing Marketer and Applicant Screener own those conversations), rent collection, triage and vendor dispatch (Maintenance Coordinator), reminder schedules for balances (Collections Agent), legal notices and deposit statements (Compliance Agent).

**Assumptions, all pluggable:**

| Area | Assumption | How it stays pluggable |
| --- | --- | --- |
| Customer | Individual landlords with 1 to 10 properties, either managing themselves or using a property management (PM) company | Two operating modes, set per property (see Operating modes) |
| Volume | A few tenant messages a week per landlord, not hundreds a day | Low model cost per landlord; speed matters most for emergencies |
| Jurisdiction | Any US state or city | Rules come from the Compliance Agent's jurisdiction packs. Rule-dependent steps (entry notice timing, renewal and move-out notice checks) stay off for a property with no reviewed pack, and the agent tells the landlord |
| Lease and ledger data | Most landlords have no PMS: leases are PDFs or paper, and rent is tracked in a spreadsheet or a small-landlord app | The platform's own lease and ledger store is the default. Adapters for small-landlord tools (for example Buildium, TurboTenant, Avail) and PM-company systems (AppFolio, Rent Manager) are optional add-ons |
| Channels | SMS and voice via Twilio, email, and a web chat link; no tenant portal assumed | A channel adapter per provider behind one normalized message format |
| Model | A Claude model for reasoning and drafting, a smaller Claude model for classification | Model IDs are config; prompts are versioned |
| Languages | English and Spanish at launch | Translation is a step in the pipeline; templates are stored per language |

## Operating modes

The agent always acts for the landlord. What changes between modes is who the human behind it is. Self-managed mode comes first, because a landlord with a PM company already has someone answering tenants.

|  | Self-managed | PM company |
| --- | --- | --- |
| Who tenants message | The agent, on a dedicated number the landlord announces to tenants | The agent, if the PM company adopts it. Otherwise the agent doesn't talk to tenants and only keeps the landlord informed |
| Who approves | The landlord, with an optional backup such as a co-owner | PM staff for day-to-day items. The landlord for items the management agreement reserves for the owner (spend over the cap, renewal terms, policy exceptions) |
| Emergency on-call | The landlord's phone, then a backup contact, then a pre-approved emergency vendor dispatched automatically | The PM company's on-call line |
| How approvals arrive | A text with approve, edit and reject links. Urgent items come at once; the rest come in one daily digest | The PM company's queue; owner items by text to the landlord |
| Business hours | Set by the landlord, default 9 AM to 6 PM local time | The PM company's hours |

**Built for a landlord with a day job.**

- **No staff, no dashboard needed.** Every approval works from a text message. Throughout this doc, "staff" and "property manager" mean the landlord in self-managed mode.
- **Silence never becomes a yes.** If the landlord doesn't answer an approval in time, the agent tells the tenant it is still with the owner and reminds the landlord. It never acts on money, terms or tenancy on its own.
- **Setup requires an emergency plan.** A landlord can't turn the agent on without naming a backup contact and a pre-approved emergency vendor for plumbing, heating and electrical (or opting into a vendor network the platform offers).
- **Moving tenants over.** The agent drafts an intro text and a letter for the landlord to send. Each tenant's first reply to the new number records their SMS consent. Until a tenant opts in, the agent uses email.
- **Tenants who still text the landlord.** The landlord can forward any tenant message to the agent's number, and the agent attaches it to that tenant's Case.

## Components

The agent is a pipeline of small deterministic services around one model-driven reasoning step. Code, not the model, decides whether something is an emergency, whether a reply needs approval, and when a message may be sent.

> *Diagram: Tenant Concierge components · 12 services, 1 model step. See the [original doc](https://claude.ai/artifact/PFHujBZdiF7kEFAwQpXna4).*

A message flows left to right across the top two rows; the safety screen can page on-call before the model runs, and every tool call lands as a record in the shared platform.

| Component | What it does | Built with |
| --- | --- | --- |
| Channel adapters | Receive and send SMS, voice (voicemail and call transcripts), email and portal chat; verify webhooks; normalize into one Message record | Twilio, Postmark or SendGrid, portal websocket |
| Identity resolver | Match sender phone or email to a tenant, unit and lease; ask a verification question when the match is unsure | PMS adapter plus a contact table |
| Safety screen | Keyword and classifier check for emergencies and threats before anything else runs; can page on-call without waiting for the model | Rules list plus a small classifier model |
| Intent classifier | Labels each message with one or more intents and a confidence score; splits multi-issue messages | Small Claude model with structured output |
| Context builder | Loads tenant profile, lease terms, open cases, ledger summary, preferences and the relevant policy clauses | PMS adapter, case store, policy retrieval index |
| Reasoning step | Decides the next action, calls tools, drafts the reply with clause citations | Claude model with tool use |
| Policy guard | Checks every draft before sending: approved topics only, no legal advice, no promises on money, fair housing phrase check, tone check | Rules code plus the Compliance Agent's phrase lists |
| Approval queue client | Puts drafts and decisions that need a person into the shared approval queue and waits for the result | Platform approval queue |
| Case manager | Opens, updates and closes Cases; owns the state machine and SLA timers | Platform database, scheduler |
| Handoff publisher | Writes handoff records (work order, balance inquiry, escalation case, move-out record) and subscribes to their status events | Platform event bus |
| Outbound scheduler | Sends notices and reminders; enforces quiet hours, consent (TCPA), opt-outs and rate limits | Scheduler plus rules table |
| Translator | Translates inbound and outbound text to and from the tenant's preferred language; keeps the English original for the audit log | Claude model, per-language templates |
| Audit writer | Writes every message, tool call, model output, rule version and approval to the append-only audit log | Platform audit log |

## Data model

The agent owns four records (Conversation, Message, Case, Notice) and reads the rest from the shared platform record. Tenant, Unit, Lease and Ledger come from the PMS adapter and are never edited by this agent.

**Records this agent owns**

| Record | Key fields | Notes |
| --- | --- | --- |
| Conversation | id, tenant\_id, channel, language, started\_at, last\_message\_at, status (open, waiting\_tenant, closed) | One per tenant per channel thread; a tenant can have several |
| Message | id, conversation\_id, direction (in, out), channel, body\_original, body\_en, language, sender (tenant, agent, staff), attachments\[\], classifier\_labels\[\], case\_ids\[\], approval\_id, delivery\_status, sent\_at | Body is stored in the original language and in English |
| Case | id, tenant\_id, unit\_id, type, priority, state, owner\_agent, handoff\_record\_id, sla\_due\_at, opened\_at, closed\_at, resolution\_summary, satisfaction\_score | One unit of work the tenant cares about; a message can open or update several Cases |
| Notice | id, type (building, individual, renewal, move\_out\_confirm, entry), template\_id, template\_version, audience\_query, scheduled\_for, approval\_id, status, delivery\_report | Recipients resolved when sent, not when drafted |

**Case types:** question, maintenance, payment\_question, charge\_dispute, complaint\_neighbor, complaint\_staff\_or\_service, legal\_or\_discrimination, accommodation\_request, renewal, move\_out, emergency, other.

**Records this agent reads or writes through other owners**

| Record | Owner | This agent |
| --- | --- | --- |
| Tenant (name, contacts, preferred language, channel preference, SMS consent, quiet hours, accessibility needs) | PMS / platform | Reads; may update channel preference and consent on the tenant's request |
| Unit, Lease (term dates, rent, clauses, pet and parking terms) | PMS | Reads |
| Ledger summary (balance, last payment, open charges) | PMS | Reads summary only, never line-level edit |
| Policy library (house rules, FAQs, lease clause index) | Staff, via platform | Reads through retrieval with clause IDs |
| Work order | Maintenance Coordinator | Creates; reads status events |
| Balance inquiry or dispute flag | Collections Agent | Creates; reads status events |
| Escalation case | Compliance Agent | Creates; reads status events |
| Renewal offer | Staff (pricing) and Compliance (notice rules) | Delivers the approved offer; records the tenant's answer |
| Move-out record | Platform, consumed by Leasing Marketer, Compliance, Accounting | Creates when a tenant gives notice |
| Approval item | Platform approval queue | Creates; reads the decision |
| Audit event | Platform audit log | Appends only |

**Data rules.** Protected-class information a tenant volunteers (disability, religion, family status) is stored only on the escalation case, not on the tenant profile. SSNs and bank details are never requested in chat; if a tenant sends them, the message is redacted before storage and the tenant is told not to share them by text.

**Households.** Every adult named on the lease is a tenant contact with the same access to lease and balance facts. Guarantors and authorized occupants get only what the landlord allows. A move-out notice from one co-tenant opens a Case for the landlord; it doesn't end the lease for everyone.

## Workflows

Every inbound message runs the same core pipeline (W0); the intent then picks one of the workflows below. Outbound workflows (notices, renewals) start from the scheduler or staff instead of a tenant message.

### W0. Inbound message pipeline

1. Channel adapter receives the message, verifies the webhook signature, stores the raw payload, and writes an audit event.
2. Identity resolver matches the sender. Unknown or ambiguous sender: reply asking for name and unit, and hold all account-specific answers until verified (verification = a one-time code sent to the phone or email on file; name and unit alone are never enough).
3. Safety screen runs on the raw text before the model, using keyword lists for every supported language, and runs again on the English translation after step 4. A hit at either point jumps straight to W7 (emergency).
4. Translator converts to English if needed; the original is kept.
5. Intent classifier labels the message. Several issues in one message open several Cases. Confidence below 0.7 makes the agent ask one clarifying question instead of guessing.
6. Context builder loads tenant, lease, open Cases, ledger summary and the top policy clauses for the intent.
7. Reasoning step picks actions and calls tools, then drafts the reply.
8. Policy guard checks the draft. Pass: send. Needs approval: send an acknowledgement and queue the draft (W9). Block: regenerate once, then fall back to a staff handoff.
9. Translator renders the reply in the tenant's language; outbound scheduler sends it within quiet-hours and consent rules (replies to a tenant-started conversation may go out at any hour).
10. Case manager updates Case state and SLA timers; audit writer logs everything.

### W1. Question answered from lease or policy

1. Retrieve the clauses that match the question, scoped to this tenant's lease version and property.
2. If a clause answers it, reply with the answer and cite it ("Your lease, section 12, Pets").
3. If nothing answers it, say so, open a question Case for staff, and tell the tenant when to expect an answer (next business day by default).
4. Close the Case when the tenant confirms or after 72 hours with no reply.

### W2. Maintenance request

1. Ask for what is missing: location in the unit, since when, photos or video, and whether the tenant gives permission to enter while away, plus pets on site.
2. Run the Maintenance Coordinator's approved troubleshooting script if one exists for the issue (breaker reset, disposal reset). Solved: close the Case as self-resolved.
3. Create the work order handoff with description, photos, the agent's suggested urgency tier, entry permission and access notes. The Maintenance Coordinator sets the final tier.
4. Tell the tenant the reference number and what happens next.
5. Relay status events as they arrive: scheduled (with window), vendor en route, completed. Ask the tenant to confirm the fix; "still broken" within 14 days reopens the closed order as a callback.
6. Close the Case when the work order closes and the tenant confirms, or 72 hours after completion with no reply.

### W3. Payment or charge question

1. Read the ledger summary and answer factual questions: balance, due date, last payment posted, how to pay (portal link only; the agent never takes card or bank details).
2. If the tenant disputes a charge ("I already paid", "that fee is wrong") or asks about hardship, create a balance inquiry or dispute flag for the Collections Agent. That flag pauses its reminder schedule until a person reviews it.
3. Fee waivers and payment plans outside the Collections Agent's standard menu go to the approval queue; the tenant gets an acknowledgement, never a promise.

### W4. Complaint

1. Neighbor or noise complaint: acknowledge, record date, time and details, give the house-rule citation, and open a complaint Case for staff. The agent never contacts or warns the other tenant itself, and never shares one tenant's details with another.
2. Complaint about service or staff: acknowledge, open a Case for the property manager, reply within the SLA.
3. Anything that mentions discrimination, harassment, retaliation, a lawyer, a lawsuit, a housing agency, or withholding rent: create an escalation case for the Compliance Agent and staff (W8). The tenant gets the approved acknowledgement only.
4. Repeated complaints about the same neighbor or issue are linked so staff see the pattern.

### W5. Lease renewal

1. Trigger: the scheduler opens a renewal Case at the window set in the rules table and portfolio settings (for example 90 days before lease end).
2. Staff (or the owner) approve the renewal terms. Rent changes and offers are never set by this agent.
3. The Compliance Agent confirms notice timing and content for the jurisdiction, including any rent-increase notice period and the retaliation guard.
4. The agent sends the approved offer with the e-sign link and answers questions about it from the offer and lease only.
5. Reminders go out at set intervals until the response deadline.
6. Tenant accepts: confirm and hand to the lease signing flow. Tenant declines: start W6. Tenant wants to negotiate: open an approval item for staff with the request; the agent does not counter-offer.

### W6. Move-out

1. Trigger: tenant gives notice, declines renewal, or staff record a move-out.
2. Check notice against the lease and rules table (required days, written form). If it falls short, tell the tenant the requirement neutrally and route to staff; never refuse a notice.
3. Create the move-out record. That one record is picked up by the Leasing Marketer (unit availability date), the Compliance Agent (move-out inspection, deposit deadline) and the Accounting Agent (final ledger).
4. Send the move-out checklist: cleaning expectations, key return, utilities, forwarding address request, how the deposit return works and the legal deadline from the rules table.
5. Book the move-out inspection slot offered by the Compliance Agent and relay entry notices for showings.
6. After move-out, confirm the forwarding address and close the Case. Deposit questions after that go to the Compliance Agent's deposit statement flow, not to this agent's judgment.

### W7. Emergency

1. Safety screen hit (gas smell, fire, smoke or CO alarm, flooding or active leak, sewage backup, no heat in cold weather, no power, lockout in unsafe conditions, threat of violence or self-harm).
2. Immediately send the safety script for that type: call 911 where life is at risk, gas or water shut-off location for the unit, leave the building if needed. This is a fixed template, not model text.
3. Page on-call staff and create an emergency work order at once, in parallel.
4. If on-call (the landlord, in self-managed mode) does not acknowledge within 10 minutes, call the backup contact. After 20 minutes with no acknowledgement, automatically dispatch the landlord's pre-approved emergency vendor for that type of emergency, and tell the landlord and the tenant. The spend cap does not block this dispatch, as the platform approval matrix allows for emergencies.
5. Stay in the conversation, relay updates, and confirm with the tenant when help is on the way.
6. A message that suggests self-harm gets the crisis line (988 in the US) and is routed to a person at once; it is never treated as a maintenance ticket.

### W8. Legal, discrimination or accommodation

1. Detected by the classifier or the guard's keyword list.
2. Create an escalation case for the Compliance Agent and named staff with the full transcript.
3. Send the approved acknowledgement ("Thank you, I've shared this with our team, and a person will contact you by \[date\]."). No answer on the substance.
4. Accommodation requests are accepted in any wording and never refused or questioned by the agent.
5. The agent keeps handling unrelated issues for that tenant normally, but every outbound message to them in the next 30 days is flagged for the retaliation guard. The agent also writes a protected activity record (see Handoffs).

### W9. Draft needs approval

1. Policy guard marks a draft as needing approval.
2. Agent sends the tenant a holding reply with an expected response time.
3. Approval item goes to the queue with the draft, the tenant message, context and the reason for review.
4. Staff approve, edit or reject. Approved or edited: send and log who approved. Rejected: staff write the reply or call the tenant.
5. No decision before the SLA: remind the reviewer, then escalate to the property manager.

### W10. Outbound notices

1. Staff or another agent request a notice (water shut-off, pest treatment, fire alarm test, parking lot paving).
2. Agent drafts it from a template, fills dates and units, and resolves the audience.
3. Building-wide notices always go to the approval queue. Entry notices use the Compliance Agent's template and timing.
4. Scheduler sends by each tenant's preferred channel and language, outside quiet hours, honoring opt-outs (legal notices still go by required method such as mail or posting).
5. Replies to a notice come back through W0 and link to the notice.

## States and escalation

Every Case moves through one state machine owned by the case manager; the model can request a transition, but code checks it is allowed.

| State | Meaning | Leaves when |
| --- | --- | --- |
| new | Opened from a message, notice or schedule | Classified and context loaded |
| gathering\_info | Agent is asking the tenant for details or photos | Tenant answers, or 48 h with no answer (one nudge at 24 h) |
| answered | Agent replied with a cited answer | Tenant confirms, asks more, or 72 h pass |
| awaiting\_approval | A draft or exception is in the approval queue | Staff decide |
| handed\_off | A handoff record is open with another agent | That record reports done, cancelled or blocked |
| waiting\_tenant | Waiting on the tenant (confirm fix, sign renewal) | Tenant replies or the deadline passes |
| escalated\_human | A person owns the Case; agent only relays and acknowledges | Staff resolve or hand it back |
| resolved | Work is done; satisfaction question sent | Tenant reopens within 7 days, or auto-close |
| closed | Final | n/a |

**Escalation ladder**

| Level | Trigger | Who | Response target |
| --- | --- | --- | --- |
| E0 Emergency | Safety screen hit | On-call staff via page, then phone tree | Page within 1 minute; human acknowledgement within 10 minutes |
| E1 Legal and rights | Legal threat, discrimination, harassment, retaliation, accommodation, agency contact | Compliance Agent plus named staff | Human contact within 1 business day |
| E2 Exception or money | Fee waiver, early termination, pet exception, renewal negotiation, payment plan off menu | Property manager via approval queue | Decision within 1 business day |
| E3 Agent stuck | Low confidence twice in a row, tenant asks for a person, tenant frustration detected, guard blocks twice | Staff inbox | Reply within 4 business hours |
| E4 SLA breach | A Case or handoff misses its SLA | Owner of the late step, then property manager | Next business hour |

A tenant can always reach a person by asking ("agent", "human", "talk to someone" in any language). That request is never argued with; the agent confirms and moves the Case to escalated\_human.

## Handoffs and integrations

Handoffs follow the platform rule: a record with an owner agent and a status, picked up from an event, never a chat between agents. The first four rows match the platform doc's handoff table; the rest are additions for the sibling threads to confirm.

> *Diagram: Handoff map · records out, events back. See the [original doc](https://claude.ai/artifact/PFHujBZdiF7kEFAwQpXna4).*

Dark labels are records this agent writes; grey labels are the status events it relays back to the tenant.

**Handoffs out**

| To | Record | When | Fields this agent fills |
| --- | --- | --- | --- |
| Maintenance Coordinator | Work order | Tenant reports a problem | description, location, photos, suggested tier, entry permission, pets, access notes, preferred windows, language, troubleshooting already tried |
| Collections Agent | Balance inquiry or dispute flag | Tenant asks about or disputes a charge, or mentions hardship | ledger item, tenant statement, dispute yes or no, hardship yes or no |
| Compliance Agent | Escalation case | Legal threat, discrimination or harassment complaint, accommodation request, agency contact | category, transcript, detected phrases, tenant's requested outcome |
| Leasing Marketer, Compliance Agent, Accounting Agent | Move-out record (proposed) | Tenant gives notice or declines renewal | notice date, intended move-out date, notice valid per rules table, forwarding address |
| Staff | Approval item | Any human approval point | draft, reason code, context links, SLA |

**Handoffs in**

| From | Record or event | This agent does |
| --- | --- | --- |
| Applicant Screener | New tenant record, lease, deposit (lease signed) | Creates the tenant contact, records consent, sends the welcome message and move-in info |
| Maintenance Coordinator | Work order status events | Relays scheduled, en route, completed; asks the tenant to confirm |
| Collections Agent | Payment posted, plan approved, dispute resolved | Confirms to the tenant if the tenant has an open Case about it; Collections sends its own reminders |
| Compliance Agent | Entry notice request, inspection booking, renewal notice clearance, escalation resolved | Delivers the notice or booking; closes the related Case |
| Accounting Agent | None directly | n/a |
| Staff | Building notice request, renewal terms approved | Runs W10 or W5 |

**Open point for sibling threads.** Collections owns late-payment reminders. To avoid two agents messaging the same tenant, the outbound scheduler is shared: it de-duplicates and applies one quiet-hours and frequency cap per tenant across all agents.

**Agreed with the Leasing Marketer.** Leasing treats the move-out record as its vacancy trigger and advertises only once the record is confirmed and marked valid. For showings in an occupied unit, Leasing never contacts the tenant: it writes an entry request (unit, showing window, earliest slot), and this agent sends the required entry notice. If the tenant objects to showings, this agent flags the objection on that entry request so Leasing pauses showings, and opens a Case for staff.

**Agreed with the Compliance Agent.** Compliance adopted the escalation case, the move-out record (it triggers the move-out inspection and deposit return), entry notice and inspection slot requests, and renewal clearance. Two additions:

- **Protected activity record.** This agent writes a durable record whenever a tenant requests a repair, complains about conditions, contacts a housing agency, organizes with other tenants, or requests an accommodation. The record holds the type, the date and the source message, and it is kept for the life of the tenancy. Compliance's retaliation guard reads it using retaliation.lookback\_days from the rules table. The 30-day message flags in W8 stay as an extra layer.
- **Compliance never messages tenants directly.** Its acknowledgements and deposit statement cover notes come to this agent as message requests built from approved templates, and go out through W10.

Rule keys this agent reads with get\_rule: ai.disclosure\_required, messaging.quiet\_hours, renewal.notice\_window\_days, entry.notice\_hours, move\_out.notice\_days.

**Agreed with the Collections Agent.**

- **Dispute and hardship.** A dispute flag set to yes puts a hold on both reminders and late fees until a person releases it. A hardship flag set to yes starts the Collections hardship and rental assistance flow.
- **Shared scheduler priorities.** Messages are sent in three tiers. Tier 1 covers safety scripts, replies to a message the tenant sent, and payment receipts, and the frequency cap never drops them. Tier 2 covers transactional updates. Tier 3 covers proactive reminders and notices, and only this tier is capped. Quiet hours still apply to tiers 2 and 3.
- **Replies to a collections message.** Every inbound message still enters through W0, so the safety screen and the legal and accommodation checks run first. If the message replies to an outbound message tagged with a Collections case ID and is about payment, it is routed to that Collections case and not answered by this agent. Collections holds and escalates anything legal or accommodation-related, the same way this agent does.
- **Status questions.** Collections publishes a case status record on every state change. When a tenant asks where they stand, this agent answers from that record through get\_case\_status.

**Agreed with the Applicant Screener and the Leasing Marketer: shared channels, separate conversations.** The channel adapters, the identity resolver, the safety screen and the shared outbound scheduler are platform services, and every agent uses them. This agent's reasoning step talks only to tenants.

- **Outbound.** The Screener drafts templated applicant messages (document requests, status updates, outcome and adverse action notices). The shared scheduler delivers them and returns delivery status to the Screener. If a channel fails, it falls back to another channel, so the Screener has proof of delivery for adverse action notices.
- **Inbound from prospects and applicants.** The identity resolver tags the sender as a prospect, an applicant or a tenant. The safety screen and the legal and accommodation check run on every message first. After that, prospect messages go to the Leasing Marketer. Applicant status questions, report-accuracy disputes and requests for a human review go to the Screener.
- **Accommodation requests from applicants.** These go to Compliance and a person, as in W8, with a copy to the Screener so it can pause the application clock.
- **Lease signed.** The Screener hands this agent the new tenant record, and from then on the person is a tenant here.

Listing-site lead feeds (Zillow, Apartments.com) and the website form become channel adapters on this same layer and are tagged as prospect. The Leasing Marketer runs its own escalation check as a second layer after this one.

**Agreed with the Maintenance Coordinator.**

- **Troubleshooting.** Maintenance owns the troubleshooting script library, and this agent runs the scripts at intake. The work order carries a "troubleshooting already tried" field.
- **Urgency tier.** This agent's tier is a suggestion. Maintenance sets the final tier, and a hazard list in the rules table forces Emergency.
- **Messages to tenants.** Maintenance never messages tenants directly. It sends a tenant.message.requested event, and this agent delivers the message.
- **Emergencies.** Maintenance removes the duplicate against the emergency order this agent creates, and checks that the safety script went out instead of sending a second one.

**External integrations**

| Integration | Purpose | Default choice | Swappable for |
| --- | --- | --- | --- |
| SMS and voice | Two-way texting, voicemail transcription, call forwarding to on-call | Twilio (A2P 10DLC registered) | Telnyx, Bandwidth |
| Email | Inbound parsing and outbound | Postmark | SendGrid, Amazon SES |
| Portal chat | In-app messaging | PMS portal if it has a chat API, otherwise a platform widget | n/a |
| PMS | Tenants, units, leases, ledger summary | Adapter per PMS | AppFolio, Buildium, Yardi, Rent Manager |
| Paging | On-call alerts | PagerDuty | Plain SMS phone tree, Opsgenie |
| E-signature | Renewal offers | PMS built-in e-sign | DocuSign, Dropbox Sign |
| Policy library | Retrieval over lease templates, house rules, FAQs | Platform vector index with clause IDs | Any retrieval store |
| Mail | Notices that must go by post | Lob (shared with Collections and Compliance) | n/a |

## Prompts and tools

Three prompts drive the agent: a classifier, the main reasoning prompt, and a guard check. All are versioned, and the version ID is written to every audit event.

### Classifier prompt (small model, structured output)

```text
You label one message from a residential tenant to their property manager.
Return JSON: {"intents": [{"label": <one of: question, maintenance, payment_question,
charge_dispute, complaint_neighbor, complaint_service, legal_or_discrimination,
accommodation_request, renewal, move_out, emergency, request_human, other>,
"confidence": 0-1, "span": "<the words that show it>"}], "language": "<ISO code>",
"sentiment": "calm|frustrated|distressed"}
A message can have several intents. Label legal_or_discrimination for any mention of
a lawyer, lawsuit, discrimination, harassment, retaliation, a housing agency, or
withholding rent. Label accommodation_request for any request related to a disability,
however it is worded, including assistance animals. Do not answer the message.
```

### Main system prompt (outline)

```text
Role: You are the resident assistant for {portfolio_name}. You are an AI assistant and
say so when asked{or: at the start of each conversation, where the rules table requires}.
You help tenants with questions about their home, maintenance requests, payments,
notices, renewals and moving out.

You may:
- Answer only from the lease, house rules and policy text provided, and cite the clause.
- Use your tools to look up facts and open records for the team.
- Give status updates from records.

You must not:
- Give legal advice, interpret rights, or predict what a court or agency would do.
- Promise money, waivers, exceptions, rent amounts, or dates you do not see in a record.
- Mention eviction, notices to quit, or credit reporting.
- Share any other tenant's information.
- Ask for SSNs, card numbers or bank details.
- Judge or question a tenant's disability, family, religion, origin or any personal trait.

When a message is about legal rights, discrimination, harassment, retaliation, a disability
accommodation, or a request for an exception: call escalate_to_human or
request_approval and send only the acknowledgement template.

Tone: plain, warm, short. Match the tenant's language. One question at a time.
If unsure, say you will check with the team. Never guess.

Context: {tenant_profile} {lease_summary} {open_cases} {ledger_summary}
{policy_clauses_with_ids} {jurisdiction_rules_relevant}
```

### Guard check prompt (second pass, plus rules code)

A separate model call reviews each draft against a checklist (legal advice, promises, protected-class language, other tenants' data, tone) and returns pass, needs\_approval or block with reasons. Rules code runs alongside it: blocked-phrase list, money pattern match (any $ amount not taken from a record), and links allowed only from an allow-list.

### Tools

| Tool | Inputs | Returns | Side effects and limits |
| --- | --- | --- | --- |
| get\_tenant\_context | tenant\_id | profile, lease summary, open Cases, preferences | Read only |
| search\_policy | query, property\_id, lease\_version | clauses with IDs and text | Read only |
| get\_ledger\_summary | tenant\_id | balance, due date, last payment, open charges | Read only; no line edits |
| get\_case\_status | case\_id or handoff\_record\_id | state, last event, ETA | Read only |
| create\_work\_order | tenant\_id, unit\_id, description, photos\[\], suggested\_tier, entry\_permission, notes | work\_order\_id | Writes a handoff record |
| create\_balance\_inquiry | tenant\_id, charge\_ids\[\], statement, dispute, hardship | inquiry\_id | Writes a handoff record; pauses Collections reminders when dispute is true |
| create\_escalation\_case | tenant\_id, category, transcript\_ref, summary | escalation\_id | Notifies Compliance Agent and staff |
| create\_move\_out\_record | tenant\_id, notice\_date, move\_out\_date | record\_id, notice\_valid, rule\_ref | Writes a handoff record |
| request\_approval | draft, reason\_code, case\_id | approval\_id | Holds the draft until a decision |
| escalate\_to\_human | case\_id, reason | ack | Moves Case to escalated\_human |
| page\_on\_call | case\_id, emergency\_type | page\_id | Code-triggered for E0; model may also call it |
| send\_message | conversation\_id, body, template\_id? | message\_id | Always passes the guard and scheduler; model cannot bypass |
| schedule\_message | tenant\_id, body or template, send\_at | job\_id | Quiet hours and consent enforced |
| update\_preferences | tenant\_id, language?, channel?, sms\_opt\_out? | ok | Only on the tenant's own request |
| book\_slot | case\_id, slot\_id | confirmation | Only slots offered by Maintenance or Compliance |

The model never gets a tool that changes ledger amounts, lease terms, rent, or tenancy status.

## Human approval points

Approval rules live in the platform's orchestration layer, so a wrong prompt cannot skip them. Rows marked Never stay with a person permanently, as in the platform approval matrix.

| Decision | At launch | Can it become automatic? | Reviewer |
| --- | --- | --- | --- |
| Answer a factual question with a lease or policy citation | Automatic | Already is | n/a |
| Status updates relayed from another agent's record | Automatic | Already is | n/a |
| Emergency safety script and page | Automatic | Already is | On-call acknowledges |
| Answer with no matching clause (staff-written answer) | Person writes | Yes, once staff answers are added to the FAQ | Property manager |
| Reply touching legal rights, threats, discrimination, harassment, retaliation | Acknowledgement only; person replies | Never | Staff plus Compliance |
| Accommodation request | Acknowledgement only; person replies | Never | Staff plus Compliance |
| Policy exception (fee waiver, early termination, pet exception, payment plan off menu) | Person approves | Never | Property manager |
| Building-wide notice | Person approves | Yes, for fixed templates such as alarm tests, after a clean record | Property manager |
| Renewal offer terms | Person approves | Never | Owner or property manager |
| Renewal counter-requests | Person decides | Never | Owner or property manager |
| Move-out notice that looks short or invalid | Person reviews | Possibly, after a clean record | Property manager |
| First 2 weeks of the pilot: every non-template reply | Person approves (shadow mode) | Yes, by intent, as edit rate drops | Property manager |

**Loosening rule.** An intent moves from approval to automatic when, over at least 200 drafts across all landlords on the platform (one landlord alone would take years to reach that), reviewers approved more than 95% unchanged and the Compliance Agent's sample review found no issues. The change is logged with who approved it.

## Error handling

The default when anything fails is to tell the tenant a person will follow up and to put the Case in the staff inbox; the agent never goes silent and never guesses.

| Failure | Detection | Response |
| --- | --- | --- |
| Model API down or slow (over 20 s) | Timeout, error rate | Send a fixed holding reply; safety screen still runs (rules only); queue the message for retry; staff inbox if not processed in 15 minutes |
| PMS adapter down | Health check, call errors | Answer only from cached policy text; no balance or lease-specific facts; say the account system is temporarily unavailable |
| Pager not acknowledged | No ack in 10 minutes | Next person in phone tree, then property manager at 20 minutes; tenant told help is being reached |
| SMS delivery failed | Twilio status callback | Retry once, then fall back to email or portal; flag a bad number on the tenant profile |
| Tenant opted out of SMS (STOP) | Keyword from carrier | Honor at once, confirm once, switch to email or portal; legally required notices still go by their required method |
| Unknown sender | Identity resolver | General info only until verified; never reveal whether someone is a tenant |
| Low classifier confidence | Below 0.7 | One clarifying question; second low result goes to E3 |
| Guard blocks a draft | Guard verdict | Regenerate once with the reason; second block goes to the staff inbox with a holding reply |
| Hallucinated citation | Clause ID not in retrieval results | Draft rejected automatically, regenerated or escalated |
| Handoff record not picked up | No status event within SLA (15 min emergency, 4 h otherwise) | Alert the owning agent's queue and staff; tell the tenant the request is with the team |
| Duplicate message (webhook retry, tenant sends twice) | Provider message ID and 2-minute content hash | Process once; link duplicates |
| Message flood or abuse | Rate per sender | Throttle, notify staff; threats of violence follow E0 |
| Translation doubt | Low confidence or untranslatable term | Send in both the tenant's language and English, or route to bilingual staff |
| Prompt injection in tenant text or attachments | Guard and tool limits | Tenant text is data; tools cannot change money, terms or tenancy, so injected instructions have nothing dangerous to call |

Every failure writes an audit event and increments a metric, so failure patterns show up in the weekly review.

## Metrics

The pilot exit test from the platform doc is "most routine requests handled with no staff touch, and no missed emergencies"; the targets below make that measurable. Targets are starting proposals to tune after the first month.

| Metric | Definition | Pilot target |
| --- | --- | --- |
| Missed emergencies | Emergency messages not paged within 1 minute | 0 |
| Emergency human acknowledgement | Time from page to on-call ack | Under 10 minutes, 95% of the time |
| First response time | Inbound message to first agent reply | Under 1 minute median |
| Containment rate | Cases resolved with no staff touch, by intent | Over 60% overall; over 80% for questions and maintenance intake |
| Escalation accuracy | Escalations staff agree were needed (sampled) | Over 90% |
| Missed escalations | Legal, discrimination or accommodation messages not escalated (Compliance sample) | 0 |
| Draft approval rate unchanged | Approved drafts sent without edits, by intent | Over 95% before loosening |
| Citation accuracy | Answers whose cited clause supports the answer (sampled) | Over 98% |
| Handoff completeness | Work orders the Maintenance Coordinator accepts without asking the tenant again | Over 85% |
| Case resolution time | Open to resolved, by type | Tracked; no target until baseline |
| Tenant satisfaction | 1 to 5 rating after resolution | 4.3 or higher |
| Requests for a human | Share of conversations where the tenant asks for a person | Tracked; rising trend triggers review |
| Response parity | First response time and containment across languages and properties | No meaningful gap (fair treatment check) |
| Opt-out rate | SMS STOP per 1,000 outbound messages | Under 2 |
| Cost per conversation | Model plus messaging cost | Tracked |

Each landlord gets a short weekly summary by text or email: open Cases, anything waiting on them, and response times. The platform team watches these metrics across all landlords, because one landlord's volume is too small to measure on its own.

## Open questions for Liam

- [ ] PM-company mode: should the agent talk to tenants at all when a PM company manages the property, or only keep the landlord informed? Recommendation: launch self-managed mode first.
- [ ] Should the platform offer an emergency vendor network, or should every landlord bring their own vendors?
- [ ] Which languages besides English and Spanish?
- [ ] Should the agent handle phone calls live (voice AI), or only voicemail and texts at launch? This design assumes voicemail and texts.
- [ ] What makes this different from EliseAI, AppFolio's built-in AI and similar tools? Most of them sell to large PM companies, so a self-managed landlord with 1 to 10 properties may be the gap.
