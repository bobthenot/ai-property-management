# AI Property Management Agents: Design

Nov 30, 2026 · @Liam

## Overview

The platform runs as seven agents: a Tenant Concierge that is the single front door, and six specialists behind it. Each agent drafts and does routine work on its own, and a human approves anything that moves money above a limit, changes someone's housing, or carries legal risk.

**In scope:** tenant communication, maintenance, leasing marketing, applicant screening, finances (late-payment follow-up, vendor payments, budgeting, owner reports) and compliance. **Out of scope:** collecting rent itself. We assume an existing payment processor or property management system (PMS) does that, and the agents read its ledger.

Design principles:

- **One front door.** Tenants and applicants talk to one assistant. It routes work to specialists so nobody gets a different bot per topic.
- **Shared record, not chat memory.** Every agent reads and writes the same system of record (units, leases, tickets, ledger, audit log). Handoffs are records, not messages.
- **Draft by default, act within limits.** Agents act alone only inside written limits (dollar caps, approved templates, approved vendors). Outside them, they draft and queue for a person.
- **Same rules for everyone.** Decisions about who gets housing, and on what terms, use written criteria applied identically. The model never judges a person's character or background.
- **Everything logged.** Every message, decision and approval goes to an audit log with the inputs used. That log is your defense in a fair housing or deposit dispute.

## Agent lineup at a glance

Finance is split in two because chasing tenants is tenant-facing and legally sensitive, while paying vendors and reporting is back-office work with different tools.

| Agent | Covers | Talks to | Acts alone on | Needs a human for |
| --- | --- | --- | --- | --- |
| 1. Tenant Concierge | All tenant messages, notices, FAQs | Tenants (SMS, email, portal, voice) | Answers from lease and policy, routing, status updates | Anything legal, threats, disputes, policy exceptions |
| 2. Maintenance Coordinator | Requests, triage, vendor dispatch, follow-up | Tenants, vendors | Routine dispatch under the spend cap | Jobs over the cap, capital work, disputed charges |
| 3. Leasing Marketer | Listings, pricing suggestions, lead replies, showings | Prospects, listing sites | Replies and showing bookings from approved templates | Publishing new listing copy, rent changes, concessions |
| 4. Applicant Screener | Applications, documents, checks against written criteria | Applicants, screening bureau | Collecting documents, scoring against criteria | Every denial or conditional approval, every lease offer |
| 5. Collections Agent | Late-payment reminders and payment plans | Tenants with balances | Reminders on the legal schedule | Payment plans, fee waivers, any notice to quit |
| 6. Accounting Agent | Vendor bills, budgets, owner reports | Vendors, owners | Coding bills, drafting reports and budgets | Releasing payments, sending owner reports, budget sign-off |
| 7. Compliance Agent | Fair housing checks, local law rules, inspections, deposits, evictions | Other agents, staff | Reviewing other agents' output, calendaring deadlines | Every eviction step, deposit deductions, rule changes |

## 1. Tenant Concierge (tenant communication)

**Job:** be the one place tenants reach the property manager, 24/7. It answers what it can from the lease and house rules, opens work for the specialists, and keeps tenants updated until each item closes.

**Triggers and inputs**

- Inbound SMS, email, portal chat, voicemail transcripts.
- Status events from other agents (ticket scheduled, payment posted, inspection booked).
- Scheduled notices (lease renewal windows, building-wide announcements).
- Reads: tenant profile, lease terms, house rules, open tickets, ledger balance, communication preferences and language.

**Actions**

- Classify intent: maintenance, payment question, lease question, complaint, noise or neighbor issue, move-out, emergency.
- Answer factual questions from the lease and policy library, with a citation to the clause.
- Create a maintenance ticket, a balance inquiry, or a compliance flag, and hand off (see Handoffs).
- Send status updates and reminders. Translate to the tenant's preferred language.
- Escalate emergencies at once: gas smell, fire, flooding, no heat in winter, a safety threat. It gives the safety script (call 911, shut-off locations) and pages the on-call person.

**Tools and integrations**

