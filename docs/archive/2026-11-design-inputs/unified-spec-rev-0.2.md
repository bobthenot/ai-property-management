# Property OS — Unified founder plan & engineering specification

**Revision 0.2 | 30 November 2026 | Proposed for independent architecture and commercial audit**

**Status:** Draft for founder alignment; not an approved production specification. No repository changes have been made. Property OS is a working name. All prices are AUD unless otherwise indicated.

**Inputs:** Liam's repository design snapshot (`bobthenot/ai-property-management`, `main`, tree `fe38206eb8fd0657913c8bd5b79f7a4caac0c4f6`); our Founder Master Plan v1.0; prior technical and Sydney market discussions. The snapshot contains design documents, not executable software. This specification reconciles the inputs; it does not claim that the proposed system has been implemented, validated or legally approved.

## Reading guide

- Sections 1–4: company, commercial differentiation, scope and product experience.
- Sections 5–12: merged architecture, data, security, domain contracts and actual workflows.
- Sections 13–15: testable implementation plan, repository structure and engineering gates.
- Sections 16–19: independent commercial validation, economics, risks and founder decisions.
- Sections 20–21: traceability, independent Claude audit brief and references.

---

# 1. Executive decision: what we are building

**Thesis:** Give individual landlords persistent intelligence about their properties and the tools to carry out recurring rental administration with materially less work. Owners retain responsibility and control; the company supplies software, not an unlicensed management service. The product remains useful before, during and after a management transition.

The initial market is Sydney, NSW, especially owners of one to five already-tenanted residential properties. Liam's broader target of one to ten properties is compatible; the narrower range is an initial customer hypothesis. Apartment-heavy areas provide a useful test of strata coordination, but do not exclude ordinary houses from discovery.

Three initial jobs:

1. **Understand:** consolidate leases, statements, invoices, repairs and operating obligations into one verified property record. Show the owner where money goes and what needs attention, even if an agency remains responsible.
2. **Decide:** prepare evidence-backed options and precise approvals; give the owner one place to make decisions, preferably without opening a dashboard daily.
3. **Execute:** support authorized communication and durable maintenance workflows that track an issue through resolution, not simply sending a message. Increase autonomy only when the law, operational coverage and evidence support it.

The company will not initially take possession of rent, bond or contractor funds, decide who receives housing, issue formal termination notices, act as the emergency responder, or claim to provide professional management equivalent to a licensed agent. An owner-operated product is not automatically exempt from all agency, privacy or other legal requirements; counsel must review actual behavior, especially external actions, not merely terms of service.

## 1.1 Decisions and hypotheses

| Type | Position |
|---|---|
| Agreed direction from discussions | Owner-first software; Sydney/NSW entry; keep direct rental payments outside platform; preserve Liam's shared records and governed handoffs; do not push changes before review. |
| Recommended architecture | Modular monolith; first-party property data, durable events and workflows, typed proposal/approval/execution boundary, model-neutral interface; seven logical domains, not seven deployments. |
| Recommended product experiment | Two complementary entry products on the same foundation: read-only owner intelligence and self-managed tenant/maintenance workflow. Build one narrow example of each, not two full products. |
| Commercial hypotheses | Owners pay for independent oversight; existing self-managers save significant time; some agency customers switch; outcomes outperform low-cost competitors; affordable acquisition and support. |
| Explicit launch blockers | NSW legal/operational review, tenant privacy, emergency alternatives, security and tenant communication authorization, verified data, safe error recovery. |
| Not established | Product-market fit, superiority to LORDLY, availability of specific APIs, reliable 95% autonomous handling, actual implementation costs, existence of a moat. |

## 1.2 Evolution and what we reject

Initial idea: automate property management agencies through seven agents layered over PMS. This offers bulk customer acquisition but exposes the business to entrenched providers, integration permissions and agency-specific customization. Outsourced back-office services and a licensed AI-native agency were also explored. They may be valid later, but require different economics, licensing and staffing. Current direction: empower owners to operate properties themselves, rather than sell an AI workforce to agencies or hold ourselves out as the manager. Keep a future professional workspace possible without promising it now.

The first paid product may be owner intelligence or self-management execution. Treat this as a falsifiable commercial choice. Do not build a general-purpose landlord app in the hope that one of its features creates demand.

# 2. How both plans merge

Liam's latest repository already targets individual landlords, supports no-PMS operation, and includes a shadow ledger/statement check for agency-managed owners. The original high-level document still contains some PMS-first language and US assumptions. The newer detailed documents provide useful behavior and interfaces, but not working code. Our plan supplies the owner-centered property model, staged commercial entry, NSW boundary, evidence and execution contracts, and competitive tests. We retain compatible details rather than rewrite them.

| Area | Liam's specification | Our independently proposed design | Unified recommendation |
|---|---|---|---|
| Customer | Owners 1–10; self or PM-managed | Owner-first Sydney, initially 1–5 | Support both owner modes; do not activate agency collaboration until later |
| Entry | Tenant Concierge standalone, ~16 weeks near full time | Owner intelligence, statement audit, readiness, then maintenance | Shared foundation plus one read-only report and one sandboxed maintenance slice; choose paid wedge from experiments |
| Property records | Shared no-PMS record plus adapters | Property passport, verified facts, asset/history model | One relational record with evidence, temporal versions and export; external records distinguished from authoritative data |
| AI roles | Seven agents, prompts and tools | Three initial capabilities: extraction, concierge, maintenance; deterministic services | Seven logical domain boundaries; small shared model gateway; finance/rules/permissions in code |
| Workflow | Durable engines, structured handoff records, timers | Typed proposed actions, outbox, state machines, idempotent execution | Single workflow authority for each case; no agent-to-agent free-form messages |
| Approval | Mobile links, exact item hash, audit, escalation | Expiring, versioned owner mandates; enforce at execution | One authorization service with exact scope, current version, actor and audit |
| Tenant UX | SMS/email/voicemail, no app required | Mobile web portal, email, owner dashboard, later SMS | Web intake and email initially, with secure phone-friendly approvals; SMS/voice behind adapters after provider and legal checks |
| Finance | Built-in ledger, reconciliation, bill tracking, PM statement check | Agency-cost audit, investment overview, CSV first, no funds | Advance read-only statement audit; separate cash ledger; owner pays outside software; defer bank feed until needed |
| Compliance | Versioned jurisdiction packs, fail closed, counsel review | NSW-specific obligation engine, source-linked policy | Keep pack architecture; no live US rule reuse; mandatory NSW review before relevant production use |
| Emergency | Two workflows with different dispatch timings | Independent escalation, no unsafe autonomous dispatch | One emergency path, immediate direct alternatives and owner/backup notification; no automatic dispatch in v1 |
| Commercial | Free beta, request handling targets | Paid experiments, comparative outcomes, distribution and CAC | Paid evidence workstream independent of coding; no autonomy-rate claims before measured outcomes |
| Stack | TS/Node or Python, Postgres, Claude, durable workflow, Twilio/Postmark | Next.js/TS, Supabase, Zod, Inngest, email, model abstraction | TS modular monolith recommended; select providers through short spikes and ADRs |

## 2.1 Reconcile inconsistencies before implementation

| Conflict / defect | Source | Proposed resolution |
|---|---|---|
| Concierge emergency dispatch after 20 min vs Maintenance parallel immediate dispatch and 15-min ladder | Concierge W7; Maintenance W2 | Single `SafetyIncident` coordinator; notifications only at initial live stage; direct human and emergency channels never depend on platform; no automatic vendor dispatch until explicitly reviewed and covered. |
| Silence never becomes yes vs top-rated marketplace vendor after 2 hours | Concierge modes; Maintenance W3 | No new authority through silence. Explicit approval or valid narrow preauthorization; no marketplace fallback in initial release. |
| Routine repair marked confirmed after 48h tenant silence | Maintenance W6 | Separate contractor-reported work, evidence, tenant confirmation and closed-unconfirmed. Never report silence as confirmation. |
| Automatic factual replies from launch vs shadow approvals; 90% vs 95%/200 release tests | Concierge architecture and build plan | Central risk-tiered release registry, all substantive outbound drafts approved during shadow pilot; require independent quality/safety checks, not approval percentage alone. |
| Emergency caps vs potentially unrestricted emergency spend | Platform matrix; Concierge W7; Maintenance W2 | No software authorization of emergency spend in v1; reviewed owner emergency plan and lawful alternatives. Never delay urgent help while waiting for approval. |
| Read-only PMS source vs platform's own data | Platform design; Concierge data model; later no-PMS designs | Canonical property service and source-ownership table. Shadow imported records do not overwrite verified owner records or current agency authority. |
| Rule version pinned to case vs changes during execution | Compliance W3 | Preserve historical decision version; re-evaluate current effective rules and transitional provisions before action. Pause unresolved changes. |
| Using a contractor with expired required licence or insurance after approval | Maintenance approval matrix | Mandatory eligibility cannot be overridden by owner; separate optional preferences from legal prerequisites. |
| Notice recipients resolved only at send vs exact approval hash | Concierge Notice entity | Freeze recipient set and version where required, recheck tenancy and permission; changed audience requires approval. |
| 95% requests handled definition excludes owner action but allows emergency handoff | Concierge build plan | Separate response, verified resolution, human intervention, safe escalation and owner time. Emergency escalation is not autonomous repair resolution. |
| US legal and financial assumptions throughout | All domains | Isolate and disable US packs; localize explicitly; do not treat placeholders as law. |

# 3. Commercial positioning and differentiation

## 3.1 Why Sydney and who we compete with

NSW Fair Trading has reported approximately one million active tenancies and about 620,000 landlords, with many owning one to three properties [S1–S2]. These are statewide estimates, not Sydney paying customers or a defensible TAM. Sydney rental values can create meaningful percentage-fee savings, but owners are often satisfied with their agents and value accountability. National landlord research [S3] challenges a blanket assumption that landlords want to leave agents.

The most valuable early persona is a financially engaged, time-constrained owner who already spends time approving repairs and reviewing costs, or who self-manages and wants less administrative friction. The hardest persona is a completely hands-off owner who expects the product to assume emergency and legal responsibilities. We should not pretend that person is an obvious buyer for self-management software.

The following competitor benchmarks are inherited from the public-source check on 30 November 2026 in the Founder Master Plan. They are advertised prices/claims, not live product tests or equivalent service quotes. Verify availability, actual billing, scope and geography again before relying on them.

