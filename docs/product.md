# Product

> Proposed product milestone: [Digital Property MVP](digital-property-mvp.md) establishes a useful digital record before operational agents. Standard by default, optional governed customization later; no change to release permissions.

## 1. Thesis

Individual NSW landlords carry legal obligations and a stream of small decisions (repairs, pet applications, rent reviews, strata issues, agency charges) with no system that makes sure nothing slips. Property OS gives each owner a verified, always-current record of their properties and turns every event into a tracked case with the right NSW deadline and a confirmed outcome. The owner stays responsible and decides; the software does the remembering, drafting, checking and chasing.

**First customer (hypothesis):** owners of one to five already-tenanted residential properties in Sydney, either self-managing or using a managing agent they want to keep an eye on. Apartment-heavy areas are a useful test of strata coordination but do not exclude houses.

**Hardest customer, not targeted first:** a fully hands-off owner who wants someone else to carry emergency and legal responsibility. That person should use a licensed agent.

## 2. The day-to-day edge

Cheap owner software already exists. LORDLY's public pages, for example, claim tenant and tradie messaging, approval-first drafting, guided agency takeover, strata follow-ups and legally required reminders, at A$9.99–39.99 a month per portfolio at launch prices (see [go-to-market.md](go-to-market.md)). Features alone will not win. The edge has to be a measurable outcome a competitor does not deliver.

**Proposed edge: nothing slips, with no setup.** Four parts, each a testable hypothesis:

| Part | What the owner experiences | Why it may beat existing tools | How we test it |
| --- | --- | --- | --- |
| **Zero-setup capture** | Forward any email or document to the property's private address, or upload it. Leases, quotes, statements, strata notices and tenant emails become structured, verified records. No forms | Setup is the main friction in owner software; most tools start with manual data entry | Time from sign-up to a correct property record (lease terms, tenant contacts, bond, tradies, open issues) against competitors on the same synthetic portfolio |
| **Event-triggered NSW deadlines** | The deadline starts when something happens, not on a calendar: a pet application starts a 21-day clock (no response means deemed approval without conditions), a smoke-alarm fault starts a two-business-day clock, an urgent-repair receipt starts the 14-day reimbursement clock, a rent increase is checked against the 12-month rule and 60-day notice. Each deadline cites its source | Calendar reminders (bond, lease expiry, annual safety checks) are common. Clocks started by events inside an email thread are not visible on competitors' public pages | Matched scenarios: forward the same pet application, smoke-alarm complaint and rent-increase plan to each product and record whether the right clock starts with the right date |
| **Verified closure** | A repair closes only with the tenant's confirmation or an explicit "closed, unconfirmed". Recurring faults, warranty and cost history are visible | "Task created" is not "problem fixed"; owners lose track of whether things were actually resolved | Owner active minutes and days to confirmed resolution on the same repair scenario |
| **Multi-party apartment cases** | Water ingress or common-property defects are tracked as one case with linked threads for tenant, strata manager, building manager, tradie and insurer, each with its own status and responsibility hypothesis | Sydney apartments generate cases that bounce between parties; a single "strata follow-up" reminder does not track them | Strata scenario in the matched benchmark: number of parties tracked, owner minutes, open items visible at day 14 |

Behind all four parts sit the seven agents and the property memory ([intelligence.md](intelligence.md)). The owner sees them as "Ask your property" and the weekly brief.

Two further advantages support the edge:

- **No app to install** for owner, tenant or tradie: email and a mobile web page. (LORDLY's paid plans are bought in its iOS app; Android is listed as coming soon.)
- **Agency oversight from the same engine:** an owner with a managing agent forwards agency emails and statements, and gets the same deadline tracking plus statement reconciliation. That makes the product useful before, during and after any switch away from an agent.

**Kill criterion for the edge:** if, in the matched benchmark, a cheaper product handles at least four of the six edge scenarios as well (same deadlines, similar owner minutes), the edge is not real. In that case narrow to statement oversight or rethink.

**Deliberately owner-side first.** All four parts work without the platform sending anything to tenants, tradies or agencies. The platform drafts; the owner sends from their own email. This keeps the first release clear of the licensing and tenant-messaging questions in [nsw-rules.md](nsw-rules.md) while still being day-to-day management.

## 3. Boundaries

The company will not take possession of rent, bond or contractor funds; decide who receives housing; serve formal notices; act as an emergency responder; or claim to provide professional management equivalent to a licensed agent. Owner-operated software is not automatically exempt from agency, privacy or consumer law, so counsel reviews what the product actually does, especially anything external, not just the terms of service.

## 4. Modes and authority

Mode is set **per property**, not per account.

| Mode | What Property OS can do | What it cannot do |
| --- | --- | --- |
| `AGENCY_MANAGED` | Read documents the owner is entitled to share; reconcile statements against the management agreement; track deadlines the agency should be meeting; draft questions for the owner to send | Contact tenants, strata or tradies; change the lease, ledger, payment instructions or the agency's authority |
| `SELF_MANAGED` | Everything above, plus tenant and repair cases, a rent and expense ledger, and (later, after Checkpoint C) owner-approved messages sent through the platform | Hold funds; serve formal notices; make housing decisions; act as an unstaffed emergency responder; send anything without explicit approval |

**Changing mode** requires evidence that the agency relationship has ended (or changed), the handover of documents, keys, bond and rent instructions, tenant notification and an emergency plan. A mode change creates a new authority version, expires all queued actions and disables messaging until re-authorised. An ownership claim alone does not prove authority over a tenancy.

## 5. Journeys

**Owner (R1):** sign in with a passkey → add a property and choose its mode → forward or upload the lease, bond record, recent emails and (if agency-managed) statements and the management agreement → confirm the extracted facts against the source → see open cases, deadlines and the money picture → act on decision cards → export everything at any time.

**Tenant (R3, after Checkpoint C):** receives an owner-authorised invitation → sees a clear statement that an AI assistant helps the landlord, plus the landlord's direct contact and the urgent-repair contacts → submits a request with optional photos → sees acknowledgement and progress → confirms the fix or reopens. No app download; rent is never paid through the product.

**Tradie (R3):** receives an owner-approved email with only the scope and access details needed → replies, or uses a one-job link to send a quote, availability and completion photos. No account needed.

| Screen | First useful content | Release |
| --- | --- | --- |
| Home | Deadlines due, decisions waiting, open cases, money in and out | R1 |
| Property record | Verified lease, tenants, bond, assets, tradies, documents, mode | R1 |
| Review | Source excerpt beside each extracted value; conflicts; confirm or edit | R1 |
| Case | Timeline, deadline, parties, drafts, evidence, status | R1 |
| Decision card | Exact action, recipient, amount, evidence, deadline; approve, edit or reject | R1 (drafts), R3 (sends) |
| Statement check | Reconciled statement, findings with evidence, questions to send | R1 |
| Money | Rent received, expenses, export for the accountant | R1 (manual/CSV) |
| Tenant page | Request intake, status, direct contacts | R3 |
| Ask your property | Copilot answers with citations; weekly brief; insights | R1 |
| Settings and export | Contacts, mandates, access, retention, full export | R1 |

UX rules: show decisions, not an endless task list. Always distinguish a draft from something sent, and an inferred fact from a verified one. Never show fake "live" statuses in demos. English first; other languages only after safety evaluation.

## 6. Release scope

| Release | Must deliver | Explicitly not included |
| --- | --- | --- |
| R0: sandbox | Synthetic NSW fixtures, benchmark harness, manual statement-audit reports | Real tenant data, any outbound action |
| R1: owner-side operating record | Passkey auth and isolation; privacy programme; capture by forwarding and upload; verification; deadline engine for the counsel-reviewed starter set; repair and strata cases driven by the owner; statement oversight; manual/CSV money records; export | Any message sent by the platform; tenant or tradie accounts |
| R2: outbound sandbox | Action executor with fake and sandbox email adapters; tenant intake simulation; end-to-end repair with a sandbox tradie | Real sends, funds, notices |
| R3: controlled self-managed beta | Owner-approved email to tenants and tradies; tenant page; safety incident path; narrow NSW rule pack; monitoring | Autonomous dispatch, voice, screening, listings, notices, money movement |
| R4: measured expansion | Only items that passed their checkpoints: bank feeds via an accredited provider, SMS, narrow routine automation, transition support | Anything without evidence and review |

R1 is the MVP and the pilot product. R3 requires Checkpoint C in [plan.md](plan.md).

## 7. Metrics that matter

The earlier goal of "95% of requests handled with no owner action" is retired ([ADR-0005](decisions/ADR-0005-metrics.md)). It depended on automatic tradie dispatch and automated payments, which this product does not do.

| Metric | Definition |
| --- | --- |
| Deadlines met | Statutory clocks met on time ÷ clocks started; every miss reviewed |
| Owner active minutes | Minutes per case, property and month, against a measured baseline, including approvals and follow-up |
| Time to first useful record | Sign-up to a correct, verified property record |
| Verified resolution | Closed with evidence and confirmation; closed-unconfirmed reported separately |
| Safe escalation | Right route, timely alert, acknowledged human handoff; never counted as "resolved" |
| Reliability | Duplicate side effects, unauthorised actions, wrong recipients, stale approvals, unknown deliveries: all targeted at zero |
| Commercial | Paid conversion, retention at 90 days, contribution, CAC and payback per customer, support minutes |