- Messaging: Twilio (SMS, voice), email (SendGrid or Postmark), tenant portal chat.
- PMS read access (AppFolio, Buildium, Yardi or Rent Manager) for leases, balances, units.
- Policy and lease library with retrieval, so answers cite source text.
- On-call paging (PagerDuty or plain SMS to a phone tree).

**Human approval**

- Any reply about legal rights, threatened legal action, discrimination or harassment complaints, or a request for a disability accommodation. These go to staff and the Compliance Agent, and the tenant gets an acknowledgement only.
- Any exception to policy (late fee waiver, early termination, pet exception).
- Building-wide notices before they go out.

## 2. Maintenance Coordinator

**Job:** turn a tenant's problem into a fixed problem. It takes the request, works out how urgent it is and who should fix it, books the vendor and the access window, and confirms the job is done.

**Triggers and inputs**

- New maintenance ticket from the Tenant Concierge, staff, or an inspection finding from the Compliance Agent.
- Vendor replies (accept, decline, ETA, completion photos, invoice).
- Preventive maintenance schedule (HVAC filters, smoke detector checks, gutter cleaning).
- Reads: unit and appliance records with warranty data, ticket history, vendor roster with trades, rates, insurance expiry and ratings, owner spend limits.

**Actions**

- Triage into four tiers: **Emergency** (respond within hours: active leak, no heat, sewage, security breach), **Urgent** (24 to 48 hours: fridge out, one toilet in a one-bath unit), **Routine** (within a week), **Cosmetic or deferred**.
- Ask the tenant for photos or video and run basic troubleshooting first (breaker reset, garbage disposal reset) to avoid a needless truck roll.
- Pick a vendor by trade, availability, price, rating and valid insurance. Check warranty coverage before paying anyone.
- Get the tenant's permission to enter, or send the legally required entry notice, and book the window.
- Track the job, chase late vendors, collect completion photos, and ask the tenant to confirm the fix.
- Pass the invoice to the Accounting Agent with the ticket attached.
- Spot repeat problems (third clog this quarter) and suggest a capital fix to the owner.

**Tools and integrations**

- PMS work-order module, or a dedicated tool such as Property Meld or Latchel.
- Vendor messaging (SMS and email) and a vendor portal for photos and invoices.
- Calendar and scheduling.
- Image and video understanding for tenant photos.
- Smart lock or lockbox codes for vendor access (later phase).

**Human approval**

- Any job over the owner's spend cap (commonly $300 to $500, set per owner).
- Emergency jobs over the cap can be dispatched to stop damage, with the owner told right away.
- Capital work, insurance claims, and any charge-back of repair costs to a tenant (a charge-back is also a deposit and fair-treatment issue).

## 3. Leasing Marketer

**Job:** fill vacant units fast at the right rent. It writes and syndicates listings, answers every lead within minutes, and books showings, then hands interested prospects to the Applicant Screener.

**Triggers and inputs**

- A notice to vacate or a lease non-renewal (the unit becomes available on a date).
- Make-ready complete from the Maintenance Coordinator (photos can be taken).
- New lead from a listing site, website form, call or text.
- Weekly: days-on-market and lead counts per listing.
- Reads: unit facts (beds, baths, square feet, amenities, pet policy), photos, comparable rents, owner's target rent and concessions allowed, the written screening criteria to share with prospects.

**Actions**

- Draft listing copy from unit facts only, run it through the Compliance Agent's fair housing check, and syndicate it.
- Suggest a rent from comparables and days-on-market, with the reasoning, for the owner or manager to approve.
- Reply to every lead with the same facts and the same published screening criteria, answer questions, and send the application link.
- Book showings (agent-led or self-guided) and send reminders. Follow up after the showing.
- Report on leads, showings, applications and days-on-market per unit.

**Tools and integrations**

- Listing syndication: Zillow Rental Manager, Apartments.com, the company website, and the PMS listing feed.
- Lead inbox (email, SMS, call tracking).
- Showing scheduler, self-guided tour lockboxes such as Rently (later phase).
- Rent comparables data source (for example Rentometer, or the PMS market survey).