| Competitor / substitute | Benchmark | Why it matters |
|---|---|---|
| LORDLY [S4, S12] | Free tier; launch Solo $9.99/mo for one; Standard $29.99/mo up to five; Pro $39.99/mo unlimited | Direct overlap: AI, handover, compliance, communications, maintenance and contractor coordination; portfolio price pressure. Older autonomous execution marketing differs from newer materials. |
| RentBetter [S5] | $36/mo existing tenancy; separate letting offer | Established self-management infrastructure and human support. |
| Tenwise [S6] | $19/mo first property, $9 additional | Owner-operated software with low-cost administration. |
| LandlordMate [S7] | Earlier founding offer $99/year up to five | Very low-cost substitute; promotional terms vary. |
| Landlord Wise [S8] | Early access; planned $50 first + $20 additional/mo | AI reports, financial and condition reporting. |
| Cubbi [S9] | Digital/hybrid management; obtain quote | Professional support as alternative to owner responsibility. |
| Future Nexus Legend [S10] | Advertised $69/mo apartment, $89 townhouse, $99 house, ex GST; verify geography/inclusions | Cheap licensed management can erase savings. |
| Certainty Property [S11] | Advertised $35/week base; obtain GST-inclusive quote | Full-service alternative; benchmark physical and professional services. |
| Free DIY tools | Email, spreadsheet, bank app | Existing self-managers may pay nothing and require minimal support. |
| Agency software | PropertyMe, Propic, Ailo, Bricks + Agent, Snug | Relevant to later B2B expansion, not proof of a landlord gap. |

**Competitive conclusion:** there is no validated feature gap yet. LORDLY already claims many elements of our original plan, including agency handover and strata follow-ups. Do not imply that its claims are false, or that few visible reviews establish low adoption. Compare actual outcomes, not slogans. Being NSW-specific, using AI or being cheaper than a percentage agency is not sufficient.

## 3.2 Proposed differentiation and why owners might choose us

| Proposed advantage | Concrete product requirement | Evidence that would support it | Potential moat, if proven |
|---|---|---|---|
| Useful before switching | Upload statements and agreement; evidence-backed cost and issue report; ongoing monitoring | Owners pay and return even while retaining agency | Low-friction distribution and longitudinal owner relationship |
| Verified property intelligence | Source-backed facts, corrections, asset and lease history, export | Faster onboarding; less repeated information; better future decisions | Accumulated structured history and reusable extraction/evaluation corpus, with consent |
| Real completion, not task generation | Persistent cases, deadlines, approval, status, independent confirmation | Lower owner active minutes and better correctness vs competitor | Operational reliability and reusable workflow evaluations |
| Sydney apartment coordination | Strata contacts, responsibility hypotheses, evidence packets, parallel tracked communications | Better cross-party outcomes than basic repair ticketing | Local relationship density and authorized building-level context |
| Investment-focused insight | Fees, expenses, recurring faults, missing documents, explainable comparisons | Owners take useful actions and renew | Links between financial and operational context |
| Trust and portability | Export, transparent AI identity, owner controls and evidence | Customers choose product despite cheaper alternative | Reputation and partner distribution; not artificial lock-in |

Prioritize the first and third as distinct commercial hypotheses. The rest are potential enhancements, not reasons to build a huge MVP. In particular, owner intelligence must prove recurring utility; a one-time free agency audit is a lead-generation tool, not a recurring business.

A building-level network effect is conditional. Reuse only authorized non-personal building facts, not other owners' tenant records or private cases. More users must measurably improve outcomes or reduce delivery cost before claiming a network effect. Avoid using private customer data for model training unless separately lawful, explicitly agreed and operationally necessary.

# 4. Product experience and release boundaries

## 4.1 Modes and authority

| Mode | What the platform can do | What it cannot do initially |
|---|---|---|
| `AGENCY_OVERSIGHT` | Read documents the owner is entitled to provide, analyze costs, track missing evidence, draft questions for owner to send | Contact tenants, strata or trades as if manager; change lease, ledger, payment instructions or agency authority |
| `SELF_MANAGED` | Owner records, approved communication through the software, tenant intake, routine maintenance support, verified rent ledger | Hold funds, issue regulated notices, make housing decisions, act as unstaffed emergency responder, autonomous external actions until approved |
| `PROFESSIONAL_WORKSPACE` (future) | Explicit delegated permissions and agency integration if validated | Assume owner permission substitutes for professional licensing or signed agency mandate |

Mode is per property, not per account. A workspace can contain mixed properties. Transition requires owner identity/authority verification, confirmed end or permitted change of agency relationship, handover of documents/keys/bond and rent instructions, tenant notification and emergency arrangements. Mode change increments authority version, expires queued actions and disables existing communication adapters until re-authorized. An ownership claim alone does not prove authority over a tenancy.

## 4.2 Initial user journeys and screens

**Owner:** sign in → add property → select management mode → upload lease and statement → verify extracted fields → view property health/cost report → review outstanding evidence → configure owner contacts and maintenance preferences → activate authorized tenant intake only in self-managed mode → review action card on phone → monitor completion → export records.

**Tenant:** receive owner-authorized invitation → authenticated or securely scoped access → clear AI disclosure and direct human contact → submit request and attachments → see acknowledgement and progress → confirm resolution or reopen → reach landlord directly if platform unavailable. No mandatory app download; no compulsory rent payment via product.

**Contractor:** receive owner-approved email with only necessary scope/access information → reply or use scoped link to provide quote/availability/completion evidence → no account requirement initially. Owner verifies vendor, scope and access; never share unrestricted keys or personal tenancy data.

| Screen | First useful content | MVP |
|---|---|---|
| Owner overview | Cash/recorded rent, open issues, approvals, latest verified changes, property report | Yes |
| Property passport | Verified lease, documents, asset history, obligations, authority mode | Yes |
| Onboarding review | Source excerpt/page, extracted value, conflicts, missing facts, confirm/edit | Yes |
| Approval inbox | Exact recipient, message, quote/scope, access, evidence, risk, expire/edit/reject | Yes |
| Maintenance case | Status, timeline, quote, messages, completion and escalation | Yes |
| Financial records | Statement view and cost report; later rent ledger and expenses | Slice first |
| Tenant portal | Maintenance intake, messages, status, direct contact | Narrow |
| Compliance | Reviewed reminders, missing information and owner checklist | Narrow |
| Settings/export | Mandates, contacts, access, download, revoke access | Yes |

UX rule: show decisions, not an endless task list. Distinguish a drafted action from an executed one, and an inferred fact from a verified record. Do not use fabricated 'live' statuses in pilot demos. Support accessibility and human alternative paths; English first, additional languages only after safety evaluation.

## 4.3 Release scope

| Release | Must deliver | Explicitly not included |
|---|---|---|
| R0 — discovery/sandbox | Synthetic fixtures, redacted report prototype, benchmark harness | Real tenant messages or external execution |
| R1 — private read-only intelligence | Authentication/isolation, owner-authorized documents, verification, statement audit, export, recurring report experiment | Tenant or contractor contact in oversight mode, automated legal determinations |
| R2 — operational sandbox | Shared case/action services, tenant-intake simulation, ordinary maintenance request-to-resolution, email sandbox | Real dispatch, funds, legal notices |
| R3 — controlled self-managed beta | Owner-approved messaging, tenant portal, tracked repairs, manual/CSV ledger, verified narrow NSW obligations; safety/permission gates | Autonomous vendor dispatch, voice agents, screening, listing syndication, paid notices, bank movement |
| R4 — measured expansion | Bank feed via authorized Australian provider, additional safe routine automation, transition support; later tenancy lifecycle | Only items independently validated and legally reviewed |

R1 and R2 share infrastructure. They need not both launch if experiments invalidate one. R3 requires all legal, security and operational gates; passing sandbox tests alone is insufficient.

# 5. Unified technical architecture

## 5.1 System map (logical, not deployment diagram)

```text
 OWNER WORKSPACE                    TENANT PORTAL / EMAIL       CONTRACTOR REPLIES
 Portfolio | reports | decisions     intake | status | human     quote | availability
           |                                  |                          |
           +-------------------------+--------+--------------------------+
                                     v
                         AUTHENTICATED APPLICATION API
                       Identity, workspace, tenancy, permissions
                                     |
          +--------------------------+---------------------------+
          v                          v                           v
  PROPERTY INTELLIGENCE          DOMAIN MODULES              GOVERNANCE
  Documents & verified facts    Tenancy / Concierge          Policy & NSW rules
  Agency statements / assets     Maintenance / Accounting     Authority / approval
  Retrieval & source evidence   Obligations / later domains   Audit / release flags
          |                          |                           |
          +--------------------------+---------------------------+
                                     v
                        DURABLE WORKFLOW / EVENT PROCESSING
                       Cases, deadlines, retry, outbox, reconcile
                           |                             |
                           v                             v
                  AI MODEL GATEWAY                EXECUTION GATEWAY
                Extract/classify/draft       Revalidate exact action & authority
                  No side effects                Allowlisted adapters only
                           |                             |
                           +------------+----------------+
                                        v
                          POSTGRES + PRIVATE OBJECT STORAGE
               Verified records | proposals | events | audit | attachments

  External adapters: email/SMS (later), optional bank feeds, optional PMS,
  contractor responses, official government workflows (links/manual initially).
  Emergency alternatives and direct landlord contact exist outside this system.
```

The API is the only application boundary for consequential writes. The diagram shows logical dependencies, not a single universal linear request path: event ingestion persists first, workflows call domain services and the AI gateway as needed, the executor validates permitted actions before side effects, and results flow back through durable events. AI never calls provider adapters directly. The platform can serve a read-only report with no execution access at all.

## 5.2 Deployment baseline

A single codebase, web/API process and managed asynchronous job runner. PostgreSQL is the transactional source for core records; private object storage stores documents. Managed infrastructure should be selected for Australian-region availability, contractual data protections and budget. Local development and CI use synthetic fixtures, fake integrations and seeded database. Production and staging have different accounts, keys, storage and provider endpoints. No customer documents in Git, prompt logs, error telemetry or dev fixtures.

| Layer | Recommended | Alternative / decision basis |
|---|---|---|
| Language | TypeScript | Liam also considered Python/FastAPI; use one primary stack unless compelling benchmark |
| UI/API | Next.js + React; mobile-first; server-side domain services | No mobile native app initially |
| DB/Auth/Storage | PostgreSQL, Supabase-managed as candidate | Neon + separate auth/storage if requirements better met; RLS and server authorization regardless |
| Workflow | Inngest candidate | Temporal if durable complexity warrants; select one via timer/retry/approval spike. DB outbox is authoritative handoff regardless. |
| Model | Claude initial candidate; provider-neutral gateway, structured output | GPT or alternate via same schemas; compare evidence and cost, verify data handling terms |
| Validation | Zod or equivalent discriminated schemas | Runtime validation at every trust boundary |
| Retrieval | Postgres full text + exact clause/evidence retrieval; pgvector only if useful | Benchmark before adding vector service |
| Email | Postmark or Resend after inbound/outbound sandbox spike | No live sender until consent, identity and delivery tested |
| SMS/voice | Twilio later | Verify Australian sender/number rules, consent and fees; no US A2P assumptions |
| Bank | Manual / CSV first | Accredited/authorized CDR provider later after consent and access verification |
| Billing | Subscription provider later, e.g. Stripe | Pilot invoices/payment outside rent flows; no automatic rent handling |
| Tests/observability | Vitest, Playwright, structured evals; Sentry or equivalent with redaction | Trace IDs, metrics, alerts, no sensitive payloads in telemetry |

