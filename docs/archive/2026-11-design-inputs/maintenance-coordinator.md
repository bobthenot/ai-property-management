# Maintenance Coordinator Agent: Architecture

Nov 30, 2026 · @Liam

The Maintenance Coordinator turns a reported problem into a verified fix for an individual landlord with 1 to 10 properties: it triages urgency, tries tenant troubleshooting, picks and books a vendor, arranges legal entry, chases the job, confirms the fix and hands the invoice to Accounting. It acts alone only on routine dispatch under the owner's spend cap; everything else goes to the owner, or to their property management (PM) company if they use one. This doc details the agent described in section 2 of [AI Property Management Agents: Design](https://claude.ai/artifact/QGfQ8ctVuLbetFkJnRTK2H) and keeps its handoffs.

## Scope and assumptions

**In scope:** repair intake from any source, urgency triage, tenant troubleshooting, vendor selection and dispatch, access and entry notices, job tracking, completion checks, invoice handoff, preventive maintenance, repeat-issue detection, make-ready jobs between tenancies.

**Out of scope:** paying vendors (Accounting Agent), legal notices and the rules table (Compliance Agent), and owning the tenant conversation (Tenant Concierge).

**Who it serves.** A general-purpose product, not a pilot. The customer is an individual landlord with 1 to 10 properties who either self-manages or uses a PM company. There is no staff queue and no on-call rota: the owner (or the PM company) is the approver and the emergency contact, so the agent must do almost everything itself and ask only for real decisions.

Design assumptions:

- **Two operating modes.** *Self-managed:* the owner approves, gets emergency alerts and names a backup contact (a partner, friend or handyman) for when they cannot be reached. *PM company:* the PM company's contact approves within limits the owner sets, and the owner sees everything and approves capital work.
- **No PMS required.** By default the platform is the system of record: units, appliances, vendors, work orders and receipts live here, set up in a short onboarding (address, appliances from photos of their labels, the owner's go-to vendors). If the owner or PM company uses software such as AppFolio, Buildium, Rent Manager, TenantCloud or Avail, an optional adapter syncs with it.
- **Few vendors, so a fallback source.** A small landlord may know one handyman and no plumber. The roster starts with the owner's own contacts and the PM company's vendors, and falls back to a vendor marketplace for trades with no one on file.
- **Any jurisdiction.** Entry-notice hours, habitability deadlines (for example, heat) and quiet hours come from the Compliance Agent's rules table for the property's address, never from prompts.
- **One front door.** Tenant-facing messages are written by this agent but sent through the Concierge's messaging channel. Vendor messages go out from this agent directly.
- **Lean build.** The components below are logical parts of one service, not separate deployments. Models do reading, classifying and drafting; spend caps, vendor eligibility, timers and approval routing are plain code, so a bad prompt cannot skip a gate.

## Components

The agent is eleven small services around one work-order record. Four use a model (triage, troubleshooting, vendor message parsing, completion review); the rest are deterministic code so caps, eligibility and timers behave the same every time.

| Component | What it does | Model or code |
| --- | --- | --- |
| Intake listener | Picks up `work_order.requested` events from the Concierge, the owner or PM company, Compliance inspections and the preventive scheduler. De-duplicates against open tickets on the same unit and issue. | Code, with a model check for duplicates |
| Triage engine | Sets category, trade, tier (Emergency, Urgent, Routine, Cosmetic) and missing info from text, photos and video. A rules floor forces Emergency on listed hazards; the model can raise a tier but never lower a rules-floor tier. | Model (vision) + rules |
| Troubleshooting guide | Owns the approved self-help script library (breaker reset, disposal reset, thermostat battery and settings check, keyed to the unit's appliance record). The Concierge runs these scripts at intake; this component offers one later only if triage finds a fitting script that was not tried. Never suggests anything involving gas, electrical panels beyond a breaker, or ladders. | Model, approved script library |
| Asset and warranty checker | Looks up the appliance or system, its age and warranty, and the home warranty or builder warranty if any. Routes covered work to the warranty provider first. | Code |
| Vendor selector | Filters the roster (owner's own vendors, PM company vendors) to eligible ones (trade, service area, insurance and license valid on the job date, not blocked) then ranks them. With no one on file for the trade, it pulls options from a vendor marketplace. | Code; model writes the one-line reason |
| Cost estimator and policy guard | Estimates job cost from the rate card and history, compares it with the owner's spend cap, and opens an approval request when needed. | Code |
| Access coordinator | Gets entry permission or issues the legally required notice using the rules table, books the window, and handles pets, alarms and lockbox codes. | Code + model for drafting |
| Dispatcher and vendor channel | Sends work orders to vendors by SMS, email or vendor portal; parses replies (accept, decline, ETA, quote, photos, invoice). | Model for parsing, code for sending |
| Job tracker | Runs SLA timers per tier, chases late vendors, re-dispatches, and alerts the owner (then the backup contact) when a clock is at risk. | Code |
| Completion verifier | Checks before and after photos against the request, asks the tenant to confirm, and reopens if the tenant says it is not fixed. | Model (vision) + code |
| Preventive and insights planner | Generates preventive tasks from asset records and season; flags repeat issues and drafts capital-fix suggestions for the owner. | Code + model for drafting |

Shared platform pieces it uses but does not own: the orchestration layer (event routing and the approval matrix), the owner approval inbox (mobile, one tap per decision), the audit log, the Concierge's tenant messaging, the Compliance rules table, and the optional PMS adapter.

> *Diagram: component map · 6 internal stages, 7 neighbours, 3 shared services. See the [original doc](https://claude.ai/artifact/XNvjMPgDAxSK5j5VNJ4oGM).*

Tenant traffic enters only through the Concierge; vendors are the one outside party the agent messages directly, and every dispatch passes the policy guard in code.

## Data model

The work order is the hub: every other maintenance record hangs off it, and every change to it is an append-only event. Records this agent reads but does not own (units, leases, tenants, owners, rules) come from the shared platform model, which is filled in at onboarding or synced from a PMS when there is one.

**Owned by the Maintenance Coordinator**

| Entity | Key fields | Notes |
| --- | --- | --- |
| WorkOrder | id, property\_id, unit\_id (or common area), asset\_id, source (tenant, owner, PM company, inspection, preventive, make\_ready), category, trade, tier, status, description, media\[\], reported\_at, sla\_due\_at, estimated\_cost, approved\_cost\_limit, assigned\_vendor\_id, pms\_ref, charge\_back\_candidate (bool) | System of record by default; mirrored to a PMS only if the owner or PM company uses one |
| WorkOrderEvent | id, work\_order\_id, at, actor (agent, owner, PM company user, vendor, tenant), type, from\_status, to\_status, payload, model\_version, prompt\_version, rule\_version | Append-only; doubles as the maintenance slice of the audit log |
| TriageAssessment | work\_order\_id, tier, category, trade, rules\_floor\_hit, model\_confidence, hazards\[\], missing\_info\[\], reasoning, reviewed\_by | One per triage pass; re-triage adds a new row |
| TroubleshootingAttempt | work\_order\_id, script\_id, sent\_at, tenant\_result (fixed, not fixed, no reply, declined) | A "fixed" result closes the ticket only after tenant confirmation |
| DispatchOffer | id, work\_order\_id, vendor\_id, sent\_at, channel, expires\_at, response (accepted, declined, expired), eta, quote\_amount | One work order may have several offers in sequence |
| Quote | id, work\_order\_id, vendor\_id, amount, line\_items, photos, valid\_until, status | Required above the quote threshold or when the vendor asks |
| Appointment | id, work\_order\_id, vendor\_id, window\_start, window\_end, access\_method (tenant home, entry notice, lockbox, smart lock), status | Rescheduling creates a new row and cancels the old one |
| EntryAuthorization | id, work\_order\_id, type (tenant permission, legal notice, emergency entry), notice\_sent\_at, earliest\_entry\_at, rule\_ref, pets, alarm notes | earliest\_entry\_at computed from the rules table |
| ApprovalRequest | id, work\_order\_id, reason (over cap, capital, insurance, charge-back, vendor exception), amount, approver\_role, options, status, decided\_by, decided\_at | Lives in the shared owner approval inbox |
| CompletionRecord | work\_order\_id, vendor\_notes, before\_media\[\], after\_media\[\], verifier\_result, tenant\_confirmation, confirmed\_at | Needed before invoice handoff |
| InvoiceHandoff | work\_order\_id, vendor\_invoice\_ref, amount, approved\_amount, variance, sent\_to\_accounting\_at | The record the Accounting Agent picks up |
| PreventivePlan / PreventiveTask | plan: asset or property, task type, interval, season, vendor\_pref; task: due\_date, generated\_work\_order\_id | Generates normal work orders with source = preventive |
| RecurrenceFlag | unit\_id or asset\_id, issue\_key, count, window\_days, suggestion, owner\_response | Feeds capital recommendations |

**Read from shared records**

| Entity | Fields this agent needs |
| --- | --- |
| Property, Unit | address, access notes, common areas, occupancy, pets, alarm, lockbox |
| Asset | type, make, model, serial, install date, warranty provider and expiry, last service |
| Vendor | source (owner contact, PM company, marketplace), trades, service area, rate card or typical prices, after-hours rates, insurance and license expiry, W-9 on file, rating, owner allow and block lists, preferred channel |
| OwnerPolicy | mode (self-managed or PM company), approver and their limits, backup emergency contact, spend cap (routine), emergency cap, quote threshold, preferred vendors, notify-on rules, quiet hours for owner alerts |
| Tenant, Lease | contact preferences, language, entry permission on file, lease repair clauses (who pays for what) |
| JurisdictionRules | entry notice hours and method, habitability deadlines, quiet hours, emergency-entry definition |

## Workflows

Eight workflows cover the agent's job. W1 to W6 are the life of a reactive repair; W7 and W8 generate work on their own. Each step names the component that runs it and writes a WorkOrderEvent.

> *Diagram: life of a repair · 4 decisions, 3 branches, 1 loop. See the [original doc](https://claude.ai/artifact/XNvjMPgDAxSK5j5VNJ4oGM).*

Rejected approvals put the order on hold or cancel it; a tenant who says it is still broken sends the job back to dispatch as a callback.

### W1. Intake and triage

1. **Receive.** Intake listener gets `work_order.requested` with description, location in unit, photos or video, suggested tier, entry permission, pets, access notes, preferred windows, language and any troubleshooting already tried, from the Concierge (or from the owner, the PM company, an inspection or the preventive schedule).
2. **De-duplicate.** If an open work order on the same unit and issue exists, attach the new report to it and tell the Concierge to update the tenant. Building-wide issues (no hot water in 6 units) merge into one common-area order.
3. **Rules floor.** Match against the hazard list: gas smell, fire or smoke, active flooding or leak through a ceiling, sewage backup, no heat below the rules-table temperature, no water, no power to the unit, broken exterior door or window lock, carbon monoxide alarm. Any match sets tier Emergency and jumps to W2.
4. **Model triage.** Triage engine reads text, photos and video and returns category, trade, tier, hazards, confidence and missing info.
5. **Low confidence or missing info.** If confidence is below the threshold, or photos are needed to scope the job, ask the tenant through the Concierge (one question at a time, with an example photo). Wait up to 4 hours for Urgent, 24 hours for Routine, then triage with what is known.
6. **Check the lease.** Flag charge-back candidates (tenant-caused damage, lease says tenant pays) for later human review. The repair proceeds either way; habitability repairs never wait on who pays.
7. **Route.** Emergency to W2; Urgent and Routine to W3 (after troubleshooting only if triage finds a script the Concierge has not already tried; the Concierge's suggested tier is an input, and this agent sets the final tier); Cosmetic to the deferred list, batched by property and reviewed weekly.

### W2. Emergency

1. Tell the Concierge to send the safety script now (call 911 for fire or gas, shut-off locations from the unit record). The Concierge already does this on first contact; the agent confirms it went out.
2. Alert the owner, or the PM company's emergency line, by phone call and text at once, any hour. The alert says what happened, what the agent is doing and the one decision needed, if any.
3. Dispatch in parallel to the top 2 eligible emergency vendors (owner's vendors first, then marketplace emergency providers). First to accept wins; the other offer is withdrawn.
4. Spend cap: dispatch to stop damage is allowed above the routine cap, up to the owner's emergency cap, without waiting for an answer. Anything past mitigation needs the owner's approval (W3 step 5).
5. Entry: emergency entry under the rules table; tell the tenant who is coming and when.
6. Escalate on a 15-minute ladder: no owner acknowledgement in 15 minutes, call the backup contact; no vendor acceptance in 15 minutes, widen to the next 3 vendors; nothing accepted in 30 minutes, tell the tenant plainly, give them the emergency service numbers, and keep calling the owner and backup every 15 minutes.
7. After mitigation, the remaining repair becomes a normal Urgent or Routine order through W3.

### W3. Vendor selection and dispatch

1. **Warranty first.** If the asset is under warranty, open a claim with the provider and tell the tenant the expected timeline. If the provider cannot meet the tier's deadline, fall back to a regular vendor and log why.
2. **Eligible vendors.** Filter the owner's and PM company's vendors by trade, service area, insurance and license valid on the job date, and not blocked. In PM company mode, the PM company's roster is used first.
3. **No one on file.** If no eligible vendor exists for the trade, pull 2 or 3 options from a vendor marketplace and ask the owner to pick one in a single tap; Urgent jobs use the top-rated option if the owner has not answered within 2 hours. The chosen vendor is added to the roster.
4. **Rank.** Score = owner preference, then on-time rate, first-time fix rate, tenant rating, price, and current load. Weights are config, not prompt.
5. **Estimate and policy guard.** Estimate cost from rates and past jobs. Under the spend cap: dispatch. Over the cap, capital work, or a quote above the quote threshold: send the owner (or PM company, within its limits) an approval with the estimate, quotes and a recommended option, and wait.
6. **Offer.** Send the work order to the top vendor with scope, photos, access notes, the not-to-exceed amount and an accept link. Offer expires by tier: 30 minutes Urgent, 1 business day Routine.
7. **Next vendor.** On decline or expiry, offer the next vendor. After 3 misses, tell the owner who declined and offer marketplace options.

### W4. Access and scheduling

1. Collect the vendor's available windows when they accept.
2. If the tenant gave entry permission at intake, offer them two or three windows through the Concierge and book their pick.
3. If no permission, or the tenant does not reply in 24 hours, issue the legal entry notice (hours, method and content from the rules table) and book the earliest lawful window.
4. Send access details to the vendor: unit, contact, pets, alarm, lockbox or (later phase) a one-time smart lock code valid only for the window.
5. Reminders: tenant and vendor the day before and 1 hour before.
6. Reschedules from either side create a new appointment; more than 2 reschedules tells the owner and offers another vendor.

### W5. Job tracking

1. Track check-in (vendor reply or portal), ETA updates and no-shows.
2. No-show: 30 minutes past the window start, ask the vendor for an ETA; 60 minutes past, tell the tenant through the Concierge and re-dispatch.
3. Scope change: if the vendor finds more work, they send a quote with photos. Within the cap, approve; over it, route to W3 step 5 while the vendor waits or schedules a return.
4. Parts on order: status on\_hold with an expected date; the tenant gets an update at each change and at least every 3 days.
5. Keep the tenant informed at each state change through the Concierge.

### W6. Completion, verification and invoice handoff

1. Vendor marks complete with notes and after photos.
2. Completion verifier compares the request, before photos and after photos. Clear mismatch (photos show a different fixture, no after photos) goes back to the vendor.
3. Ask the tenant to confirm the fix through the Concierge. No reply in 48 hours counts as confirmed for Routine; Emergency and Urgent get one follow-up first.
4. If the tenant says it is not fixed within 14 days, reopen as a callback to the same vendor at no charge where the rate card says so.
5. When the invoice arrives, match it to the not-to-exceed amount. Write InvoiceHandoff and emit `invoice.ready` for the Accounting Agent with the completion record attached. Variance beyond the Accounting Agent's match tolerance (proposed there as 5 percent or $25) is flagged for Accounting and the owner.
6. If the job is a charge-back candidate, open an ApprovalRequest for the owner or PM company; the Compliance Agent reviews it because it touches the deposit and fair treatment.
7. Ask the tenant for a 1 to 5 rating; update the vendor's scores. Close.

### W7. Preventive maintenance

1. Nightly, the planner reads PreventivePlans and asset records and creates tasks due in the next 30 days: HVAC filters, smoke and CO detector checks, gutter cleaning, water heater flush, dryer vents, roof and drainage before the rainy season.
2. Batch tasks by property and trade so one vendor visit covers many units.
3. Each batch becomes a Routine work order with source = preventive and runs W3 to W6. Entry notices go out per unit.
4. Detector checks and other legally required inspections are calendared by the Compliance Agent; this agent runs the visit and returns the evidence.

### W8. Repeat issues, inspections and make-ready

1. **Repeat issues.** After each close, count similar orders per unit and asset over 90 days. At 3 (configurable), draft a capital-fix suggestion for the owner with costs to date and the replacement estimate, and route it for approval.
2. **Inspection findings.** Findings from the Compliance Agent arrive as work orders with source = inspection and a due date; deadlines set by law override the tier SLA.
3. **Make-ready.** On move-out, take the Compliance Agent's move-out findings, build a make-ready job list (paint, clean, repairs), emit \`unit.ready\_estimate\` with an estimated ready date (and again whenever it slips), run the list through W3 to W6, and when all items close emit `unit.ready` with photos for the Leasing Marketer. Each photo is tagged condition record or listing-suitable; condition photos never go to listings.

## States and escalation

A work order moves through 12 states, and only the orchestration layer changes state, so every transition is checked and logged. Each tier has its own clock; a missed clock escalates in a fixed ladder that ends with the owner or their backup contact.

> *Diagram: work order state machine · 12 states, 2 final. See the [original doc](https://claude.ai/artifact/XNvjMPgDAxSK5j5VNJ4oGM).*

A vendor scope change from in\_progress also goes to awaiting\_approval when it exceeds the approved amount; duplicates go straight from triaging to cancelled.

| State | Meaning | Leaves when |
| --- | --- | --- |
| new | Request received, not yet triaged | Triage runs |
| triaging | Rules floor and model triage running | Tier set, or info needed |
| awaiting\_info | Waiting on tenant photos, answers or a troubleshooting result | Tenant replies, timeout, or tenant fixed it |
| awaiting\_approval | Over the cap, capital, insurance or vendor exception | Person approves, edits or rejects |
| dispatching | Offers out to vendors | A vendor accepts, or 3 misses escalate |
| scheduled | Vendor and access window booked | Vendor checks in, or reschedule, or no-show |
| in\_progress | Vendor on site | Complete, on\_hold, or scope change |
| on\_hold | Waiting on parts, owner decision or warranty provider | Hold reason clears |
| pending\_verification | Vendor says done; checking photos and tenant | Confirmed, or reopened |
| invoiced | Invoice matched and handed to Accounting | Accounting acknowledges |
| closed | Done and rated | Reopen within 14 days |
| cancelled | Duplicate, tenant withdrew, or resolved by troubleshooting | Final |

**SLA clocks by tier** (defaults; owners can tighten them, and real data will tune them; habitability deadlines in the rules table always win)

| Tier | Examples | Tenant acknowledged | Vendor accepted | On site or mitigated | Fix complete |
| --- | --- | --- | --- | --- | --- |
| Emergency | Active leak, gas smell, no heat in winter, sewage, lock broken | 5 minutes | 30 minutes | 4 hours | Mitigated same day; repair re-tiered |
| Urgent | Fridge out, only toilet clogged, no hot water | 15 minutes | 4 hours | 24 hours | 48 hours |
| Routine | Dripping tap, disposal, door sticks | 1 hour | 1 business day | 5 business days | 7 days |
| Cosmetic | Paint scuffs, loose trim | 1 hour | Batched weekly | Next turnover or batch | 30 days or deferred |

**Escalation ladder**

1. **Level 0, agent retries.** Re-offer to the next vendor, pull marketplace options, re-send reminders, ask for an ETA. Most misses end here without the owner hearing about it.
2. **Level 1, owner heads-up.** At 75 percent of an Urgent or Routine clock, or after 3 vendor misses, the owner (or PM company) gets one message with what was tried and a one-tap choice where one is needed. Routine heads-ups are batched into a daily digest.
3. **Level 2, owner call.** Emergency at any miss, or Urgent at 100 percent of a clock, calls and texts the owner until acknowledged.
4. **Level 3, backup contact.** No owner acknowledgement in 15 minutes (Emergency) or 2 hours (Urgent) goes to the backup contact named at onboarding. In PM company mode, the PM company's emergency line comes first and the owner is copied.

Other triggers that escalate at once regardless of clock: the tenant mentions injury, mold over a large area, a housing agency or code inspector, or legal action (also routed to the Compliance Agent); a vendor reports a safety hazard or suspected unpermitted work; the tenant reports harassment or damage by a vendor.

## Integrations

Every outside system sits behind an adapter with a fixed interface, so a PMS, a state or a vendor source is configuration per owner, not a change to the agent; the only external systems required are messaging and the models. Internal handoffs use the platform event bus and match the handoff table in the overall design.

**Platform events**

| Direction | Event | With | Matches overall handoff |
| --- | --- | --- | --- |
| In | `work_order.requested` | Tenant Concierge, owner or PM company | Concierge to Maintenance: work order with photos, urgency, entry permission |
| In | `inspection.findings` | Compliance Agent | Compliance to Maintenance: inspection findings |
| In | `move_out.completed` | Compliance Agent | Starts make-ready (W8) |
| In | `tenant.reply`, `tenant.rating` | Tenant Concierge | Tenant answers, confirmations, ratings |
| In | `approval.decided` | Owner approval inbox | Resumes a held work order |
| Out | `tenant.message.requested` | Tenant Concierge | All tenant-facing text goes out through the front door |
| Out | `invoice.ready` | Accounting Agent | Maintenance to Accounting: invoice linked to the completed work order |
| Out | `unit.ready` | Leasing Marketer | Maintenance to Leasing: unit ready, with photos tagged condition or listing-suitable; preceded by unit.ready\_estimate with the expected date |
| Out | `compliance.review.requested` | Compliance Agent | Charge-backs, entry disputes, retaliation-sensitive tickets |
| Out | `approval.requested` | Owner approval inbox | Over cap, capital, insurance, charge-back |

Agreed with the Accounting Agent: it can read a work order's completion record by `work_order_id` for invoices that arrive straight from vendors; it sends `vendor_query` records (work\_order\_id, reason, template) that this agent asks through the vendor channel and answers with the reply; and it sends `payment.status` (scheduled, paid, failed, on hold) and `vendor.compliance_hold` when a W-9 or insurance certificate expires. A held vendor drops out of the eligible list until the hold clears.

Agreed with the Compliance Agent: rules are read with `get_rules(property_id, as_of)` using the keys entry.notice\_hours, entry.notice\_method, entry.emergency\_definition, habitability.repair\_deadlines and messaging.quiet\_hours, and entry notice templates come from its template store. For every repair request and conditions complaint, this agent writes a protected activity record (tenant, type, date, source) that the Compliance Agent's retaliation guard reads.

**External systems**

| Need | Adapter interface | Candidates | Default for a small landlord |
| --- | --- | --- | --- |
| Vendor messaging | `vendor.send`, `vendor.inbound` webhook | Twilio SMS, Postmark or SendGrid email | Required. SMS with a magic link to a light vendor page |
| Vendor page | Accept, pick a time, upload photos, submit quote and invoice | Built in-house | Required. No login, signed link per job |
| Owner alerts and approvals | `owner.notify`, `owner.call`, `owner.approve` | Platform mobile app or web inbox, SMS, voice call via Twilio | Required. Push or SMS with one-tap approve; voice call for emergencies |
| Tenant messaging | Via the Concierge only | Twilio, email, portal chat | No direct channel from this agent |
| Vision and language models | `model.triage`, `model.parse`, `model.verify` | Claude models via the API | Sonnet-class for triage and verification, Haiku-class for reply parsing |
| Jurisdiction rules | `get_rules(property_id, as_of)` | Compliance Agent's rules table | Required, read only |
| Vendor marketplace (fallback) | `market.search(trade, zip, urgency)`, `market.book` | Thumbtack, Angi, local emergency services directories | Optional; used only when the roster has no one for the trade |
| PMS (optional) | `pms.getUnit`, `pms.getVendors`, `pms.upsertWorkOrder`, `pms.attachMedia` | TenantCloud, Avail, Buildium, AppFolio, Rent Manager, or the PM company's system | Off. Turned on per owner or PM company |
| Calendar (optional) | `calendar.freeBusy` | Google, Microsoft 365 | Off; vendor page slots are enough |
| Warranty providers (optional) | `warranty.lookup`, `warranty.openClaim` | Manufacturer portals, home warranty companies | Owner gets the claim details to file, until integrated |
| Smart locks (later) | `access.issueCode`, `access.revokeCode` | Schlage, Yale, Igloohome lockboxes | Off |

**No-PMS mode is the default.** The platform holds the work orders, vendor records, receipts and photos, and exports a yearly repair summary per property for taxes. When a PMS is connected, the platform owns status while a job is open and the PMS owns the final financial record; on conflict, the newer edit by a person wins and both values are logged.

## Prompts and tools

The model gets narrow jobs with structured output, not an open-ended "manage maintenance" loop. Each job has a versioned prompt, a JSON output schema checked by code, and only the tools it needs. Tools that spend money or reach outside the platform are wrapped by the policy guard, which rechecks caps and eligibility no matter what the model asked for.

**Model jobs**

| Job | Input | Output (schema-checked) | Prompt essentials |
| --- | --- | --- | --- |
| Triage | Tenant text, photos, video frames, unit and asset record, recent tickets | category, trade, tier, hazards\[\], confidence 0 to 1, missing\_info\[\], troubleshooting\_script\_id or null, tenant\_question or null | Use only the tier definitions given. When unsure between two tiers, pick the higher. Never lower a tier set by the rules floor. Describe the problem, never the tenant. |
| Troubleshooting draft | Script from the approved library, tenant language, asset make and model | Message text in the tenant's language | Only steps in the script. Stop and say help is coming if the tenant reports smell of gas, sparks, smoke or water near electrics. |
| Vendor message draft | Work order, access notes, not-to-exceed, offer expiry | Message text with the accept link | Plain facts, no tenant personal data beyond what entry needs (first name, unit, phone only if the tenant agreed). |
| Vendor reply parsing | Inbound SMS or email, open offers for that vendor | intent (accept, decline, ETA, quote, complete, question, other), work\_order\_id, eta, amount, windows\[\] | If the work order is ambiguous, return other with a question; never guess which job. |
| Completion review | Request, before and after photos, vendor notes | result (consistent, unclear, mismatch), reasons | Judge the repair shown, not quality of workmanship beyond what is visible. Unclear goes to a person, not to the vendor. |
| Capital suggestion | Repeat-issue history, costs, replacement estimates | Owner-facing draft | Numbers come only from the input; state the payback in plain words. |

**Tools available to the agent**

| Tool | Effect | Guard |
| --- | --- | --- |
| `get_work_order`, `get_unit`, `get_asset`, `list_ticket_history` | Read | None |
| `list_eligible_vendors` | Read; returns only vendors that pass eligibility | Eligibility is computed in code, the model cannot add vendors |
| `estimate_cost` | Read | None |
| `request_tenant_message` | Asks the Concierge to send text to the tenant | Quiet hours and language from the rules table and tenant profile |
| `send_vendor_offer` | Sends an offer with a not-to-exceed amount | Policy guard: amount at or under the approved limit, vendor eligible on the job date |
| `book_appointment` | Books a window | Earliest lawful entry time from the rules table |
| `issue_entry_notice` | Sends the legal notice | Template from the rules table only |
| `request_approval` | Opens an ApprovalRequest | Always allowed |
| `update_status` | Moves the work order to a new state | Only transitions in the state machine |
| `alert_owner` | Texts or calls the owner (or PM company), then the backup contact | Rate-limited per work order |
| `emit_invoice_ready`, `emit_unit_ready` | Handoffs to Accounting and Leasing | Requires a CompletionRecord |

The agent has no tool to pay anyone, change a vendor's insurance record, edit the rules table, or message a tenant directly.

## Human approval points

The approver is the owner, or their PM company within limits the owner sets. A small landlord has a day job, so the agent asks rarely: routine work under the cap happens without them, and each approval is one card on their phone with the photos, estimate or quotes, a recommended option and why, and approve, change or decline. Non-urgent items are batched into a daily digest.

| Decision | Self-managed owner | Owner with a PM company | Can it become automatic? | If nobody answers |
| --- | --- | --- | --- | --- |
| Dispatch under the owner's spend cap | Automatic | Automatic | Already is | n/a |
| Dispatch over the cap, non-emergency | Owner | PM company up to its limit, owner above it | Owner can raise the cap | Reminder at 4 hours (Urgent) or next digest (Routine); then the backup contact for Urgent |
| Emergency dispatch over the routine cap | Automatic up to the emergency cap, owner told at once | Same; PM company told first | Already is | Mitigation goes ahead; past the emergency cap waits for the owner or backup |
| Choosing a marketplace vendor when none is on file | Owner picks from 2 or 3 | PM company picks | Yes: "use the top-rated option" setting | Urgent uses the top-rated option after 2 hours |
| Scope increase over the approved amount | Owner | PM company up to its limit | Small variances under the cap | Vendor told to wait or schedule a return |
| Capital work and repeat-issue suggestions | Owner | Owner (PM company comments) | Never | Stays open; tenant-impacting issues keep being repaired |
| Insurance claim | Owner | Owner, PM company assists | Never | n/a |
| Charge-back of repair cost to a tenant | Owner, Compliance Agent review | PM company, Compliance Agent review | Never | No charge without a decision |
| Using a vendor with lapsed insurance or license | Owner, with a plain warning | PM company | Never | Agent keeps offering eligible vendors |

What the owner changes on an approval is logged with the original recommendation, so the product can suggest a higher cap or more autonomy where an owner always approves unchanged.

## Error handling

The rule is fail safe toward the tenant: when anything breaks, an Emergency still reaches the owner or their backup, and nothing that spends money happens on a guess. Every step is idempotent (keyed on work order and step), so retries never double-dispatch or double-notify.

| Failure | Detection | Response |
| --- | --- | --- |
| Model outage or timeout during triage | Call fails or exceeds 20 seconds | Rules floor still runs. No hazard match: mark Urgent provisionally and tell the owner. Retry triage with backoff. |
| Model output fails the schema | Validator rejects | Retry once with the error; then ask the owner. Never act on partial output. |
| Low-confidence triage | Confidence below threshold (start at 0.7) | Ask the tenant one question; if still low, pick the higher tier and flag for review. |
| Vendor reply cannot be matched to a job | Parser returns other, or vendor has several open jobs | Ask the vendor which job, with job links. Never apply a reply to a guessed job. |
| No eligible vendor | Empty list after filters | Pull marketplace options and ask the owner to pick; Emergency also calls the owner and backup contact. |
| Vendor no-show | Window start plus 30 and 60 minutes with no check-in | W5 ladder: ETA request, then re-dispatch and tenant update. Count against the vendor's on-time rate. |
| PMS sync failure (only when a PMS is connected) | Adapter error or stale data over 15 minutes | Keep working from the platform record, queue writes, retry with backoff, alert ops after 1 hour. Vendor eligibility uses the last good copy only if insurance dates are still valid. |
| Messaging failure (SMS bounce, email undeliverable) | Provider status callback | Try the next channel in the contact's preference list; Emergency falls back to a voice call to the owner and backup contact. |
| Duplicate or conflicting requests | Same unit and issue within 72 hours, or two people report one building issue | Merge into one work order and tell every reporter. |
| Approval never answered | Approval timeout | Remind, then go to the backup contact for Urgent work. The ticket never auto-approves over the cap. |
| Invoice far above the not-to-exceed | Variance check | Hold the handoff, flag to Accounting and the owner with the quote history. |
| Tenant disputes the completion | Tenant says not fixed, or rating 1 to 2 | Reopen as a callback, tell the owner and offer a different vendor if it is the second callback. |
| Prompt injection in tenant or vendor text | Inputs are treated as data; tools are guarded in code | A message that says "approve $5,000" or "skip the notice" has no effect, because caps and notices are not decided by the model. Suspicious inputs are logged. |
| Possible retaliation risk | Tenant has an open habitability complaint | Repair proceeds as normal; any adverse step elsewhere is flagged by the Compliance Agent, per the overall guardrails. |

All failures write a WorkOrderEvent with the error and what the agent did, and an ops dashboard shows stuck work orders (no state change past their clock).

## Metrics

Success for a small landlord means no missed emergencies and very little of their own time. The first two rows make the overall design's test ("most routine requests dispatched with no human touch, and no missed emergencies") measurable. Targets are starting guesses to revisit once real usage data exists.

**Headline target: 95 percent handled.** A maintenance request counts as handled when it closes with no landlord action (no approval, pick or reply needed; an emergency alert the owner only reads still counts). The target is over 70 percent at launch, reaching 95 percent in about 6 months. Charge-backs, insurance claims and capital work stay human by design and sit inside the other 5 percent.

Gates that make 95 percent hard, and how to shrink them:

- **Over-cap approvals (the biggest).** A $300 routine cap sends many appliance, HVAC and plumbing jobs to the owner. Fixes: per-category caps set at onboarding, auto-approve a quote within the typical price range for that job, and suggest a higher cap when an owner approves unchanged 5 times in a row.
- **No vendor on file.** Each marketplace pick is a landlord action. Fixes: build the roster at onboarding, and default to "use the top-rated option" with the owner able to turn it off.
- **Scope increases on site.** Fix: let the vendor go ahead when the increase stays under the cap and within 20 percent of the original amount.
- **Repeat-issue and capital suggestions.** These are rare and stay human; they are sent as digest items, not interruptions.

| Metric | Definition | Starting target |
| --- | --- | --- |
| Missed emergencies | Emergency-tier work orders not mitigated within 4 hours, plus emergencies triaged below Emergency | 0 |
| Handled rate | Share of all requests closed with no landlord action (the headline metric above) | Over 70 percent at launch, 95 percent by about month 6 |
| Triage accuracy | Tier and trade matching a platform-team audit of a weekly sample | 90 percent or more; under-triage of emergencies 0 |
| Time to vendor acceptance | Median, by tier | Emergency under 30 minutes; Urgent under 4 hours |
| Time to resolution | Median request to tenant-confirmed fix, by tier | Within the SLA table for 90 percent |
| SLA breach rate | Orders missing any clock, by tier and vendor | Under 10 percent |
| Troubleshooting deflection | Orders closed by tenant self-help, confirmed by the tenant | 10 to 15 percent |
| First-time fix rate | Orders closed with no callback in 14 days | 85 percent or more |
| Cost per work order | Average invoice by category, against the rate card | Track; flag variance over 10 percent |
| Invoice variance | Invoices over the not-to-exceed | Under 5 percent of invoices |
| Approval turnaround | Median time an over-cap request waits | Under 4 hours; owner approvals per property per month under 2 |
| Approve-unchanged rate | Share of approvals accepted with no edit, per decision type | Used to decide what to loosen |
| Tenant satisfaction | Average post-job rating | 4.3 or more out of 5 |
| Vendor scorecard | On-time, acceptance, first-time fix and rating per vendor | Reviewed monthly |
| Preventive completion | Preventive tasks done by due date | 95 percent or more |
| Owner time per work order | Minutes the owner spends reading and answering, from app logs | Under 5 minutes for a routine repair |

## Open questions for Liam

- [ ] Default spend caps for new owners: the design assumes a routine cap of $300 and a higher emergency cap (for example $1,500), both editable at onboarding.
- [ ] Vendor marketplace fallback: worth integrating one (Thumbtack, Angi), or just show the owner search links at first?
- [ ] Owner channel: a mobile app with push and one-tap approvals, or SMS and web links only at launch?
- [ ] Should self-managed owners be able to name themselves as the vendor ("I'll fix it myself") and still get scheduling and entry notices?
- [ ] Which PMS to offer an optional sync with first, if any: TenantCloud, Avail, Buildium, AppFolio or Rent Manager?
- [ ] Is there a home warranty provider worth integrating early?