**Human approval**

- New or changed listing copy before it is published, until the fair housing check has a good track record. After that, template-based copy can auto-publish while new copy still needs review.
- Any rent change, concession or special offer.
- Ad targeting. Paid ads (for example on Meta) must use the housing ad category, which limits targeting by age, gender and zip code. A person approves every paid campaign.

## 4. Applicant Screener

**Job:** take an application from submitted to a decision-ready file, fast and identically for every applicant. Marketing and screening look simple, but screening is the highest legal risk in the whole platform, so this agent gathers and checks facts and a person makes the decision.

**Triggers and inputs**

- Application submitted (from the Leasing Marketer's link).
- Documents uploaded (ID, pay stubs, offer letter, bank statements, voucher paperwork).
- Screening report returned by the bureau.
- Reads: the **written screening criteria** for the property (income ratio, credit thresholds, rental history rules, which records count and for how long), the unit's rent, and local rules that limit what may be considered.

**Actions**

- Process complete applications in the order they were completed, and log the timestamps.
- Check the application is complete and chase missing documents with standard messages.
- Extract figures from documents (income, employer, dates) and flag mismatches or likely tampering for a person to look at. The model reads documents; it does not judge people.
- Order the credit, eviction and criminal checks through a screening bureau, only after the applicant's written consent.
- Score the file against the written criteria with **plain rules code, not the language model**, so the same inputs always give the same result.
- Count all lawful income, including housing vouchers and benefits, where source-of-income protection applies.
- Build a decision packet: each criterion, pass or fail, and the evidence behind it. Recommend approve, approve with conditions (such as a larger deposit or a co-signer), or deny.
- After a person decides, send the outcome. For any denial or conditional approval it sends the required adverse action notice, naming the bureau and the applicant's right to a free copy and to dispute.

**Tools and integrations**

- Online application and document upload (PMS applicant portal).
- FCRA-compliant screening bureau (TransUnion SmartMove, RentPrep, or the PMS's built-in partner).
- Income verification (Plaid, Argyle or Truv) as an alternative to pay stubs.
- Document and ID verification (for example Persona).
- Rules engine for criteria, and an e-signature tool for the lease once approved.

**Human approval**

- **Every** denial and conditional approval, and every lease offer, is signed off by a person before the applicant hears anything.
- Any criminal history result. Many cities and states restrict its use, and federal guidance warns against blanket bans, so a person does an individual review using the property's written policy.
- Any reasonable accommodation request (for example an assistance animal in a no-pet building).
- The agent never produces a black-box "tenant score". A 2024 class-action settlement against SafeRent Solutions over its algorithmic tenant scores is the cautionary tale.

## 5. Collections Agent (late payments)

**Job:** get late balances paid while keeping the tenancy and staying inside the law. It does not collect rent; it reads the ledger the payment system keeps and follows up when a payment is missing.

**Triggers and inputs**

- Ledger shows rent unpaid after the due date or grace period.
- Partial payment, returned payment (NSF), or a broken payment plan.
- Tenant message about hardship or a dispute over a charge.
- Reads: ledger, lease late-fee terms, the state's late-fee caps and grace periods, notice templates approved by counsel, tenant language preference, any rental assistance application in progress.

**Actions**

- Send a fixed reminder schedule, for example day 1, day 3 and day 5 after the grace period, with the balance, a pay link and how to ask for help.
- Apply late fees only as the lease and state law allow.
- Offer standard payment plans from an approved menu, and point tenants to local rental assistance programs.
- Detect a dispute ("I already paid", "that charge is wrong") and stop chasing until a person reviews it.
- When the legal threshold is reached, prepare the pay-or-quit notice packet and hand it to the Compliance Agent. It never sends one by itself.
- Keep tone factual and polite. No threats, no false urgency, no contact with third parties such as employers or neighbors.

**Tools and integrations**

- PMS ledger read access and the payment portal link (the rent processor stays separate).
- Messaging (SMS, email, letters by mail through a service such as Lob).
- State rules table for late fees, grace periods and notice periods.

**Human approval**

- Fee waivers and any payment plan outside the standard menu.
- Every formal notice (pay-or-quit, notice to cure) and any referral to an outside collector.
- Once a balance goes to an outside collector after move-out, federal debt-collection rules (FDCPA) apply to that collector, so the handoff is a person's decision.

## 6. Accounting Agent (vendor payments, budgets, owner reports)

**Job:** keep the books ready to close. It codes and routes vendor bills, drafts budgets, and produces monthly owner reports, with a person approving anything that moves money or goes to an owner.

**Triggers and inputs**

- Vendor invoice received (from the Maintenance Coordinator or by email).
- Month-end close date. Annual budget season.
- Owner question or request.
- Reads: general ledger, chart of accounts, bank feed, work orders, vendor W-9 and insurance records, owner management agreements (fee rates, reserve amounts, distribution rules).

**Actions**

- Match each invoice to its work order and the approved amount. Flag duplicates, price above the agreed rate, and work billed with no completion proof.
- Code bills to the right property and GL account, and queue them for payment.
- Reconcile bank accounts, including the separate trust or security deposit accounts.
- Draft the monthly owner statement: income, expenses, open work, vacancy, delinquency, a plain-English summary of what changed and why.
- Draft annual budgets from history, scheduled work and the vacancy forecast, and track budget against actuals each month.
- Prepare year-end 1099s for vendors.

**Tools and integrations**

- PMS accounting (AppFolio, Buildium, Yardi) or QuickBooks Online.
- Bill pay (the PMS's payables, Bill.com or similar) and bank feeds (Plaid).
- Invoice parsing (document understanding).
- Owner portal and email for report delivery.

**Human approval**

- Releasing any vendor payment. Early on, a person approves every batch. Later, bills that match an approved work order under a set amount can auto-release.
- Owner distributions and every owner report before it is sent.
- Final budgets.

## 7. Compliance Agent

**Job:** be the checker and the calendar. It reviews other agents' outward-facing output for fair housing and local-law problems, tracks every legal deadline, and prepares (never files) the paperwork for inspections, deposit returns and evictions.

**Triggers and inputs**

- Review requests from other agents: listing copy, ad targeting, screening decision packets, notices, deposit statements.
- Calendar events: move-in and move-out, lease end, inspection due dates, license and registration renewals, smoke and CO detector checks, lead-paint disclosure at signing for pre-1978 buildings.
- Escalations: discrimination or harassment complaints, accommodation requests, threatened legal action.
- Reads: a **jurisdiction rules table** per property (notice periods, deposit caps and return deadlines, late-fee limits, entry notice rules, rent control or just-cause rules, source-of-income and criminal-history rules), maintained and reviewed by counsel.

**Actions**

- **Fair housing review:** scan listings, ads and messages for language that states a preference or limit by a protected class ("perfect for young professionals", "no kids", "Christian household", "must speak English", "no Section 8" where source of income is protected). Block it and suggest neutral wording that describes the unit, not the person.
- **Screening audit:** confirm each decision packet used only the written criteria, then sample decisions monthly for disparate outcomes.
- **Inspections:** schedule move-in, move-out, periodic and government inspections; send entry notices; collect timestamped photos; turn findings into maintenance tickets.
- **Security deposits:** track the deposit, any interest the state requires, and the return deadline. At move-out, compare move-in and move-out photos and draft an itemized deduction statement that separates damage from normal wear and tear.
- **Evictions:** prepare a case packet (lease, ledger, notices served with dates, communication log) and hand it to a person and the attorney. It checks that the right notice was served and the waiting period has run before anything moves forward.
- Keep the audit log and produce reports on request.

**Tools and integrations**

- Jurisdiction rules table (a database the team keeps, reviewed by counsel; legal data services can help).
- Inspection app with photo capture (for example zInspector, or the PMS inspection module).
- Calendar and task system.
- Document generation for notices and statements, plus certified mail or process-server services.
- Read access to every other agent's output and the audit log.

**Human approval**

- Every step of an eviction: the decision to serve notice, the notice itself, and any filing. An attorney handles court.
- Every security deposit deduction statement before it is sent.
- Changes to the jurisdiction rules table.
- Any response to a discrimination complaint, accommodation request or government agency.

## How the agents hand off

Agents never pass work by chatting with each other. A handoff is a record in the shared system (a work order, an application, a notice packet) with an owner agent and a status, and the receiving agent picks it up from an event. That keeps every step visible, auditable and easy to pause.

> *Diagram: agent handoffs · 7 agents, 1 shared record. See the [original doc](https://claude.ai/artifact/QGfQ8ctVuLbetFkJnRTK2H).*

Tenants and prospects enter at the top; the Compliance Agent checks anything outward-facing before it leaves; everything sits on one shared record.

| From | To | Handoff record | When |
| --- | --- | --- | --- |
| Tenant Concierge | Maintenance Coordinator | Work order with photos, urgency, entry permission | Tenant reports a problem |
| Tenant Concierge | Collections Agent | Balance inquiry or dispute flag | Tenant asks about a charge |
| Tenant Concierge | Compliance Agent | Escalation case | Legal threat, discrimination complaint, accommodation request |
| Maintenance Coordinator | Accounting Agent | Invoice linked to the completed work order | Vendor bills for a job |
| Maintenance Coordinator | Leasing Marketer | Unit ready, with photos | Make-ready complete |
| Leasing Marketer | Applicant Screener | Application with lead history | Prospect applies |
| Leasing Marketer | Compliance Agent | Listing or ad for review | Before anything is published |
| Applicant Screener | Compliance Agent | Decision packet | Before any decision reaches the applicant |
| Applicant Screener | Tenant Concierge, Accounting Agent | New tenant record, lease, deposit | Lease signed |
| Collections Agent | Compliance Agent | Notice packet | Legal threshold reached |
| Compliance Agent | Maintenance Coordinator | Inspection findings | After an inspection |
| Compliance Agent | Accounting Agent | Approved deposit statement | Move-out, after a person approves deductions |

One orchestration layer routes these events and enforces the approval matrix, so no agent can skip a human gate even if its prompt is wrong.

## Legal guardrails

These are built into the platform, not left to prompts. Get a landlord-tenant attorney in your first market to review the rules table, notice templates and screening criteria before launch; this doc is a design, not legal advice.

**Fair housing (marketing and screening)**

- The federal Fair Housing Act protects race, color, religion, sex (including sexual orientation and gender identity), national origin, familial status and disability. Many states and cities add more, such as source of income, age, criminal history or immigration status. The rules table lists the protected classes per property.
- Agents never receive protected-class data as input to a decision. The screening rules engine sees only criteria fields. Demographic data, if collected for monitoring, is stored separately and never shown to agents.
- No proxies: no filtering or ad targeting by zip code, school, language, name, age or family size.
- Every prospect gets the same facts, the same criteria, the same follow-up schedule and the same response speed. The Compliance Agent samples conversations to check this.
- Listings describe the property, not the ideal tenant. Approved phrase lists and a blocked-phrase list back up the model's check.
- Disability: accept reasonable accommodation and modification requests in any form, never refuse one automatically, and route each to a person. Assistance animals are not pets and do not pay pet fees.
- Monthly disparate-outcome review of screening results with a person, and a written record of what was reviewed.

**Adverse screening decisions**

- A person signs off on every denial and conditional approval.
- Adverse action notices go out as the Fair Credit Reporting Act requires: the bureau's name and contact details, that the bureau did not make the decision, and the right to a free report and to dispute.
- Criminal history gets individual review under the written policy, with local fair-chance rules applied first (some cities bar it entirely or until after a conditional offer).
- Rejected applicants can ask for a human review, and the agent tells them how.

**Evictions and notices**

- No agent can serve, file or threaten eviction. Agents prepare packets; a person decides and an attorney files.
- Notice content, delivery method and waiting periods come from the rules table, with counsel-approved templates only.
- Retaliation guard: if a tenant recently complained about conditions, asked for repairs, or contacted a housing agency, the Compliance Agent flags any adverse step (notice, rent increase, non-renewal) for extra review.
- Rent assistance and payment plans are offered before any notice.

**General**

- Agents say they are AI when asked, and some states require disclosure up front. Tenants can always reach a person.
- Consent for texting (TCPA) and quiet hours for outbound messages.
- Tenant data (SSNs, bank data, reports) encrypted, access logged, and kept only as long as the law requires.
- Every agent action writes to an append-only audit log: inputs, rule versions, model output, and who approved.

## Human approval matrix

Start strict and loosen only where the audit log shows the agent is reliable. Items marked "Never" stay with a person permanently.

| Decision | Agent | At launch | Can it become automatic later? |
| --- | --- | --- | --- |
| Answer a factual tenant question from the lease | Tenant Concierge | Automatic | Already is |
| Emergency escalation and on-call page | Tenant Concierge | Automatic | Already is |
| Policy exception (fee waiver, pet, early termination) | Concierge, Collections | Person approves | Never |
| Dispatch a vendor under the spend cap | Maintenance | Automatic | Already is |
| Dispatch a vendor over the cap | Maintenance | Owner or manager approves | Only emergencies to stop damage |
| Publish listing copy | Leasing Marketer | Person approves | Yes, template-based copy |
| Rent price, concessions, paid ad campaigns | Leasing Marketer | Person approves | Never |
| Approve an applicant who meets every criterion | Screener | Person approves | Possibly, after a long clean audit record |
| Deny or conditionally approve an applicant | Screener | Person approves | Never |
| Late-payment reminders on the set schedule | Collections | Automatic | Already is |
| Pay-or-quit or other formal notice | Collections, Compliance | Person approves | Never |
| Release a vendor payment | Accounting | Person approves each batch | Yes, matched bills under a set amount |
| Send an owner report or distribution | Accounting | Person approves | Report: yes, after a few clean months. Distribution: no |
| Security deposit deductions | Compliance | Person approves | Never |
| Any eviction step | Compliance | Person and attorney | Never |

## MVP build order

Build the high-volume, low-risk agents first and the high-legal-risk ones last. Pilot in one state or city, on one PMS, with one portfolio of roughly 50 to 200 units, so the rules table stays small.

1. **Foundation (before any agent).** Shared data model, one PMS integration, the audit log, the human approval queue (a simple inbox where staff approve, edit or reject drafts), and the rules table for the pilot market.
2. **Tenant Concierge + Maintenance Coordinator.** Maintenance is the largest share of tenant messages and carries low legal risk, so this pair shows value fastest. Exit test: most routine requests dispatched with no staff touch, and no missed emergencies.
3. **Accounting Agent (vendor bills and owner reports).** It feeds on the invoices Maintenance creates. Start with invoice matching and drafted owner reports; payments stay manual.
4. **Leasing Marketer + the Compliance Agent's fair housing check.** The check ships together with marketing, never after it. Lead replies and showing booking come first, then listing drafts.
5. **Applicant Screener.** Marketing feels simple, and it mostly is. Screening only looks simple: it carries the most legal exposure (fair housing, FCRA, local criminal-history and source-of-income rules). Launch it as "collect, verify and prepare the packet" with a person deciding every file.
6. **Collections Agent + the rest of Compliance** (inspections, deposits, eviction packets). These depend on the rules table being complete and reviewed by counsel for the pilot market.

After each phase, review the audit log and the approval queue: where people approve the agent's draft unchanged almost every time, consider loosening that step as the approval matrix allows.

## Open questions for Liam

- [ ] Who is the customer: your own portfolio, property management companies, or small landlords? This sets who sits in the approval queue.
- [ ] Which state or city is the pilot market?
- [ ] Which PMS do you or your first customers use (AppFolio, Buildium, Yardi, Rent Manager, other)? Build on top of it, or replace it?
- [ ] Residential only, or commercial too? This design assumes residential.
- [ ] Which payment processor handles rent collection today, so the Collections Agent can read its ledger?
- [ ] Is there an attorney who can review the rules table and notice templates for the pilot market?