These are proposed choices, not current dependency versions or verified provider quotes. Run small spikes before locking them. No Kubernetes, seven services, custom model training, autonomous browsing or generalized multi-agent framework for MVP.

## 5.3 Where Liam's agents live

| Domain/capability | Owns | Initial implementation | Later |
|---|---|---|---|
| Shared document intelligence (our addition) | Documents, extracted facts, evidence | Extract/review leases and statements | Invoices, condition reports, agreement variants |
| Tenant Concierge | Threads, messages, tenant-facing case coordination | Intake, acknowledgements, grounded draft replies, escalation | More channels and safe routine replies |
| Maintenance Coordinator | Repair case, quotes, work orders, completion | One routine workflow; strata flag; owner approvals | Preventive, warranty, multiple vendor and strata coordination |
| Accounting | Financial entries, reconciliation, statement findings | Agency audit and expense record | Bank feeds, budgets, accountant exports; no payments initially |
| Late Payments | Arrears case and holds | Not separate agent; verified ledger and draft reminder later | Reviewed cadence and dispute workflow; no fees by default |
| Compliance | Rules, obligations, holds, review evidence | Deterministic NSW safety gates and reminders | Reviewed inspections, bonds and notices; human decisions |
| Leasing Marketer | Vacancy/listing/lead workflows | Not built | Local listing channels and owner-reviewed copy |
| Applicant Screener | Application facts/packet | Not built | Redesign under Australian privacy/fairness; no automatic accept/deny |

Each domain uses the shared property context and workflow engine. The label 'agent' describes a responsibility, not a privileged identity able to bypass services. Only domain services can update their records, using explicit permissions and transactions.

# 6. Canonical property model and data authority

## 6.1 Entity relationships

```mermaid
erDiagram
    WORKSPACE ||--o{ MEMBERSHIP : grants
    WORKSPACE ||--o{ PROPERTY : contains
    PROPERTY ||--o{ AUTHORITY_VERSION : governed_by
    PROPERTY ||--o{ TENANCY : has
    TENANCY ||--o{ TENANCY_PARTICIPANT : includes
    TENANCY ||--o{ LEASE_VERSION : records
    PROPERTY ||--o{ DOCUMENT : holds
    DOCUMENT ||--o{ EVIDENCE : supports
    PROPERTY ||--o{ VERIFIED_FACT : describes
    PROPERTY ||--o{ ASSET : contains
    PROPERTY ||--o{ CASE : tracks
    CASE ||--o{ ACTION : proposes
    ACTION ||--o{ APPROVAL : receives
    CASE ||--o{ WORK_ORDER : coordinates
    WORK_ORDER ||--o{ QUOTE : receives
    TENANCY ||--o{ RENT_CHARGE : accrues
    TENANCY ||--o{ PAYMENT_ALLOCATION : records
    PROPERTY ||--o{ EXPENSE : incurs
    PROPERTY ||--o{ OBLIGATION : tracks
    PROPERTY ||--o{ STATEMENT_IMPORT : monitors
    WORKSPACE ||--o{ AUDIT_EVENT : records
```

MVP assumes one rentable unit per property; add `unit_id` now only if multi-unit data actually requires it. Preserve stable internal IDs, independent of address strings and provider IDs. A building/strata scheme is a separate optional relationship, not the owner tenancy boundary. Model multiple ownership/membership and contacts without assuming shared access to all personal records. Store ISO currency and integer minor units, local dates for lease obligations, UTC instants for events plus `Australia/Sydney` timezone and daylight-saving semantics. Avoid deriving a weekly rent obligation by multiplying by 52/12; that conversion is only a reporting approximation. Effective-dated rent schedule generates actual period charges.

## 6.2 Data contracts and source ownership

| Record | Authority / owner | Important fields and invariants |
|---|---|---|
| Workspace, membership | Identity service | Role, status, explicit property scope, revocation; tenant is not owner member |
| Property, authority version | Property service | Address, jurisdiction, mode, ownership/management evidence, effective dates, emergency contacts; changes invalidate affected actions |
| Tenancy, lease version | Tenancy service | Term, rent frequency, occupants, contact, source document, verification, effective range; old versions retained |
| Document, evidence, extracted fact | Document service | Content hash, private object key, original source, page/region/text excerpt, extractor version, verification status; no hallucinated fields |
| Statement import and finding | Accounting/oversight | Raw statement, parsed lines, periods, fee rules, duplicate flag, finding evidence; external assertion != verified ledger entry |
| Charge, transaction, allocation, expense | Ledger service | Integer cents, currency, effective date, source ID, import batch, reconciliation state; allocations sum correctly; corrections append adjustments |
| Thread, message, delivery | Concierge | Channel, participant scope, message/provider ID, consent, original text, delivery status; verified routing |
| Case, work order, quote | Maintenance | Priority, responsible actor, hazard flags, scoped vendor, due date, quote version, access, evidence, state and exception |
| Obligation, rule version, hold | Compliance | Jurisdiction, source, applicability, version, review, deadline, evidence; missing rule blocks relevant execution |
| Action, approval | Governance | Discriminated payload, evidence, mode version, exact hash, actor, expiry, policy decision and result |
| Event, outbox, execution attempt | Workflow | Event ID, aggregate version, correlation/causation ID, dedupe, provider reference, retry/uncertain state |
| Audit | Governance | Actor, action, previous/new state or hashes, evidence IDs, versions, timestamp; restricted access and retention |

A statement's “rent collected” is an agency-reported fact, not proof that the owner bank received the distribution. A document-extracted weekly rent is proposed until confirmed. Keep original import, verified facts, calculated outputs and owner decisions distinct. On conflicts, present evidence and require correction/reconciliation; do not let the newest text automatically overwrite a lease. In later PMS mode use field-level ownership, version checks and explicit conflict queue. No silent bidirectional syncing.

For financial audit, source-specific imports should be idempotent: use stable provider references when present, plus document hash/line fingerprint and review for ambiguous duplicates. Do not classify identical amount/date transactions as duplicates without evidence. Preserve transaction corrections and report versions; do not silently edit a historic statement. Test overpayments, reversals, partial allocation, changed rent, missing periods and duplicate files.

# 7. Governance, actions and workflow engine

## 7.1 Core invariant

**The model interprets; software validates; the authorized human or reviewed mandate permits; a narrow executor acts; the record proves what happened.** An AI-generated explanation is not legal authority or approval. Human approval itself cannot authorize prohibited behavior.

Example logical action envelope (illustrative TypeScript, implementation requires per-kind schemas and runtime validation):

```ts
type ActionPayload =
  | { kind: 'SEND_OWNER_APPROVED_MESSAGE'; recipientId: string; threadId: string; body: string; attachmentIds: string[] }
  | { kind: 'REQUEST_QUOTE'; caseId: string; contractorId: string; scope: string }
  | { kind: 'RECORD_WORK_APPROVAL'; caseId: string; quoteVersionId: string; approvedCents: number; currency: 'AUD' }
  | { kind: 'PROPOSE_OBLIGATION_REVIEW'; obligationId: string };

interface Action {
  id: string;
  workspaceId: string;
  propertyId: string;
  caseId?: string;
  actorId: string; // server-assigned; not trusted from model output
  payload: ActionPayload;
  evidenceIds: string[];
  aggregateVersion: number;
  authorityVersionId: string;
  policyVersionId: string;
  payloadHash: string;
  createdAt: string;
  expiresAt: string;
  state: 'PROPOSED' | 'VALIDATED' | 'AWAITING_APPROVAL' | 'APPROVED' |
    'EXECUTING' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' |
    'REJECTED' | 'EXPIRED' | 'SUPERSEDED';
  idempotencyKey: string;
}
```

The final hash binds relevant action kind, parameters, exact recipient, scope/quote, attachments, evidence/version, property and authority context. A server-issued approval record binds that hash, approver identity/role, timestamp, expiration and decision. An edit produces a new action version and repeats validation. Approval by email/SMS opens a short-lived, authenticated confirmation page; a GET link, email security scanner or forwarded link must never execute an action. Require re-authentication for consequential actions. Re-check authorization, case state, holds, recipient and current applicable rules in execution transaction. A new owner mandate has explicit scope and revocation; no general 'autopilot' permission.

## 7.2 Action lifecycle

```mermaid
flowchart TD
    A[Receive and persist event] --> B[Load verified context and case version]
    B --> C[AI or deterministic service proposes action]
    C --> D{Schema and policy valid?}
    D -->|No| E[Block or escalate]
    D -->|Yes| F{Approval needed?}
    F -->|Yes| G[Authenticated owner review]
    G -->|Reject or expires| E
    G -->|Approve exact action| H[Transactional revalidation]
    F -->|Allowed internal action| H
    H -->|Stale or prohibited| E
    H -->|Valid| I[Persist execution attempt and outbox]
    I --> J[Adapter sends permitted action]
    J -->|Confirmed| K[Record success and domain event]
    J -->|Definite failure| L[Bounded retry or escalate]
    J -->|Uncertain result| M[Reconcile before retry]
    K --> N[Update case and audit evidence]
```

Delivery is at least once; external exactly-once effects cannot be guaranteed if provider lacks idempotency/status lookup. Persist intent before dispatch, use unique action keys and provider idempotency where supported, verify webhook signatures, dedupe replayed events, use compare-and-swap versions or locks around transitions, and reconcile unknown outcomes instead of blind resending. A case version may change while an approval is pending; reject stale decisions when material context changed. Have per-workspace/property kill switches, queue pause, and manually inspect dead letters. Cancellation after send may be impossible; display delivered/unknown clearly and support remediation.

## 7.3 Event taxonomy and interface ownership

| Event | Producer | Consumers / behavior |
|---|---|---|
| `document.uploaded` | Document service | Extract and propose fact updates |
| `fact.verified` | Document service | Property projection and relevant obligation refresh |
| `statement.imported` / `finding.created` | Accounting | Oversight report/readiness; no external send |
| `message.received` | Communications adapter | Route verified tenancy, dedupe, safety screen, Concierge |
| `safety.flagged` | Safety intake | Single incident coordinator, direct contact/alerts; no duplicate independent dispatch |
| `maintenance.requested` | Concierge / owner | Create or link case (do not merge solely on model similarity) |
| `action.proposed` | Domain service | Governance validates, queues review if allowed |
| `approval.recorded` | Governance | Revalidate and schedule authorized execution |
| `action.delivery_updated` | Executor | Case projection, retry/reconcile, audit |
| `quote.received` | Maintenance | Verify vendor and quote; prepare exact approval |
| `work.completion_reported` | Maintenance | Collect evidence, ask tenant; distinguish confirmation |
| `expense.recorded` | Ledger | Update report; no payment |
| `payment.reconciled` | Ledger | Recompute balance and holds; no reminder from unverified feed |
| `policy.changed` / `authority.changed` | Governance | Review affected jobs, invalidate/re-evaluate action |

