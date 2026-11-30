# Leasing Marketing Agent: Architecture

Nov 30, 2026 · @Liam

## Summary

The Leasing Marketer fills an individual landlord's vacant units by running four loops: publish a listing, answer every lead the same way within 5 minutes, book and follow up on showings, and hand applicants to the Applicant Screener. It replies to leads and books showings on its own from approved templates. The approver (the owner, or their property management company if they use one) approves every rent or concession change and every paid ad, and approves new listing copy until the copy track record is clean. Nothing leaves the platform without passing the Compliance Agent's fair housing check.

This design follows the [platform design](https://claude.ai/artifact/QGfQ8ctVuLbetFkJnRTK2H): handoffs are records on the shared data model, the orchestration layer enforces approval gates, and every action writes to the audit log.

**In scope:** vacancy detection, listing drafts, rent suggestions, syndication to listing sites, lead intake and replies, showing scheduling and reminders, post-showing follow-up, application link and handoff, leasing funnel reporting.

**Out of scope:** judging applicants (Applicant Screener), lease signing (Applicant Screener), make-ready work and photos of repairs (Maintenance Coordinator), talking to current tenants about anything except their own move-out showings (Tenant Concierge).

**Who it serves.** Individual landlords with 1 to 10 properties, in one of two modes:

- **Self-managed:** the owner is the approver, the showing host and the person every escalation goes to. There is no staff queue or on-call rota, so the agent does more of the routine work and asks the owner only for real decisions, by one-tap approvals on SMS or email.
- **PM-managed:** the owner's property management company is the approver and host. The owner still sets the target rent and concession limits and sees the weekly report.

A small landlord turns over only a few units a year, so the agent must work with almost no setup: one vacancy at a time, unit facts captured once, and free listing channels first.

**Assumptions**

- General-purpose design for US residential long-term rentals. There is no pilot market; anything that varies by state or city comes from the Compliance Agent's rules table, so no location logic lives in this agent.
- Property management software (PMS) is optional. In no-PMS mode the platform is the system of record: unit facts, photos, rent and applications live on the shared record. With a PMS (common for PM companies; small landlords may use a lightweight tool), an adapter syncs them.
- The owner-occupied small-building exemption in federal fair housing law does not cover advertising: discriminatory ads are barred for every landlord. The agent applies the full advertising rules to every unit.
- Showings are hosted by the owner or PM, or self-guided where the owner sets up a smart lock or lockbox (later phase). The agent never hosts.
- The model is Claude, called through the Anthropic API with tool use. Deterministic code, not the model, does matching, scheduling, rule checks and routing.

## Components

The agent is one event-driven service with a model-based reasoning core and deterministic code around it. The model writes and converses; code decides who gets what, when, and whether a gate applies.

| Component | What it does | Model or code |
| --- | --- | --- |
| Event router | Subscribes to platform events (unit available, unit ready, new lead, showing due, approval decided) and starts the right workflow. Owned by the shared orchestration layer. | Code |
| Vacancy planner | Turns a move-out record, an owner's "this unit is coming free" message, or a PMS non-renewal into a vacancy record with an available date, a marketing start date and a target rent request. | Code |
| Listing composer | Drafts listing copy from unit facts only, using approved templates and the approved phrase list. | Model |
| Rent advisor | Pulls comparables, computes a suggested rent band and writes the reasoning for the approver. | Code computes, model explains |
| Syndication manager | Publishes, updates and takes down listings on each channel through adapters; reconciles what is live against what should be. | Code |
| Lead intake | Receives prospect messages from the platform's shared messaging layer (channel adapters, identity resolver, safety screen, legal and accommodation check, outbound scheduler), plus lead feeds from listing sites. Turns them into one lead record, deduped by phone and email. | Code |
| Lead conversation engine | Answers prospect questions from the unit fact sheet and published criteria, offers showing times, sends the application link. | Model, inside a fixed tool set |
| Fair housing guard (local) | Runs the blocked-phrase list and structural checks on every outbound message before send; calls the Compliance Agent's review for listings and ads. | Code, plus Compliance Agent |
| Showing scheduler | Offers slots from agent calendars, books, reschedules and cancels, sends reminders, records attendance. | Code |
| Follow-up sequencer | Runs the same cadence for every lead (no-reply nudges, post-showing follow-up, close-out). | Code |
| Handoff publisher | Creates the application handoff record for the Applicant Screener with lead history. | Code |
| Reporting | Builds the funnel per unit and the weekly days-on-market review. | Code |

All components read and write the shared record and the audit log. In no-PMS mode one more step runs before the first listing: **unit fact intake**, where the model drafts the unit fact sheet from a short owner form, an old listing or the owner's photos, and the owner confirms every field once. The confirmed sheet is then the only source for copy and answers. The diagram below shows how the parts connect; "Approval queue" means the owner's (or PM's) one-tap approvals.

> *Diagram: Leasing Marketer components · 10 parts, 4 platform services. See the [original doc](https://claude.ai/artifact/VuP9X3cZCPpayyijSHkt5J).*

Only two components call the model for words; the guard sits between every component and the outside world.

## Data model

Seven records belong to this agent; it reads four shared ones. Leads hold contact details and conversation, never protected-class data: no age, family size, religion, national origin, disability or source of income fields, and free text that mentions them is not used for any decision.

**Records this agent owns**

| Record | Key fields | Notes |
| --- | --- | --- |
| Vacancy | id, unit\_id, available\_date, marketing\_start, status, target\_rent\_request\_id, listing\_ids, days\_on\_market | One per unit turnover. Status drives the vacancy state machine. |
| Listing | id, vacancy\_id, version, copy\_text, photo\_ids, rent, deposit, concessions, criteria\_doc\_version, compliance\_review\_id, approval\_id, status | Immutable versions. Only an approved version can be syndicated. |
| ChannelPost | id, listing\_version, channel, external\_id, status, last\_synced\_at, error | One per channel per listing version. |
| RentRecommendation | id, vacancy\_id, comps\_snapshot, suggested\_low, suggested\_high, reasoning, approved\_rent, approver\_id | The approved rent is the only rent any listing may show. |
| Lead | id, vacancy\_id (nullable), source, name, phone, email, consent\_sms, consent\_email, preferred\_language, desired\_move\_in, bedrooms\_wanted, status, first\_response\_at, owner (agent or person) | Deduped by phone and email. No protected-class fields. |
| Conversation turn | id, lead\_id, channel, direction, text, template\_id, model\_call\_id, guard\_result, sent\_at | Every inbound and outbound message, for the audit and for consistency sampling. |
| Showing | id, lead\_id, unit\_id, type (agent-led, self-guided, virtual), slot\_start, slot\_end, host\_id, status, reminder\_ids, outcome | Self-guided adds access code and ID check fields later. |

**Shared records it reads**

| Record | Owner | Used for |
| --- | --- | --- |
| Unit facts (beds, baths, square feet, amenities, pet policy, accessibility features, utilities, parking) | Owner-confirmed fact sheet on the platform, or the PMS via adapter | The only allowed source for listing copy and answers |
| Screening criteria document (versioned) | Applicant Screener (owner adopts platform defaults or edits them) | Shared word-for-word with every lead |
| Jurisdiction rules table (protected classes, application fee caps, advertising rules, quiet hours) | Compliance Agent | Guard checks and required disclosures |
| Owner settings (management mode, approver: owner or PM contact, target rent, allowed concessions, response window, showing availability, paid ad budget) | Platform | Gates and limits |

**Handoff records it creates:** Listing or ad for review (to Compliance Agent), Application with lead history (to Applicant Screener), Showing entry request for occupied units (to Tenant Concierge, which sends the entry notice), Approval request (to the human approval queue).

Retention: leads that never apply are deleted or anonymized after a set period (assumed 24 months unless the rules table sets a different limit for the state). Conversation logs stay for the audit period the rules table sets.

## Workflows

Seven workflows cover the agent's job. Each is triggered by an event on the shared record, and each step writes to the audit log. Diagrams for the first two, the busiest, follow the steps.

### W1. Vacancy to live listing

Trigger: a move-out record from the Tenant Concierge (written when a tenant gives notice or declines renewal) once it is confirmed and marked valid under the rules table, a message from the owner or PM that a unit is coming free, a non-renewal in the PMS if there is one, or Unit ready with photos from the Maintenance Coordinator. A proposed but unconfirmed move-out record starts only steps 1 and 2, so the unit is never advertised on a notice that may be withdrawn.

1. Vacancy planner creates the Vacancy record with available date and marketing start (assumed 30 days before available, set per owner).
2. Rent advisor pulls comparables and days-on-market history and builds a suggested rent band with reasoning.
3. Approval request: rent, deposit and any concession go to the approver (the owner, or their PM) as a one-tap SMS or email with the band and reasoning. Nothing else proceeds until approved. Reminders follow at 24 and 48 hours.
4. Listing composer drafts copy from unit facts, the approved rent and the current screening criteria version. If an approved template fits the unit type, it fills the template; otherwise it writes new copy.
5. Local guard runs the blocked-phrase list and checks that every claim maps to a unit fact.
6. Handoff: Listing for review goes to the Compliance Agent. Blocked copy comes back with neutral wording suggestions; the composer revises once, then sends it to the approver with the reasons if it is still blocked.
7. Approval request: the approver sees a preview and approves the copy and photos (at launch, every listing). Later, template copy that passes review auto-publishes.
8. Syndication manager publishes to each channel that has a posting API or feed, stores external ids and confirms the posts are live. For channels without one, it gives the owner a ready-to-paste post with a tracked reply number or email, and asks them to confirm once posted.
9. Vacancy moves to Marketing. Lead intake starts routing leads for this unit.

The Maintenance Coordinator emits an estimated ready date when make-ready starts and unit.ready (completion date, photos tagged listing-suitable or condition record) when every item is closed. Only listing-suitable photos are used; if there are none, the agent asks the owner for a few phone photos, with a shot list. Before the unit is ready, listings say "Available from \[date\]" and offer showings only after the make-ready date, or virtual tours.

> *Diagram: W1 vacancy to live listing · 2 human gates. See the [original doc](https://claude.ai/artifact/VuP9X3cZCPpayyijSHkt5J).*

Blocked copy loops back once for a rewrite, then goes to a person; template copy can later skip the copy gate, the rent gate never.

### W2. Lead response

Trigger: new inbound lead or message from any channel.

1. Lead intake normalizes the lead, dedupes it against existing leads and links it to a vacancy if the source names one.
2. Check consent and quiet hours. A lead that wrote in gets a reply on the same channel; outbound SMS needs consent and respects quiet hours from the rules table.
3. Check for escalation triggers (see States and escalation). If any fire, hand to a person, send the standard acknowledgement and stop.
4. Conversation engine drafts a reply using only the unit fact sheet, the published screening criteria, the approved FAQ and available showing slots.
5. Local guard checks the draft: blocked phrases, no statements about who would fit, no invented facts, required disclosures present.
6. Send. Record first\_response\_at. Target: under 5 minutes, at any hour, for every lead.
7. If the lead asks to see the unit, go to W3. If the lead asks to apply, send the application link and the criteria, then go to W5.
8. If the unit is no longer available, offer the same set of other available units that match the lead's stated bedroom count and budget, ranked by the same rule for everyone.

> *Diagram: W2 lead response · 2 checks before any reply leaves. See the [original doc](https://claude.ai/artifact/VuP9X3cZCPpayyijSHkt5J).*

A draft that fails the guard is rewritten once; a second failure goes to a person, so a blocked message is never sent.

### W3. Showing scheduling

1. Offer the next available slots from the host's connected calendar, or from weekly showing windows the owner sets if they have no calendar to connect (assumed three choices across two days).
2. Occupied units: the agent never contacts the current tenant. It creates an entry request with the showing window, and the Tenant Concierge sends the entry notice the rules table requires. Prospects are offered only slots where the notice period can be met.
3. Book on confirmation; create the Showing record and calendar event; send confirmation with address, parking and what to bring.
4. Reminders at 24 hours and 2 hours before. Ask the lead to confirm; release the slot if they cancel.
5. Reschedule or cancel on request, in conversation.
6. After the slot, the host marks attended or no-show (or the agent asks the host if they have not).
7. Self-guided tours (later phase): verify ID through the tour provider, issue a time-boxed access code, and confirm the door was locked afterward.

### W4. Post-showing follow-up

1. Within 2 hours of an attended showing, send a thank-you with the application link and criteria.
2. Nudge at day 1 and day 3 if no application. Close the lead after day 7 with a note that they can reply any time.
3. No-shows get one rebooking offer, then the same close-out.
4. Every lead gets this cadence. The sequencer does not vary it by anything about the lead.

### W5. Application handoff

Trigger: the PMS reports an application started or submitted for the unit.

1. Match the application to the lead by email and phone.
2. Create the Application handoff record for the Applicant Screener: lead id, unit, listing version and criteria version shown, conversation and showing history, timestamps.
3. Move the lead to Applied. Stop marketing follow-ups to that lead.
4. Keep the listing live until the Screener emits lease.signed. When the Screener places a unit hold, show "application pending" on the listing and in replies if the owner allows it; when it releases the hold or emits application.closed (withdrawn, denied, expired, incomplete, conditions declined), return the vacancy to Marketing. The handoff record never carries lead-quality notes or impressions of the prospect; the Screener keeps conversation history by reference for audit only.

### W6. Weekly pricing and performance review

1. Every Monday, compute leads, showings, applications and days-on-market per vacancy.
2. Flag listings with fewer than the target leads or showings (thresholds set per owner).
3. Rent advisor proposes a change with reasoning: rent, concession, photos, or copy. Every rent or concession change goes to the approver; nothing changes on its own.
4. On approval, create a new listing version and re-run W1 from step 4.

### W7. Close-out

Trigger: lease signed (from the Applicant Screener) or the unit is taken off the market.

1. Take down every channel post and confirm each is gone.
2. Tell open leads for that unit it is no longer available and offer other matching units, the same way for everyone.
3. Close the Vacancy and record final days-on-market and the leased rent.

### Paid ads (when used)

A paid campaign is a separate request: the agent drafts the ad and targeting, the Compliance Agent reviews it, and the approver approves every campaign and its budget. Meta ads must run in the housing special ad category, which limits targeting by age, gender and zip code. The agent never proposes audiences based on demographics, interests that stand in for them, or lookalikes of past tenants.

## States and escalation

Two state machines drive the agent: one per vacancy and one per lead. Transitions are made by code on events, never by the model choosing a state.

**Vacancy states**

| State | Enters when | Leaves to |
| --- | --- | --- |
| Pre-marketing | Notice to vacate or non-renewal recorded | Pricing |
| Pricing | Rent recommendation drafted | Listing draft (rent approved) |
| Listing draft | Rent approved | In review |
| In review | Copy sent to Compliance Agent and approver | Listing draft (blocked or edited), Marketing (approved and posted) |
| Marketing | At least one channel post is live | Repricing, Application pending, Off market |
| Repricing | Weekly review proposes a change | Marketing (new version live or change rejected) |
| Application pending | Screener has an application in progress | Marketing (application withdrawn or denied), Leased |
| Leased | Lease signed | Closed after take-down confirmed |
| Off market | Owner pulls the unit | Pre-marketing or Closed |

**Lead states:** New, Engaged, Showing booked, Showed, No-show, Applied, Handed off, Closed (no reply, not interested, unit leased), Escalated, Opted out. Opted out is terminal for messaging on that channel.

**Escalation triggers.** There is no staff queue, so escalations go to the approver (the owner, or their PM) as a short summary with suggested next steps, by SMS and email. The agent stops, sends the standard acknowledgement ("Thanks, I've passed this to the owner, who will reply by \[time\]"), and keeps the conversation paused until the approver replies or hands it back. Legal and fair housing cases also go to the Compliance Agent, which gives the owner guidance.

| Trigger | Routed to | Why |
| --- | --- | --- |
| Request for a reasonable accommodation or modification, including assistance animals, in any wording | Approver and Compliance Agent | Must never be refused or answered automatically |
| Question about whether a person or group can live there (children, age, religion, origin, disability, vouchers, immigration status) | Approver | The agent restates the published criteria only; anything beyond that is the owner's to answer, with Compliance guidance |
| Complaint of discrimination or unfair treatment | Compliance Agent, then approver | Legal escalation, per platform design |
| Negotiation of rent, deposit, fees or move-in date outside the approved terms | Approver | Rent and concessions are never automatic |
| Threats, harassment, or a safety concern at a showing | Approver at once; the prospect is told to call 911 if in danger | Safety; there is no on-call rota |
| Asks for a person, or is frustrated after two turns | Approver | Prospects can always reach a person |
| Current tenant of the unit objects to showings or entry | Tenant Concierge and approver | Entry rules and the tenant relationship |
| Model confidence low or a fact is missing from the fact sheet | Approver, as a one-line question | The agent says it will check and never guesses; the answer is added to the fact sheet or FAQ |
| Possible fraud (rental scam reports, payment requested off-platform) | Approver | Scam listings copy real ones |

Each escalation has a response window the owner sets (assumed same day), and the prospect is told when to expect a reply. If the window passes, the agent reminds the approver once, then tells the prospect honestly that the owner has not replied yet. A self-managing owner can name a backup contact for when they are away.

## Integrations

Every outside system sits behind an adapter with a fixed interface, and only the platform services are required. A self-managing owner can start with nothing but a phone, an email address and the free listing sites; everything else is optional and added per owner.

| Adapter interface | Methods | Candidate providers | Required? |
| --- | --- | --- | --- |
| Platform services | approval\_queue (owner one-tap approvals), audit\_log, compliance\_review, rules\_table, event\_bus | Built in the Foundation phase | Yes |
| Shared messaging layer | receive, send, thread\_history, identity tag | Shared with the Tenant Concierge and Applicant Screener (SMS, email, web chat). This agent adds listing-site lead feeds and a website form | Yes |
| Listing channels | post\_listing, update\_listing, remove\_listing, get\_status, get\_leads | Zillow Rental Manager (also feeds Trulia and HotPads), Apartments.com network, a simple listing page the platform hosts per unit; Craigslist and Facebook Marketplace by owner copy-paste packet | Yes, at least one |
| Calls | call\_webhook, transcript, missed\_call\_text | A tracked number per listing that forwards to the owner and texts back missed calls | Optional |
| Calendar | free\_busy, create\_event, update\_event, cancel\_event | Google Calendar, Microsoft 365; or weekly showing windows set in the platform | Optional |
| Rent comparables | get\_comps(unit, radius, beds), get\_market\_trend | Rentometer, HelloData or similar; or comps the owner enters | Optional |
| PMS | get\_unit\_facts, get\_upcoming\_vacancies, get\_photos, publish\_listing\_feed, get\_application\_events, write\_lead\_activity | Lightweight landlord tools (TurboTenant, Avail, RentRedi) or PM-company systems (AppFolio, Buildium, Rent Manager) | Optional; no-PMS mode is the default |
| Self-guided tours | verify\_id, issue\_code, revoke\_code, tour\_events | Rently, or a smart lock with time-boxed codes | Optional, later |
| Paid ads | create\_campaign\_draft, get\_performance | Meta (housing special ad category), Google Ads (housing policy) | Optional, later |

**Location plug-in points** (all read from the Compliance Agent's rules table for the unit's address, none hard-coded): protected classes, source-of-income protection, application fee caps, required listing disclosures (for example fee disclosure or a fair housing notice), AI disclosure rules, rent control or registration notes, quiet hours for texts.

**No-PMS mode:** the platform holds unit facts, photos, the vacancy, the approved rent and the application link (hosted by the Applicant Screener). **With a PMS:** the adapter reads unit facts and application events from it, and pushes the listing feed if the PMS syndicates. The agent's workflows are the same in both modes.

## Prompts and tools

The model runs in three roles, each with its own system prompt and a narrow tool set. No role can publish, change a rent or send outside the guard; those are code paths the tools call after checks.

**Role 1: Lead conversation.** System prompt outline:

1. Identity: "You are the leasing assistant for \[owner name or PM company\], an AI. Say you are AI if asked, and disclose up front where the rules table requires it."
2. Sources: answer only from the unit fact sheet, the published screening criteria (quote, do not paraphrase), the approved FAQ and tool results. If the answer is not there, say you will check and call escalate.
3. Same for everyone: give every prospect the same facts, criteria and offers. Never ask about or comment on who will live there, their family, age, origin, religion, disability, income source or language. Never steer toward or away from a unit or area.
4. Never negotiate rent, deposit or fees, promise approval, or describe the neighborhood's people, schools or safety. Point to public sources for schools and transit if asked.
5. Accommodation requests in any wording go to escalate, with the standard acknowledgement.
6. Tone: friendly, short, plain; reply in the prospect's language when the platform supports it.

**Role 2: Listing composer.** Writes copy from a structured unit fact sheet only, in the approved structure (headline, summary, features, terms, criteria link, equal housing statement). It describes the property and amenities, never the ideal tenant. Output is structured JSON with each claim linked to the fact it came from, so the guard can check it.

**Role 3: Rent reasoning writer.** Given the comps snapshot and the band code computed, writes a short explanation for the approver. It cannot change the numbers.

**Tools available to the model**

| Tool | Role | What it does | Guardrail in code |
| --- | --- | --- | --- |
| get\_unit\_facts(unit\_id) | 1, 2 | Returns the approved fact sheet | Read only |
| get\_screening\_criteria(property\_id) | 1, 2 | Returns the current criteria text and version | Read only, verbatim |
| search\_available\_units(beds, max\_rent, move\_in) | 1 | Matching available units | Same ranking rule for every caller; no location-by-demographic filters |
| get\_showing\_slots(unit\_id, from, to) | 1 | Open slots | Read only |
| book\_showing / reschedule\_showing / cancel\_showing | 1 | Changes a showing | Checks slot, lead consent and quiet hours |
| send\_application\_link(lead\_id, unit\_id) | 1 | Sends the PMS application link with criteria and fee disclosure | Fee amount from the rules table |
| send\_message(lead\_id, text) | 1 | Queues a reply | Every message passes the guard first; blocked messages never go |
| escalate(lead\_id, reason\_code, summary) | 1 | Hands the lead to the approver (owner or PM) | Always available, never blocked |
| submit\_listing\_draft(vacancy\_id, draft) | 2 | Stores a draft version | Starts compliance review; cannot publish |
| submit\_rent\_explanation(rec\_id, text) | 3 | Attaches reasoning | Cannot change numbers |

Prompt and template changes are versioned, reviewed by a person, and tested against a fixed set of test conversations (including fair housing test cases) before release. The version used is logged with every model call.

## Human approval points

These match the platform approval matrix, with one approver per property: the owner if they self-manage, or their PM company if they use one. The orchestration layer enforces the gates, so a wrong prompt cannot skip one. Approvals arrive as one-tap SMS or email with a preview link: approve, edit then approve, or reject with a reason. Owners turn over few units, so the agent bundles a vacancy's rent and copy into as few asks as the order of gates allows.

| Decision | Approver | At launch | Can it become automatic later? |
| --- | --- | --- | --- |
| Rent, deposit, concessions, specials | Owner (a PM may approve within limits the owner sets) | Approver decides | Never |
| New or changed listing copy and photos | Owner or PM, after Compliance review | Approver decides | Template copy that passes review, after a clean track record across the platform (assumed 50 listings with no edits) |
| Paid ad campaign, budget and targeting | Owner or PM, after Compliance review | Approver decides | Never |
| Accommodation requests, discrimination complaints | Owner or PM, with Compliance guidance | Approver handles | Never |
| Answers outside the fact sheet, FAQ or criteria | Owner or PM | Approver answers | Yes: the answer is added to the fact sheet or FAQ |
| New fact sheet entry or FAQ answer | Owner or PM | Approver confirms | Never (it is a source of truth) |
| Lead replies from approved sources, showing bookings, reminders, follow-ups | None | Automatic | Already is |
| Taking down a listing when leased | None | Automatic | Already is |

Every approval records who approved, what they changed, and the version they saw. The Compliance review is bound to the exact content, so any edit after a pass, including the approver's, triggers a fresh review before publishing. Reviews return pass, fixed, blocked or needs-human. Edits are fed back to improve templates.

## Fair housing compliance controls

Fair housing is enforced in four layers, so no single failure lets a discriminatory ad or reply out. This is a design, not legal advice; the platform's counsel reviews the phrase lists, templates and default criteria for each state before they are offered to owners.

1. **Inputs.** The agent never receives protected-class data. Lead records have no such fields, and the model is told not to ask. Listing copy is built from a unit fact sheet, not from notes or past ads.
2. **Generation.** Prompts require describing the property, not the person. Approved templates and an approved phrase list cover most copy and replies.
3. **Guard before send.** Code checks every outbound message and listing for: blocked phrases (for example "perfect for young professionals", "no kids", "Christian household", "must speak English", "no Section 8" where source of income is protected, "adults only" outside a qualifying senior community), claims not backed by a unit fact, missing required disclosures, and steering language about neighborhoods or schools. Listings and ads also go to the Compliance Agent's review. A blocked message is never sent; it is revised once, then escalated.
4. **Consistency audit.** Every prospect gets the same response target, facts, criteria, showing options and follow-up cadence. Each week the Compliance Agent samples conversations and compares response times, showing offers and follow-ups across leads, and flags any unexplained difference to the owner and the platform's compliance reviewer. Code, not the model, decides cadence and which units to offer.

Other rules that apply here:

- Equal housing opportunity statement and logo on every listing and the website.
- Accessibility features are listed as unit facts ("step-free entry", "elevator") and never framed as who the unit suits.
- Assistance animals are not pets: the agent never quotes pet rules or fees in reply to an assistance animal question; it escalates.
- Prospects can always ask for a person and can opt out of messages on any channel.
- Outbound texts need prior consent (TCPA) and respect quiet hours.

## Error handling

The rule: when in doubt, do not send and do not publish; hand to a person and tell the prospect when they will hear back. Every failure is logged with the input, the step and the retry count.

| Failure | Detection | Response |
| --- | --- | --- |
| Model call fails or times out | API error, over 30 seconds | Retry twice with backoff; then send the approved holding template ("Thanks, we'll reply shortly") and queue for a person |
| Model output fails the guard | Guard result blocked | Regenerate once with the reason; if blocked again, escalate. Never send a blocked message |
| Model states a fact not in the fact sheet | Claim check against the fact sheet | Strip and regenerate; repeated cases flag the prompt version for review |
| Channel post fails or is rejected | Adapter error or channel status | Retry with backoff for up to 24 hours; tell the approver the channel's reason (often a photo or field rule) |
| Listing drifts (live rent or copy differs from approved version) | Daily reconciliation | Re-push the approved version; alert if it fails twice |
| Listing still live after lease signed | Close-out confirmation per channel | Retry take-down; tell the approver after 4 hours, with a direct link to remove it by hand |
| Double-booked showing | Calendar conflict on book | Booking is a transaction on the calendar; offer the next slot |
| Host misses a showing | No attendance mark, or prospect reports it | Apologize from a template, tell the approver, offer priority rebooking |
| Duplicate lead from several channels | Dedupe on phone and email | Merge into one lead and one conversation |
| PMS sync fails | Adapter health check | Pause new listings and rent changes; keep replying from the last good fact sheet if under 24 hours old, else escalate questions about terms |
| Unit facts missing or conflicting | Required-field check | Block the listing draft and ask the approver for the missing facts |
| Scam copy of our listing found | Prospect report or monitoring | Tell the approver and the prospect, with the channel's scam report link |
| Prospect sends sensitive data (SSN, bank details) by text | Pattern match on inbound | Do not echo it; redact in logs; point to the secure application |

If the Compliance review service is down, it fails closed: listings and ads wait rather than publish unchecked, and the local guard keeps lead replies to approved templates. A kill switch per property and per channel pauses all outbound messages and posts at once; leads then get an auto-acknowledgement and go to the approver.

## Metrics

The headline metric is days on market at the approved rent; the rest explain it or guard against harm. Targets are starting assumptions to tune after the first 60 days of live use.

**Platform target: 95% handled.** A request is handled when it closes with no landlord action. The target is over 70% at launch and 95% about 6 months later. Legal and accommodation questions, and decisions about rent or tenancy, stay human and count within the 5%. For this agent a request is one prospect inquiry or one vacancy task, such as a listing, a repricing or a take-down.

Most leasing volume is prospect messages, which the agent handles alone, so the overall rate is reachable. These gates and gaps decide whether it gets to 95%:

| Gate or gap | Why it needs the landlord | How it shrinks |
| --- | --- | --- |
| Listing copy approval | Required at launch for every listing | Template copy that passes Compliance review auto-publishes after a clean track record. This is the main lever for vacancy tasks |
| Questions the fact sheet cannot answer | The agent never guesses | Each answer joins the fact sheet or FAQ, so repeat questions close automatically. This is the main lever for prospect messages |
| Copy-paste posting on sites without an API | The owner must post it | Use only channels with an API or feed by default; copy-paste is opt-in |
| Agent-led showings | The owner or PM must attend | Self-guided tours remove the landlord from the showing |
| Rent, concessions, negotiation requests | Pricing decision, human by design | Stays human, about one decision per vacancy, within the 5% |
| Accommodation, discrimination, safety | Legal or safety, human by design | Stays human, within the 5% |

| Metric | Definition | Starting target |
| --- | --- | --- |
| Days on market | Available date to signed lease, per unit | Shorter than the owner's last turnover and the local median from comps |
| Vacancy loss | Rent lost while vacant, per unit | Report only; track against baseline |
| First response time | Lead created to first reply, median and 95th percentile | Median under 2 minutes, 95th under 5, at all hours |
| Lead to showing rate | Leads that book a showing | Report only for the first 60 days |
| Showing attendance | Attended over booked | Over 70% |
| Showing to application rate | Attended showings that lead to an application | Report only for the first 60 days |
| Escalation rate | Conversations handed to a person | Under 30% at launch, 5% by month 6, and every one answered inside the response window |
| Approval edit rate | Listings or rent proposals that approvers change | Falling over time; the trigger for loosening a gate |
| Guard block rate | Outbound drafts blocked by the guard | Low and falling; any block on a sent message is a severity 1 incident |
| Consistency spread | Difference in response time, showing offers and follow-ups across leads in the weekly sample | No unexplained difference |
| Listing accuracy | Channel posts that match the approved version | 100% after daily reconciliation |
| Prospect satisfaction | One-question survey after showing | Report only |

Each owner (and their PM, if any) gets a short weekly summary per vacant unit: leads, showings, applications, days on market and any suggested change, with one-tap approval. The platform team watches guard blocks, escalation response times and consistency results across all owners.

## Open questions

- [ ] Which listing channels to support first? Zillow Rental Manager plus a platform-hosted listing page is assumed; others by copy-paste packet.
- [ ] Should self-guided tours be in the first release? Many self-managing owners cannot attend every showing.
- [ ] How far ahead should marketing start (assumed 30 days before available), and may occupied units be shown?
- [ ] Which rent comparables source to license, or owner-entered comps only at first?
- [ ] Will paid ads be offered at all to 1 to 10 unit owners, given the small budgets?
- [ ] Default owner response window for escalations (assumed same day) and whether a backup contact is required.
- [ ] Lead retention period for prospects who never apply (assumed 24 months).