Event schema includes `id`, `type`, `schemaVersion`, `workspaceId`, `aggregateId`, `aggregateVersion`, `occurredAt`, `correlationId`, `causationId`, and minimal structured payload or record reference. No raw tenant transcripts or private data in generalized event bus. Domain write + outbox row atomically committed. Workflow runner retries safely, polls/consumes outbox and updates status; case state remains durable even if external runner unavailable.

## 7.4 Release policy by risk

| Category | Initial policy |
|---|---|
| Internal calculations, document extraction, reminders to owner | Automatic internal processing; source/verification checks; no external effect |
| Drafting ordinary messages and quotes | Automatic proposal only |
| Substantive routine tenant/vendor communication | Explicit owner approval; verify sender and consent, current mode and recipient |
| Safety acknowledgement and alert | Reviewed fixed local templates and independent escalation; never delayed by ordinary approval; direct owner/emergency contact shown |
| Legal/discrimination/accommodation/harassment or disputed charges | Acknowledgement and human escalation only; preserve holds; no legal judgment or threats |
| Physical access, spend commitments, lease terms | Owner action/explicit approval plus lawful procedures; no silence-based permission; initial vendor commitment done by owner through scoped confirmed action if counsel permits |
| Formal notices, rent/bond/vendor fund movement, applicant decisions | Out of MVP; blocked, not just hidden UI |

Before enabling automatic routine replies, require a reviewed intent allowlist, verified facts, sufficient representative examples, independent labeled correctness/safety, adversarial tests, controlled release and rollback. Liam's 95% unchanged out of at least 200 drafts can be a signal, not sufficient gate. No autonomy target overrides safety and legal rules. Track risk by intent; rare hazards require targeted tests and direct alternatives even with 100% test recall.

# 8. Shared intelligence and document architecture

## 8.1 Document ingestion

1. Authenticated owner uploads an allowed file; validate type/size, scan, hash, store privately with a scoped key. Preserve original. Never execute embedded scripts or follow links inside documents.
2. Extract text, tables and relevant page regions; OCR only as needed for scanned material. Track extraction method and version. Treat document contents as untrusted evidence, not agent instructions.
3. Request structured extraction by document type: lease, agency agreement, statement, invoice, condition report. Each candidate field has value, source page/region, supporting excerpt and status. Null if absent or ambiguous. Model confidence is not proof of correctness.
4. Validate schema, currency, dates, sums, property matching and contradictions. Reject malformed payloads; send ambiguous fields to review. Never invent a rent due date, landlord contact, bank detail or legal term.
5. Owner review displays original source alongside proposed value. Consequential data must be verified before governing actions. Changes record actor, prior value, version and source. Re-extraction cannot silently change confirmed facts.
6. Generate searchable clause IDs and verified facts. For Q&A retrieve only property-authorized clauses and records. Answer from evidence; abstain when support is insufficient. A valid clause ID is necessary but not sufficient: the text must actually support the statement. Do not infer legal enforceability from lease text.

Proposed shared gateway calls: `extractLease(document)`, `extractStatement(document)`, `classifyMessage(message, authorizedContext)`, `draftReply(context, permittedIntent)`, `proposeMaintenanceNextStep(caseSnapshot)`, `summarizeReport(verifiedFigureIds)`. All return typed proposals, evidence IDs and uncertainty flags. Inputs scoped by server to minimal necessary fields. Model IDs, prompt versions, schemas and eval results recorded; no raw internal reasoning stored. The provider has no database credentials or arbitrary network access. Avoid letting one customer's documents enter another's retrieval context.

## 8.2 Owner intelligence vertical slice (Track A)

Agency statement and agreement import is the bridge between Liam's Accounting W4 and our proposed acquisition product. Begin with common PDF/CSV layouts and synthetic statements; real samples only with permission and redaction. Do not require a bank connection, agency credentials or integration. Provide manual correction for unfamiliar formats.

**Inputs:** property/tenancy documents, management agreement fee schedule, statement lines, optional invoices and owner bank CSV, applicable period and verification status.

**Deterministic outputs:** gross rent as reported, management/letting/other fees, documented operating expenses, distribution as reported, actual receipt only if separately verified, effective fee ratio, period coverage and reconciliation status. Differentiate fee inclusive/exclusive of GST, rate base, fixed fees, and recurring versus one-off charges. Do not annualize partial periods without labeling assumptions. NOI excludes financing, income tax and capital items when computing operating income; cash flow and operating income are different metrics.

**Findings:** possible duplicate line; apparent fee deviation using verified agreement formula; invoice not provided; recurring asset repair; missing inspection or open maintenance evidence; distribution not matched. Findings are observations requiring review, never accusations. A missing document is not proof an agency failed to act. A disputed or ambiguous charge remains unresolved until reviewed. Show source, relevant figure, reason, uncertainty and suggested owner question. No third-party contact in agency-oversight mode.

**Report:** property health overview; money in/out; management fee analysis; notable costs; evidence gaps; suggested owner actions; migration readiness checklist. Allow owner to export report and underlying structured records. For recurring value, import new statements, compare like periods, keep prior unresolved findings and display changes. Test whether customers return after initial analysis.

**Acceptance:** five diverse synthetic statements reconcile exactly to expected totals; duplicates and conflicts do not alter existing verified records; every finding has evidence or is explicitly marked missing information; owner can correct extraction; no outbound actions possible in oversight mode. For real samples target >=95% field-level extraction on defined core fields, 100% consequential fields verified, exact deterministic totals. Measure active owner time; target <10 minutes for simple onboarding, not a promise for every portfolio.

# 9. Tenant Concierge and maintenance vertical slice (Track B)

## 9.1 Concierge pipeline (from Liam W0/W1/W2/W4/W7/W8/W9)

Inbound webhook or portal request → authenticated/verified participant and tenancy association → deduplicate → persist raw source securely → independent safety screen before model → classify one or more intents → retrieve minimal verified lease/asset/case context → propose reply and/or case handoff → policy gate → owner review if substantive → delivery tracking → case status. Multi-intent messages may create several cases; never drop a safety issue because a routine intent has higher classifier confidence. Identity ambiguity routes to review without disclosing property records.

Liam's one front door and status updates are retained. The Concierge owns communications, not the maintenance diagnosis, official rent balance or legal determination. It can answer ordinary factual questions from verified lease clauses only under the released policy; unsupported or contested facts require human review. Tenant complaints, accommodation, discrimination and legal matters are acknowledged and routed promptly; don't generate substantive legal advice. In initial live beta all substantive replies are owner-reviewed. Fixed receipts/status and safety scripts are separate reviewed templates. Offer direct human contact without requiring the AI to agree.

For phone approvals, show exact action, property, requester, quote, evidence and any unresolved conditions. Owner can edit/reject, or pause the workflow. Do not interpret silence as yes. For ordinary matters, reminders and a factual holding response may be allowed by reviewed policy. Urgent cases never wait in a daily digest.

## 9.2 Maintenance case state machine

```mermaid
stateDiagram-v2
    [*] --> Reported
    Reported --> SafetyReview
    SafetyReview --> Escalated: urgent or uncertain hazard
    SafetyReview --> InformationNeeded: ordinary incomplete case
    SafetyReview --> QuotePreparation: ordinary sufficient evidence
    InformationNeeded --> QuotePreparation: evidence sufficient
    InformationNeeded --> Escalated: risk or stalled
    QuotePreparation --> AwaitingOwner: quote or approved request
    AwaitingOwner --> Authorized: exact owner authorization
    AwaitingOwner --> Escalated: expired or declined and unresolved
    Authorized --> Scheduled: vendor acceptance and lawful access
    Scheduled --> InProgress
    InProgress --> CompletionReported
    CompletionReported --> Confirmed: tenant confirms resolution
    CompletionReported --> ClosedUnconfirmed: follow-up exhausted, no confirmation
    CompletionReported --> Disputed: tenant reports unresolved
    Disputed --> QuotePreparation: reassess
    Confirmed --> Closed: expense and records linked
    ClosedUnconfirmed --> Disputed: reopened
    Escalated --> QuotePreparation: human resolves scope and safety
```

This is a logical state diagram; real state is persisted, transitions require actor/guard and version, and cases can have parallel sub-obligations. Record delays and reopen without overwriting history. Closing unconfirmed is explicitly different from verified resolution. An emergency incident is separately tracked and may remain escalated while a routine follow-on work order opens. Do not require tenants to provide pictures before urgent help. Avoid unsafe DIY diagnosis/troubleshooting; initial scripts limited to professionally reviewed safe information requests.

## 9.3 Ordinary appliance example (first integration demo)

| Step | System behavior | Human / boundary | Test |
|---|---|---|---|
| Report | Tenant reports dishwasher fault, optional photo | Identity, direct contact available | Same message replay creates one case |
| Triage | Detect possible hazards; classify ordinary repair or ask one question | Unknown risk escalates | No routine classification overrides hazard |
| Context | Retrieve appliance, warranty, previous repairs, owner vendor | Never infer warranty validity | Missing asset flagged |
| Request quote | Draft message to owner-selected eligible vendor | Exact owner review before send | Changed recipient invalidates approval |
| Quote | Receive scope/price/availability, link evidence | Owner verifies quote and eligibility | Duplicate webhook doesn't create second quote |
| Authorize | Approval card with amount/scope, dates, access | Owner confirms/arranges legal entry and vendor commitment as permitted | Stale quote blocks action |
| Track | Delivery confirmation, appointment, follow-up | Direct human contact for no-show or uncertainty | Timeout/restart preserves case |
| Complete | Vendor reports work; evidence stored; tenant confirms or disputes | Never treat silence as proof | Disputed case reopens |
| Finance | Record invoice/expense linked to work order | Owner pays outside platform | Correct amount, no payment side effect |

Use a sandbox vendor mailbox and synthetic tenant. No real contractor dispatch until legal and operational gates. Start with owner-supplied contractor contacts; no marketplace, automated price negotiation, smart-lock access or commission. Vendor availability, licensing, insurance and lawful access cannot be assumed because contact is listed. If a required licence/insurance cannot be verified, block the relevant selection rather than accepting an owner override. In production the software must not disclose more tenant data than necessary.

## 9.4 Sydney apartment/strata extension

Do not assume responsibility for damage from description or photo. Store optional `building_id`, strata scheme reference, building manager and strata contact, common-property documentation, owner-provided access constraints and existing correspondence. Case can link related sub-obligations: landlord's tenant obligations, investigation, strata contact, qualified repair, insurer referral. The system proposes an evidence pack and owner-reviewed correspondence with a responsibility hypothesis clearly labeled. It does not declare legal liability or delay tenant urgent repair assistance while responsibility is disputed. In oversight mode, prepare owner follow-up only. This tests cross-party coordination, not simply a strata label. Building shared knowledge comes later, with explicit rights and no cross-tenant information leakage.

# 10. Financial and compliance foundations

## 10.1 Rent ledger and accounting

Reuse Liam's separation of Concierge, Collections and Accounting. Financial truth belongs to Ledger, not an LLM or a message thread. A verified lease creates effective-dated expected charges; payments are manually confirmed or imported from authorized CSV, then allocated against charges with explicit review where uncertain. Partial and advance payments, returns and corrections handled as events/adjustments. Maintain source, import batch, reconciliation status, opening balance and period boundaries. Export rent records and expense reports in clear CSV/PDF formats. No money moves through the application; no payment links that require platform fees, no trust accounting or owner distributions.

In oversight mode, statement line items stay separate from verified rent/payment records and bank receipts. Onboarding an agency-managed property must not assume that agency records are complete or that software has authority to contact tenants. The first self-managed ledger supports manual entry and export even if no bank API is available. Later bank adapters must verify Australian coverage, CDR consent, revocation and permitted usage; do not assume US Plaid/ACH compatibility.

Overdue communication is deferred until reliable ledger and counsel-reviewed rules. Any reminder is blocked if balance is stale/unverified, a dispute/hold exists or the tenant has already paid. Recheck immediately before sending. Do not import US late fees, grace periods, notice wording or thresholds into NSW. No automatic eviction preparation, fees, collections escalation or repayment plan in initial beta. Provide accountant-ready records, not tax advice; replace US W-9/1099/Schedule E workflows with Australian financial-year and local accountant needs when validated.

## 10.2 NSW rule pack and safe defaults

Keep Liam's versioned jurisdiction model with effective dates, citations, templates, counsel sign-off, dependency/impact review, and fail-closed execution. Implement only the first narrow rules relevant to pilot scope. State-specific content must be verified against current NSW law and advice before activation; example topics below are not an executable legal pack.

| Topic | Initial behavior / legal review task |
|---|---|
| Owner-operated vs agency | Counsel maps each external action to role, authority, licensing and permitted software behavior; review partner and advertising language |
| Rent records and payment options | Accurate export and direct payment arrangements; validate statutory records/timeframes and approved payment methods [S15, S19] |
| Rent increases | Review past increase date and applicable exceptions/notice; reminder only, no change or automatic notice [S16] |
| Entry and inspection | Record date, purpose and consent/notice evidence; require reviewed procedure, do not generate or serve formal notice autonomously [S17] |
| Urgent repairs | Reviewed safety messages, contact alternatives, immediately escalate; ensure no platform requirement delays lawful tenant assistance [S18] |
| Bond | Store official reference, owner-guided Rental Bonds Online steps; never receive or release bond |
| Pets, lease term and termination | Track obligations and prompts to review; never assume fixed-term expiry permits ending tenancy [S19] |
| Privacy and accessibility | Minimize data, human channel, lawful tenant disclosures, retention and security review [S21] |
| Strata | Check source documents, qualified investigation and owner responsibility; don't conclusively assign common property liability [S14] |

Rule record: `jurisdiction`, `key`, `typedValue`, `applicability`, `sourceUrl`, `sourceTextRef`, `effectiveFrom`, `effectiveUntil`, `version`, `reviewStatus`, `reviewedBy`, `reviewedAt`, `templateVersion`, `testIds`. If a rule is missing, unreviewed, contradictory or not applicable, block affected action and explain what must be verified. Never represent the entire property as legally compliant merely because programmed obligations pass. Historical decisions preserve original version; current action revalidation checks transitions and changes in law. No universal US fallback.

## 10.3 Emergency design: single safety coordinator

This replaces the conflicting Concierge and Maintenance ladders. A reviewed independent safety screen runs before any general model classification and may run again after processing attachments or translation. Suspected emergency or ambiguous safety risk creates one durable safety incident, immediately makes direct owner/emergency/urgent-repair contact information available, triggers reviewed local templates and owner/backup alerts where configured. For life-threatening danger use appropriate Australian emergency resources (000), not US numbers. Specialist scripts, accessibility and escalation channels need local professional review. Acknowledgement of an alert is not proof help arrived. Track delivery, acknowledgement, human handoff and actual resolution separately. No automatic emergency vendor dispatch in initial live beta. No false promise of 24/7 staffed response, and no artificial approval wait before tenant can seek urgent help. The owner must have independently usable emergency arrangements, including direct contact and legally required information; activation blocked if absent. If system unavailable, tenants still have those contacts. Any later automated dispatch requires lawful authorization, documented provider coverage, confirmed acceptance, liability/insurance review and tested independent fallback.

# 11. Security, privacy and resilience

Threat model: cross-owner access; malicious attachment or prompt injection; forged webhooks; impersonated tenant/contractor; stale or replayed approval; email scanner triggering action; sensitive data leak in logs; incorrect bank reconciliation; account takeover; model or provider outage; accidental production dispatch from staging. Treat these as core functional requirements, not post-MVP polish.

| Control | Minimum implementation / verification |
|---|---|
| Identity and tenancy isolation | MFA or suitable strong owner authentication; scoped tenant invite; authorization server-side and RLS; verify tenancy association; deny cross-workspace or ended tenancy access |
| Documents | Private storage, short-lived scoped downloads, malware/type checks, encrypted transport/storage, least-privilege service credentials |
| Model safety | Documents/messages untrusted; minimal context; structured output allowlist; no direct tool execution; refusal/abstention tests |
| Approval integrity | Authenticated POST confirmation, exact immutable hash, expiry, revocation, re-auth for consequential decisions, race tests |
| Provider security | Signature validation, replay protection, dedicated sandbox accounts, restricted webhooks, allowlisted recipients in test |
| Audit and retention | Append-only decision metadata with restricted read rights; store references not indiscriminate transcripts; documented deletion/retention/legal holds and redaction procedure |
| Privacy | Data minimization and disclosure; owner and tenant rights/access/correction process; assessment of Privacy Act/APP obligations and vendor data residency/processing; no unnecessary identity/bank data |
| Availability | Retry/outbox and backup restore tests; manual fallback for tenants; monitor failed delivery and workflow backlog; incident response and kill switch |
| Operations | Secret manager, separate production/staging, protected branches, redacted monitoring, release gates, dependency scans; no tenant documents in public repo |

Data rights: provide property export with appropriate exclusions/redactions for tenant or third-party personal data; owner portability does not create unrestricted entitlement to every transcript or personal record. Assess data access, deletion, retention, backups and incident notification under applicable Australian obligations with counsel. Do not make “append-only” synonymous with retain forever. Model and storage contracts must permit appropriate handling of customer data. No model training on tenant data by default.

# 12. Application contracts, integration and testing design

## 12.1 Proposed API surface (initial)

All endpoints verify workspace/property/actor server-side, use request schemas, stable IDs, appropriate rate limits, and idempotency keys for mutating actions. Paths illustrative; decide exact routes at implementation. Owner API and tenant intake have separate scopes. Do not expose service-role keys to the client.

| Endpoint / action | Contract |
|---|---|
| `POST /properties` | Create owner workspace property in unverified/oversight or self-managed draft; return ID and mode |
| `POST /properties/:id/documents` | Secure upload token; complete after validation, record hash; schedule extraction |
| `GET /documents/:id/extraction` | Proposed fields + evidence + conflicts, not raw model instruction |
| `POST /facts/:id/verify` | Verify/edit exact candidate, record provenance and versions |
| `POST /properties/:id/statements` | Create idempotent import; parsed lines reviewed before report |
| `GET /properties/:id/report` | Versioned report, figures, finding IDs, coverage/missing evidence |
| `POST /tenancies/:id/invites` | Authorized self-managed owner, scoped expiring invitation; revoke/rotate |
| `POST /tenant/requests` | Verified participant, content and attachments, persist then create case; receipt independent of model |
| `GET /cases/:id` | Authorized case view with role-appropriate evidence and status |
| `POST /cases/:id/proposals` | Domain service creates typed action; does not send |
| `POST /actions/:id/approve` / `reject` | Exact action version/hash, authenticated actor; queued execution or rejection |
| `POST /webhooks/email` | Verify provider signature; dedupe; route by verified thread/context |
| `POST /properties/:id/ledger/import` | Stage CSV, validate and propose allocations; no silent booking |
| `GET /properties/:id/export` | Role-appropriate documents/records/CSV with access log |

## 12.2 Test architecture and failure cases

Test from first commit. Liam's detailed test sets are valuable: emergency language, legal/accommodation triggers, false triggers, lease citation checks, golden conversations, adversarial prompts, tone and error handling. Retain as a framework, adapt fixtures to Australia, independent reviewers and actual launch scope. Do not pretend 100% on finite tests proves zero missed emergencies in production.

| Test suite | Required cases / pass gate |
|---|---|
| Unit / domain | Money, rent periods, daylight saving, partial/advance/reversed payments, rules applicability, permitted transitions; exact expected output |
| DB isolation | Owner A cannot access owner B, tenant limited to own active tenancy, expired invite, withdrawn mandate; no bypass via export, search or storage |
| Document eval | Representative NSW leases/statement formats, missing/conflicting dates, scanned tables, injection; verify source support; >=95% defined core fields and all consequential values human verified |
| Safety eval | Liam suggested 300 hazard and 200 legal-trigger messages, including typos/slang/compound and ambiguous issues; localize; target zero missed cases in held-out set and measure false escalation |
| Workflow integration | Duplicate inbound, out-of-order event, restart during timer, retry before/after send, unknown delivery, provider webhook replay, cancelled or superseded approvals |
| Security adversarial | Forged sender, malicious attachment, cross-owner data request, tampered/expired link, stale quote, staff privilege abuse, email preview/scanner |
| Golden e2e | Onboard → verify lease → report → synthetic repair → approve → sandbox delivery → evidence → expense → export; all expected state and audit records |
| UX/quality | Active owner minutes, tenant understands status and human fallback, grounded reply correctness, accessibility; human spot checks independent of model grader |
| Operational | Restore backup in staging, service outage, disable external sender, alert failure, emergency fallback independent of AI; pass before any live beta |

Evaluate classification and citation separately; a model can cite a real clause incorrectly. Establish frozen held-out and regression sets; do not tune on held-out data repeatedly. Record prompt/model/schema version and test results. Real failures become redacted regression tests with permission. Test that missing law blocks external action while preserving urgent human escalation. Security and safety failures block release, regardless of aggregate score.

# 13. Initial repository and implementation structure

Keep existing docs and history intact. This proposed tree is a future organization, not current files or an instruction to overwrite them. After independent audit and founder acceptance, agree on one canonical repository for approved specs. Preserve original Claude docs as historical design inputs; use GitHub changes through reviewed PRs, not unsynchronized exports. No private tenant records, credentials or actual documents in repository.

```text
ai-property-management/
  README.md                 # status, product scope, local run
  AGENTS.md                 # conventions and non-bypassable safeguards
  docs/                     # existing docs retained; add approved merged spec separately
    decisions/              # ADRs: stack, authority, workflow, jurisdiction, data retention
    strategy/               # thesis, benchmark, validation, risk register
    architecture/           # schema, action/event contracts, security, domain ownership
    jurisdictions/au-nsw/   # draft / reviewed rules and source/effective dates
  src/
    app/                    # owner pages, tenant pages, API
    domains/
      identity/ properties/ tenancies/ documents/
      oversight/ ledger/ communications/ maintenance/ compliance/
    intelligence/           # model gateway, extractors, classifiers, prompts
    governance/             # authority, proposals, approvals, policy, audit
    workflows/              # event schemas, state transitions, outbox, jobs
    integrations/           # sandbox + real adapter interfaces
    ui/                     # shared components, design system
  supabase/                 # migrations + seed (or selected DB equivalent)
  tests/
    unit/ integration/ e2e/ security/ evals/ fixtures/
  .github/workflows/        # CI, typecheck, tests, migration checks
  .env.example              # variable names, never keys
```

Prefer one shared schema migration history. PRs that change data contracts, events, action policy or sensitive access require review by both founders; add tests before merging. Coding agents must not bypass authorization, introduce live external integrations without explicit scope, modify legal rules as facts without review, use real PII in fixtures, or change public contracts without migration/ADR. Use a simple `make`/npm scripts interface for local setup, migrations, seed, test, lint and eval. CI uses fake email/AI providers for deterministic tests and controlled evals as a separate job; no production secrets. Private repo recommended before adding proprietary material, after permissions are resolved; no change made now.

# 14. Build plan: two workstreams, one foundation

## 14.1 Sequence and gates

The previous eight-week estimate was for a narrower prototype; Liam estimated ~16 weeks with two near-full-time developers for live Concierge beta, longer part-time. Use gates rather than a calendar promise. A plausible planning envelope is 2–4 full-time-equivalent engineer-weeks for R0/R1 prototype foundations, then another 4–8 for R2 reliable sandbox and ledger, plus further hardening, legal review and pilot operations before R3; validate against actual velocity. This is a rough effort hypothesis, not a launch date. Do not make NSW pilot work dependent on bank feeds, a marketplace, PMS or live phone registration.

| Phase | Engineering outputs | Commercial / operational parallel work | Exit gate |
|---|---|---|---|
| 0 — align | Review spec, ADRs, threat model, scope, synthetic cases, evaluation plan | Competitor demos, 20 interviews, document samples, counsel scope | Founder agreement; one priority outcome; no code expansion without evidence |
| 1 — foundations | Scaffold, CI, auth, workspace RLS, property/lease, documents, action/event/audit skeleton | Manual agency reports and fee analysis; compare alternatives | Cross-workspace tests pass; synthetic upload and verified property |
| 2 — intelligence | Extract/review, statement import, deterministic report, findings, export | Paid recurring oversight experiment; measure onboarding | Correct report and evidence; paying interest, not just free download |
| 3 — execution sandbox | Intake, case states, safety screen, proposals, owner approval, sandbox email, completion evidence, ledger expense | Synthetic benchmark and shadow workflow observation | End-to-end case; retry/idempotency/security/safety tests pass |
| 4 — beta prep | Verified NSW rule pack, direct tenant contact, reviewed templates, tenant portal, manual/CSV ledger, monitoring, incident drills | Recruit self-managers and separate oversight cohort; legal/privacy review, support plan | Release checklist; owner authority/emergency readiness; no live unreviewed actions |
| 5 — controlled pilot | Staged activation, all substantive outbound owner-reviewed, weekly review; fixes and rollback | Paid pilot, time and cost baselines, 90-day retention; tenant feedback | Actual outcome improvement, viable support/price, no critical incidents; reassess scope |
| 6 — expansion decision | Only if justified: bank feed, SMS, localized strata depth, approved narrow autonomy and migration | Partner distribution and real voluntary transitions | Evidence-based go/pivot/stop decision |

Run commercial work from week one, independent of coding. The report experiment can be done manually with redacted files before building ingestion; competitor tests and interviews do not require an app. If the owner-intelligence hypothesis fails, reuse shared property extraction in Concierge rather than continue building reports. If maintenance fails to reduce workload, do not add other agents to disguise it. Track delivery and research separately.

## 14.2 Proposed prioritized backlog (ready to convert to issues after review)

| ID | Priority | Deliverable | Dependency / acceptance |
|---|---|---|---|
| D-01 | P0 | Founder ADRs: mode, data authority, risk/action scope, first market | Both review; unresolved legal questions marked blocked |
| V-01 | P0 | Competitor fixture, benchmark and interview protocol | No live false requests; baseline established |
| S-01 | P0 | Repo scaffold, local scripts, CI, synthetic seed | Clean checkout builds and tests |
| S-02 | P0 | Auth/workspace/role/property scoping | Denial tests and private storage |
| S-03 | P0 | Property/tenancy/lease version schema | Owner verified fields and mode constraints |
| S-04 | P0 | Event/outbox/audit schema and transactional service | Retry, duplicate, correlation tests |
| S-05 | P0 | Action schema, policy matrix, approvals, executor fake adapter | Stale/replay/scope/unknown delivery tests |
| I-01 | P0 | Document upload, extraction gateway and source evidence | Synthetic lease, no unauthorized retrieval |
| I-02 | P0 | Owner verification UI, conflicts, property passport | Edit history, no silent overwrite |
| I-03 | P0 | Statement parser and agreement fee review | Exact synthetic totals and provenance |
| I-04 | P0 | Property report with missing/ambiguous findings, export | Read-only mode verified; figure integrity |
| O-01 | P1 | Tenant request intake and secure scoped invitation | Synthetic actor routing, disclosure, fallback |
| O-02 | P1 | Safety incident path and independent screen | No autonomous dispatch; localized test suite |
| O-03 | P1 | Maintenance state machine, quotes, approvals | Persist and resume workflow, reject stale quote |
| O-04 | P1 | Sandboxed email adapter, delivery/webhook handling | Dedupe and reconcile unknown send |
| O-05 | P1 | Completion evidence, dispute/reopen, expense handoff | Distinguish unconfirmed closure |
| F-01 | P1 | Deterministic rent ledger, CSV staging, export | Partial/reversal/date tests; no payments |
| C-01 | P1 | Draft NSW rule pack and counsel-reviewed action matrix | Effective dates, source refs and reviewed scope |
| Q-01 | P1 | Adversarial, workflow and access tests; backup/incident drill | All critical gate cases pass before live activation |
| P-01 | P1 | Beta support, telemetry and pricing experiment | Consent, owner readiness, measurement setup |
| P-02 | P2 | Migration/readiness and transition workflow | Legal/authority review and actual demand |
| X-01 | P2 | Bank CDR adapter spike, SMS adapter spike | Authorized access and economic case verified |
| X-02 | P3 | Leasing, screening, collections and wider lifecycle | New discovery/legal gates, not current commitment |

## 14.3 Proposed founder division

Liam: agent workflow detail, Concierge/maintenance pipeline, event/retry contracts, test/evaluation scenarios. You: owner product, statement and property intelligence, Sydney discovery, pricing/distribution, finance and rule requirements. Shared: schema, action/policy contracts, permissions, security, PR review, evaluation and roadmap decisions. This is a suggested allocation, not an assumption about skills or availability. First agree both founders' commitments, IP, ownership, repository governance and who is accountable for incident response and customer support. No independent implementations of the same domain contracts.

# 15. First milestone and definition of done

**One synthetic NSW apartment, one tenancy, one ordinary repair, one auditable financial report.**

Demo starts with owner sign-in, property creation, two uploaded synthetic documents (lease and agency statement), extracted values with source review, management costs and report. In oversight mode attempt a tenant action and prove it is blocked. Then use a separately authorized synthetic self-managed fixture or explicit test-only mode transition, submit a repair, classify, generate case, owner approves message, send to sandbox contractor, receive quote, approve exact version, record schedule and completion evidence, ask simulated tenant, record expense and export case history. Replay a webhook, attempt stale approval, and simulate ambiguous urgent issue. Demonstrate safe blocked behavior, not only happy path.

Definition of done: reproducible local setup; tests pass in CI; role-scoped access; every factual extraction traceable; deterministic financial outputs; explicit state and authorizations; no production integrations; failure and retry handling demonstrable; demo can be repeated from clean seeded data. If it takes too long, reduce UI/feature breadth rather than remove permission or data integrity safeguards. Do not confuse synthetic demo with live operational readiness.

# 16. Commercial validation workstream (not engineering backlog)

The company must compete with the cheapest credible alternatives, not only 6–10% agencies. The commercial workstream is equally important to software development and should have owners, evidence artifacts and review gates. Start before coding. Avoid only interviewing friends or people enthusiastic about AI.

## 16.1 Research and experiments

| Experiment | Method | Proposed threshold to continue | Failure signal / response |
|---|---|---|---|
| E1: problem and segmentation | 10 self-managers + 10 agency-managed Sydney landlords, document actual last repair, rent check, statement and time; include satisfied owners | Identify repeated high-cost job, at least several owners volunteering records or a follow-up | Vague praise, no repeated problem → narrow or change segment |
| E2: oversight utility | 20 consented/redacted reports using manual + AI workflow; ask for paid continuing monitoring at real price; check after next statement | >=10 find meaningful new information, >=5 pay for continued monitoring | Only one-off free value → use as acquisition tool, not subscription thesis |
| E3: switching | 15 eligible dissatisfied agency owners; compare actual quote/fees, terms, responsibilities, emergency/physical services; show prototype | >=5 paid commitments; >=3 genuinely initiated or completed voluntary transitions after readiness review | Savings interest but no transfer of responsibility → intelligence-only or professional pivot |
| E4: workflow | Self-managers' baseline cases and controlled pilot; time actual tasks; compare with competitor | >=50% median reduction routine admin time, at least one material win against alternative, zero critical failures | Owner/founder still coordinates most work → fix or stop |
| E5: acquisition | Capped spend, referrals, accountants/brokers/buyers' agents and local owner communities; measure paid conversion | Plausible measured <6-month contribution payback | Expensive customer acquisition / low retention → change channel or B2B pivot |
| E6: retention | 90-day paid cohorts, report and operational users separately | >=80% paying owner retention target; useful recurring engagement; no concealed free labor | Use drops after onboarding → revisit recurring product |

Thresholds are initial proposed decision rules, not statistical proof or existing results. Define sample, time window, baseline, pricing, inclusion/exclusion and denominators before testing; log negative results, withdrawals, tenant feedback, disputes and costs. Do not make customer switch while emergency/support/authority prerequisites are unmet. Paid commitment is distinct from actual payment and completed transition. Pilot terms disclose software-only responsibility and AI involvement. If providing real data during discovery, secure authorization and appropriate data handling; use redacted samples first.

## 16.2 Competitor benchmark protocol

Test LORDLY, RentBetter, Tenwise, Landlord Wise if accessible and actual quotes from fixed-fee licensed agencies. Verify current price and plan, included units, waitlist/availability, human support, integration access, physical services, GST/extras and actual cancellation/handover terms. Do not treat a marketing feature as operational capability. Use a synthetic portfolio and sandbox contacts; don't mislead real tenants, contractors or agencies. Ask for authorized demos when full product unavailable.

Use the same ten scenarios across software: lease import; statement audit; partial/reversed rent payment; routine repair; strata ambiguity; simulated urgent report; inspection scheduling/entry; financial correction; complete export; agency transition. For each record:

- Product/version/plan/date and scenario fixture; feature not available vs inaccessible vs not tested.
- Active owner minutes and interactions, time to confirmed completion, error/exception behavior, cost/extra fees, evidence quality, accessibility, human fallback, tenant impact.
- Score 0 unavailable, 1 poor, 2 mostly manual, 3 adequate, 4 strong, 5 excellent; preserve raw timing and evidence rather than rely on aggregate score.
- A proposed material win: >=30% lower active owner time on one valued workflow with no worse correctness/safety, or evidence of unique recurring value the owner pays for. Calibrate with customer interviews. A low price alone is not a sufficient win.

If a product cannot be tested (e.g. waitlist), mark unknown, not zero. Competitor results do not establish our production safety. Repeat when products change. Record comparison evidence in `docs/strategy/competitive-benchmark.md` after approval. This is not yet completed.

## 16.3 Distribution

First customer discovery: Randwick/Kensington/Coogee near UNSW, Bondi Junction and apartment-heavy areas such as Zetland/Waterloo. No claim of underserved suburbs. Interview landlords, tenant advocates, independent managers, strata contacts and qualified trades to understand workflow pain without soliciting unauthorized private data. Potential partners: accountants, mortgage brokers, buyers' agents, investor communities, independent professional managers; verify referral conflicts, consumer disclosures and lawful structure. University startup networks may provide mentor access; verify eligibility and each founder's work-rights conditions before business activity in Australia [S22]. Avoid making agency partners fear direct competition; decide separate channel terms later.

Acquisition funnel hypothesis: free fee/readiness report → owner intelligence trial → paid monitoring → self-management when ready → authorized operations. Parallel path: existing self-manager joins directly. Measure cost and conversion at each stage, and whether reports attract only nonpaying savings seekers. Avoid paid ads until a segment and value proposition are proven. Track customers and properties separately (one account may manage many properties).

# 17. Economics and pricing constraints

These figures are illustrative calculations, not forecasts or service quotes. Use tax-consistent comparisons and actual contracts; income taxes, vacancy and repair costs may differ. Agency fees sometimes include services software does not. Compare the owner's true incremental time, additional physical/specialist services and risk/responsibility.

**Illustrative one property:** $800/week x 52 = $41,600 gross annual rent. Traditional 7% GST-inclusive management fee = $2,912. At $39/mo software ($468/year) and $300 annual additional service costs, modeled cash savings = $2,144. Add 1 hour/month of incremental owner work at $50/hour ($600/year), economic savings = $1,544 vs percentage agency. Against $69/mo + 10% GST fixed-fee agency ($910.80/year), however, cash advantage is only $142.80 and additional 14.28 minutes/month at $50/hour consumes it. Before comparison verify geography, letting, inspection, service scope and GST. We cannot claim equal coverage.

**Portfolio trap:** five properties at $49/property/mo cost $245/mo vs LORDLY's advertised Standard launch $29.99/mo. Even $39/property costs $195. Test workspace/portfolio bundle and incremental property pricing instead of presuming a linear fee. Existing self-managers compare us with free/cheap tools; managed owners compare with human accountability. Price for demonstrated value. Initial experiments: $19–29 for limited recurring intelligence, $39–59 for operational workspace or a measured portfolio plan; not approved public pricing. Clearly distinguish owner-paid external service costs; no hidden commission on rent or contractors.

**Unit economics formula:** monthly net revenue (GST removed where applicable) minus inference, storage, workflow, messaging, provider costs, payment processing, allocated variable support, direct onboarding amortization and other delivery costs = contribution. CAC includes marketing/partner cost, sales labor and attributable conversion effort; measure per owner and per property. Payback = CAC / contribution if positive; do not use gross revenue. Lifetime contribution under constant monthly churn is simplified contribution/churn; estimate with cohorts when possible. Include abnormal support, failed imports, disputes and contractor coordination.

| Example (per property, $39 GST-inclusive, if GST applies) | Amount |
|---|---:|
| Net revenue | $35.45 |
| Direct technology cost assumption | $5.00 |
| Support 10 min at $45/hour | $7.50 |
| Contribution before other direct costs | $22.95 (64.7%) |
| CAC $150 / contribution | 6.54 months |
| 70% contribution ceiling for all direct costs | $10.64 |
| Remaining support budget after $5 tech, before other costs | $5.64 = 7.5 min at $45/h |

This illustrates why a 70% margin and 10–15 min support target do not automatically coexist. At $39 gross price, 10 minutes support already breaches the 70% target before other delivery costs. A multi-property bundle can reduce effective ARPU further. Treat founder time as cost, even when unpaid. At $39 monthly gross, 100 properties = $3,900 MRR gross, 1,000 = $39,000; not forecast and not net profit. Under GST, net monthly revenue is lower. Test retention and realistic acquisition cost rather than extrapolating to millions of properties.

# 18. Risk register and stop conditions

| Risk | Critical evidence / mitigation | Stop/pivot trigger |
|---|---|---|
| LORDLY or equivalent product | Hands-on benchmark, actual prices and paid preference | Equal or better outcomes at lower total cost and no superior channel or niche |
| Owner unwilling to manage | Paid commitments and voluntary transitions; compare human services | No real switches despite savings; pivot oversight if paid recurring demand |
| Oversight has no recurring value | Subsequent statements, follow-up actions and payment | One-off reports only; use as lead generation or drop |
| Cheap licensed agency | Obtain comparable quotes and assess residual owner time | No compelling benefit vs equivalent service; change segment/value |
| High CAC / low ARPU | Cohort and channel tests, portfolio pricing | Sustained payback too long or inability to reach viable contribution |
| Hidden human service labor | Track founder/support minutes, incidents and onboarding | Product behaves like unlicensed/low-margin admin outsourcing |
| Legal/licensing boundary | Counsel reviews action matrix and marketing, privacy and contracts | Intended value requires prohibited activity; restrict or pivot legally |
| Emergency failure | Direct independent contacts, reviewed procedures, drills and alerts | Critical incident, missed escalation, absence of human response coverage → disable affected workflow |
| Data error or privacy breach | Verification, exact ledger, RLS, audit, threat model | Unauthorized disclosure/action or materially incorrect records → stop and remediate before rollout |
| Provider access/reliability | CSV/manual fallbacks, sandbox spikes and contracts | Core value depends on unavailable API or costly vendor; redesign |
| Physical tasks/strata | Owner/vendor accountability, explicit unresolved status | Service cannot match required physical response; narrow scope |
| No accumulating advantage | Test data reuse, localized relationships and distribution | Easy feature replication with no customer preference; avoid generic platform race |
| Founder capacity / work rights / governance | Agree roles, legal work conditions, budget, review cadence | Insufficient capacity for safe live pilot; stay sandbox/read-only |

Risk cascade: more untrusted automation → more approvals → more owner time → fewer switches → higher CAC; compensate with human intervention → margin compression and potential licensing risk. Evaluate the entire system, not isolated features. A critical safety/security issue blocks launch regardless of commercial demand. No scope expansion to hide failed validation.

# 19. Decision register and independent launch gates

| ID | Proposed decision | Status / evidence required |
|---|---|---|
| ADR-01 | NSW first; individual owner product; stable tenancies | Proposed scope, founders align; counsel confirms actual operation |
| ADR-02 | One property model; modes per property | Proposed; approve data ownership and authority transition |
| ADR-03 | TS modular monolith, Postgres | Proposed; stack spike and founder skills |
| ADR-04 | One durable workflow engine; transactional outbox | Proposed; demonstrate retry/unknown result handling |
| ADR-05 | Model gateway with typed proposals and no direct execution | Proposed hard invariant |
| ADR-06 | Read-only oversight + sandbox maintenance | Proposed; commercial experiments determine first paid wedge |
| ADR-07 | Manual/CSV money records, no funds | Proposed MVP boundary; bank integration later |
| ADR-08 | No autonomous emergency dispatch; direct alternatives | Proposed initial hard boundary; reviewed procedure before live |
| ADR-09 | NSW policy pack and release registry | Counsel review pending; no unreviewed rule actions |
| ADR-10 | Tenant portal/email first; SMS later | Provider and owner UX spike; privacy and consent |
| ADR-11 | Pricing, tiers, support/insurance | Unvalidated, test real payment and cost |
| ADR-12 | Repository canonical docs, founder IP and roles | Founder agreement pending; no repository change authorized |
| ADR-13 | Shared building intelligence | Future; consent, data rights and evidence of benefit required |

**Gate A (coding foundation):** founders agree shared schema, source ownership, action authority, scope, stack and synthetic fixture; complete competitor first-pass and interviews underway. **Gate B (private read-only pilot):** secure data handling and permission review, evidence-backed report, accurate totals, no external action possible; actual customer data only after appropriate privacy/security setup. **Gate C (live tenant-facing beta):** counsel-approved NSW behavior and templates; tenant disclosure and direct contact; owner authority/emergency plan; representative evals and security tests, incident/rollback procedures; no automatic dispatch or fund movement. **Gate D (automation expansion):** independent intent-specific tests, owner/tenant outcome evidence, lawful permission, operational coverage, staged release and kill switch. **Gate E (business expansion):** paid demand, repeat usage, viable measured margin/CAC and benchmark advantage. No gate can be waived by a high model score or a deadline.

## 19.1 Metrics that actually matter

| Metric | Definition |
|---|---|
| Owner time | Active admin minutes per case/property/month, baseline vs product; include approval and follow-up |
| Request answered | Response delivered and supported; not equal to resolution |
| Verified resolution | Case closed with evidence and tenant/appropriate human confirmation; separately report unconfirmed |
| Safe escalation | Appropriate route, timely alert, acknowledged human handoff; no claim issue solved |
| Autonomy | Eligible cases completed without owner action / all eligible cases, plus exclusions and overall rate; track by intent |
| Reliability | Duplicate side effects, unauthorized actions, wrong recipients, stale approvals, unknown delivery and recovery |
| Quality | Source-grounded field/answer accuracy, exact ledger totals, false/missed escalations, tenant satisfaction |
| Commercial | Paid conversion, actual voluntary transitions, recurring use, retention, contribution, CAC/payback, support minutes |

Liam's target of 95% handled is a long-run hypothesis, not a v1 acceptance criterion. Even 70% no-owner action in a beta would not prove reliability; high-risk escalations must never be suppressed to meet containment. Compare administrative minutes and verified outcomes, not number of agent actions.

# 20. Traceability and open decisions for the audit

| Source | Retain | Change / defer |
|---|---|---|
| R1–R2 repository README/platform | Owner focus, seven domain concepts, structured records and approvals | Resolve US/PMS assumptions, pilot scope and pricing |
| R3 Concierge architecture | Case/thread pipeline, grounded clauses, modes, mobile review, metrics | One safety coordinator, web/email first, exact approval, source authority |
| R4 Concierge build plan | Phase gates, regression tests, realistic beta work | Separate commercial workstream, read-only report earlier, no auto-dispatch, localize |
| R5 Maintenance | Triage, vendor workflow, evidence, tracking, warranty/repeat cases | No silent dispatch, no unverified closure, no marketplace or unrestricted access in v1 |
| R6 Accounting | PM statement check, source reconciliation, invoice handoff, reports | Promote oversight slice; separate ledger; no live bank dependency or US tax workflows |
| R7 Compliance | Effective-dated rules, fail closed, exact hash, reviews | NSW pack, narrower scope, current rule revalidation, no legal decisions |
| R8 Late payments | Ledger checks, dispute holds, pre-send reconciliation | Defer cadence and fees; no notices; localize |
| R9 Leasing | Fact sheet, approved copy, consistent lead experience | Later Australian channels; no automated publication initially |
| R10 Screening | Document facts, review, no LLM ranking | Defer and redesign for local law; no automatic housing decision or demographic store by default |
| Our Master Plan v1 | Market thesis, competitive risk, property passport, oversight, workflow reliability, economics and go/no-go | Strengthen with actual repo modes, detailed evals, action conflicts, dependency and security contracts |

Open issues for founders: Which paid wedge wins discovery? How much owner time does a statement import actually take? What are permitted external actions under NSW law? Is our direct-to-owner UX acceptable to tenants and owners? Which stack/providers fit data protections and costs? Who owns customer support and incident handling? What if no bank/listing API is obtainable? How much can we spend before evidence? Can both founders commit enough time, and what business activities are permissible under each founder's work-rights conditions? None resolved by this document alone.

# 21. Independent audit instructions (copy into a fresh Claude session)

Give the auditor this specification, the existing repo URL or exported docs and the original Founder Master Plan. Ask it to remain independent, not treat any founder's draft as authoritative, and not make repository changes. Suggested prompt:

> You are an independent principal software architect, product strategist and skeptical early-stage investor. Audit the attached Property OS Unified Founder Plan against Liam's repository at https://github.com/bobthenot/ai-property-management/tree/main/docs and the original Founder Master Plan. Treat all plans as proposals, not implemented functionality. Do not push, commit, create issues or change files. Review both commercial and technical claims, and distinguish source evidence from assumptions.
>
> 1. Identify contradictions, missing dependencies, incorrect assumptions, scope creep and unsafe behaviors. Trace each finding to section/file/workflow and assign P0 (blocks launch), P1 (blocks milestone), P2 (improvement), with a specific fix and test.
> 2. Evaluate whether the data model, source ownership, event contracts, state machines, authorization, idempotency and failure handling form one coherent buildable architecture. Challenge the modular monolith, selected stack, tenancy isolation, mode transitions, approvals and outbox. Identify simpler alternatives if warranted.
> 3. Stress-test emergency handling, stale approvals, duplicate dispatch, unauthorized communications, document prompt injection, privacy, financial reconciliation and NSW localization. Separate software verification from legal opinions; list questions for counsel. Do not treat finite tests as safety guarantees.
> 4. Compare the actual product thesis against LORDLY, RentBetter, Tenwise and low-cost Sydney agencies; identify which advantages are demonstrably differentiated versus merely hypotheses. Verify current public facts where possible, mark inaccessible products as unknown and design fair matched product tests.
> 5. Challenge whether owners pay, switch, retain and generate scalable contribution at competitive portfolio pricing. Audit the arithmetic and test assumptions. Specify commercial experiments and objective stop/pivot conditions independent of code.
> 6. Produce a revised scope for the smallest viable vertical slice, a dependency-ordered backlog, decision register and an explicit recommendation: proceed with foundation only, proceed to limited beta, revise thesis, or stop. Give reasons and unresolved evidence. Preserve useful parts of both original plans; do not reflexively endorse the merged one.
>
> Output: executive verdict; findings table with source references and priority; architecture corrections; commercial challenges; revised acceptance gates; remaining founder decisions; proposed textual amendments (not commits). Avoid inventing implementation status, legal conclusions or competitor test results. Distinguish recommendations from verified facts.

## Evidence register

Repository sources: read-only audit of `main` tree `fe38206eb8fd0657913c8bd5b79f7a4caac0c4f6` (30 November 2026). Links point to `main`, which may later change. Snapshot was design-only. No private Claude source artifacts or other branches inspected.

- [R1] https://github.com/bobthenot/ai-property-management/blob/main/README.md
- [R2] https://github.com/bobthenot/ai-property-management/blob/main/docs/platform-design.md
- [R3] https://github.com/bobthenot/ai-property-management/blob/main/docs/tenant-concierge.md
- [R4] https://github.com/bobthenot/ai-property-management/blob/main/docs/tenant-concierge-build-plan.md
- [R5] https://github.com/bobthenot/ai-property-management/blob/main/docs/maintenance-coordinator.md
- [R6] https://github.com/bobthenot/ai-property-management/blob/main/docs/accounting.md
- [R7] https://github.com/bobthenot/ai-property-management/blob/main/docs/compliance.md
- [R8] https://github.com/bobthenot/ai-property-management/blob/main/docs/late-payments.md
- [R9] https://github.com/bobthenot/ai-property-management/blob/main/docs/leasing-marketer.md
- [R10] https://github.com/bobthenot/ai-property-management/blob/main/docs/applicant-screener.md
- [R11] https://github.com/bobthenot/ai-property-management/blob/main/docs/README.md
- [P1] Property OS Founder Master Plan v1.0, 30 November 2026 (previously created document), and prior architecture brainstorming.

Public references inherited from Founder Master Plan source check dated 30 November 2026; not independently rechecked in this consolidation. Product claims need hands-on benchmarking and pricing confirmation. Legal sources need current counsel review before release.

[S1] NSW Fair Trading, Rental Market Analysis: https://www.nsw.gov.au/departments-and-agencies/fair-trading/who-we-are/nsw-rental-market-analysis
[S2] NSW Fair Trading, FY2025–26 priorities: https://www.nsw.gov.au/departments-and-agencies/fair-trading/who-we-are/compliance-and-enforcement-priorities
[S3] CPRC, Renting in Reality — Landlords Insights (6 Nov 2025): https://cprc.org.au/report/renting-in-reality-landlords-insights/
[S4] LORDLY, current plans: https://www.lordly.com.au/plans
[S5] RentBetter, plans: https://rentbetter.com.au/pricing
[S6] Tenwise, pricing: https://www.tenwise.com.au/pricing ; https://www.tenwise.com.au/support/what-tenwise-costs
[S7] LandlordMate, pricing: https://landlordmate.com.au/pricing
[S8] Landlord Wise: https://landlordwise.com.au/
[S9] Cubbi, digital and assisted management: https://www.cubbi.com.au/digital-management/pricing ; https://www.cubbi.com.au/assisted-management/pricing
[S10] Future Nexus Legend, fixed fee: https://fnlegend.com.au/property-management/ ; https://fnlegend.com.au/property-management/fees/
[S11] Certainty Property, Sydney: https://certaintyproperty.com.au/suburbs/sydney/
[S12] LORDLY, alternate public autonomous marketing: https://lordly.com.au/ ; compare https://www.lordly.com.au/
[S13] NSW Government, Managing a rental property: https://www.nsw.gov.au/housing-and-construction/landlords/managing-a-rental-property
[S14] NSW Government, Strata repairs: https://www.nsw.gov.au/housing-and-construction/strata/living/repairs-and-maintenance
[S15] NSW Government, Rent records: https://www.nsw.gov.au/housing-and-construction/rules/rent-records-kept-by-agents-and-landlords
[S16] NSW Government, Rent increases: https://www.nsw.gov.au/housing-and-construction/rules/when-and-how-rent-can-be-increased
[S17] NSW Government, Access notice periods: https://www.nsw.gov.au/housing-and-construction/rules/minimum-notice-periods-for-access-to-rental-property
[S18] NSW Government, Urgent repairs: https://www.nsw.gov.au/housing-and-construction/rules/urgent-repairs-residential-rental-properties ; https://www.nsw.gov.au/housing-and-construction/renting-a-place-to-live/getting-repairs-done
[S19] NSW Fair Trading, Rental law changes: https://www.nsw.gov.au/departments-and-agencies/fair-trading/news/changes-to-rental-laws
[S20] NSW Government, agent and corporation licensing: https://www.nsw.gov.au/business-and-economy/licences-and-credentials/becoming-a-property-agent/real-estate-agent-licence ; https://www.nsw.gov.au/business-and-economy/licences-and-credentials/becoming-a-property-agent/corporation-licence
[S21] OAIC, Australian Privacy Principles: https://www.oaic.gov.au/privacy/australian-privacy-principles/australian-privacy-principles-guidelines
[S22] Founder-private reference on work-rights conditions (held outside the repository).

---

## Final internal refinement and limitations

This revision explicitly separates three things that earlier drafts blurred: commercial entry versus long-term architecture, permission to propose versus permission to execute, and answering a request versus resolving it. It carries forward our property intelligence, owner dashboard, ledger and evidence architecture alongside Liam's detailed workflows and evals, instead of replacing one with the other. It also resolves conflicting dispatch timings, silence-based authorization, completion claims, policy revalidation and release thresholds; corrects the GST/support margin math; and places live use behind independent legal, privacy and emergency gates.

The plan remains a design. No running code has been built or tested here; competitor performance and market willingness to pay remain unverified. Public pricing was carried from the same-day master plan rather than re-fetched. Exact stack, founder roles, pilot dates, prices, counsel-reviewed NSW behavior, operating budget and final MVP wedge are proposals awaiting founder agreement and evidence. No files, branches, issues or commits have been created in GitHub. The independent audit is the next decision input; audit findings should be reconciled before converting the accepted specification into repository changes.
