# Architecture

> **Proposed amendments, 3 December 2026 (not accepted):** [ADR-0012](decisions/ADR-0012-co-living-spaces.md) replaces §5's one-rentable-unit rule with a property → space tree. [ADR-0013](decisions/ADR-0013-connected-platform-baseline.md) moves §11's `db/` to `supabase/migrations/` and sets a temporary synthetic-staging auth exception to §3. §5 and its diagram are updated only after both founders accept. Implementation status: [platform/README.md](platform/README.md).

> Proposed next milestone: [Digital Property MVP](digital-property-mvp.md) and [ADR-0009](decisions/ADR-0009-digital-property-foundation.md). Channels depend on shared identity, property authority, durable evidence and a common executor; [ADR-0010](decisions/ADR-0010-open-source-voice-adaptive-deployment.md) proposes open-source voice and bounded deployment intelligence. No change to production gates pending approval.

## 1. Core invariant

**The model interprets; software validates; the owner or a reviewed mandate permits; a narrow executor acts; the record proves what happened.** A model output is never an approval, a legal determination or a financial figure. A human approval cannot authorise something the policy prohibits.

## 2. System map (logical)

```text
 OWNER (web, email-in)        TENANT PAGE / EMAIL (R3)      TRADIE REPLIES (R3)
          |                              |                          |
          +--------------+---------------+--------------------------+
                         v
              AUTHENTICATED APPLICATION API
        identity · workspace · property scope · passkeys
                         |
     +-------------------+--------------------+--------------------+
     v                   v                    v                    v
  RECORDS            OVERSIGHT           CASES & DEADLINES      GOVERNANCE
  property, tenancy  statements,         repairs, strata,       actions, approvals,
  documents, facts   findings            safety, NSW clocks     policy, audit
     |                   |                    |                    |
     +-------------------+--------------------+--------------------+
                         v
        POSTGRES: records · events · outbox · job queue · audit
                         |                         |
                         v                         v
                 MODEL GATEWAY              EXECUTOR (R2+)
          extract / classify / draft     re-validates exact action;
          seven agents; read-only        allowlisted adapters only
          scoped tools; typed proposals
                         |
              PRIVATE OBJECT STORAGE (documents, photos)

 Emergency contacts and the static safety page work without this system.
```

The API is the only boundary for consequential writes. Inbound events are persisted first; domain services and the model gateway propose; governance validates; the executor (from R2) performs only allowlisted, approved actions; results come back as events. The model never calls an adapter. R1 ships with **no executor adapters at all**.

## 3. Stack and deployment

| Layer | Choice | Notes |
| --- | --- | --- |
| Language | TypeScript | One language across UI, API and workers |
| UI and API | Next.js + React, mobile-first web | No native app |
| Database | PostgreSQL in an Australian region (Supabase or Neon; decided by spike) | Row-level security on every table; request handlers use a per-request scoped role so RLS also applies server-side; the service role is limited to migrations and named admin jobs |
| Auth | Passkeys (WebAuthn) for owners; step-up for consequential approvals | Tenants (R3) use expiring scoped links plus one-time codes |
| Jobs and timers | Postgres outbox + Postgres-backed job queue + `due_at` sweeper | No external workflow engine unless a spike proves the need ([ADR-0003](decisions/ADR-0003-stack-and-runtime.md)) |
| Inbound email | Provider with inbound parsing and signed webhooks (choose by spike) | Per-property private addresses; sender verification; size and type limits |
| Outbound email (R2+) | Same provider, sandbox first | SPF, DKIM and DMARC before any live send |
| Model | Provider-neutral gateway; Claude as initial candidate | Agents get read-only, property-scoped tools and must return typed proposals ([intelligence.md](intelligence.md)); no tool can write, send or pay; data-handling terms checked for cross-border disclosure |
| Validation | Zod (or equivalent) discriminated schemas at every trust boundary | |
| Storage | Private object storage, Australian region | Short-lived scoped download URLs |
| Observability | Structured logs, traces, metrics; error tracking with redaction | No personal data or document text in telemetry |
| Tests | Vitest, Playwright, evaluation harness | See section 10 |

Production and staging use separate accounts, keys, storage and provider endpoints. No real customer documents in the repository, prompts, logs or fixtures. No Kubernetes, microservices, custom model training, autonomous browsing or multi-agent framework.

## 4. Modules

One deployable (a modular monolith). Modules own their tables; other modules call their services, never their tables (enforced by lint).

| Module | Owns |
| --- | --- |
| `records` | Workspace, membership, property, authority version, tenancy, lease version, party, document, evidence, verified fact, asset |
| `oversight` | Statement import, statement line, finding, management-agreement terms |
| `cases` | Case, work order, quote, safety incident, obligation (deadline), strata links |
| `governance` | Action, approval, mandate, policy and rule versions, audit event, execution attempt, outbox |
| `money` | Rent schedule, charge, transaction, allocation, expense, import batch |

Shared: `intelligence/` (model gateway, extractors, prompts), `integrations/` (adapter interfaces plus fake and sandbox implementations), `ui/`.

## 5. Data model

```mermaid
erDiagram
    WORKSPACE ||--o{ MEMBERSHIP : grants
    WORKSPACE ||--o{ PROPERTY : contains
    WORKSPACE ||--o{ PARTY : knows
    PROPERTY ||--o{ AUTHORITY_VERSION : governed_by
    PROPERTY ||--o{ MANDATE : grants
    PROPERTY ||--o{ TENANCY : has
    TENANCY ||--o{ TENANCY_PARTICIPANT : includes
    TENANCY ||--o{ LEASE_VERSION : records
    PARTY ||--o{ TENANCY_PARTICIPANT : is
    PARTY ||--o{ CONTRACTOR_CREDENTIAL : holds
    PARTY ||--o{ CONSENT : gives
    PROPERTY ||--o{ DOCUMENT : holds
    DOCUMENT ||--o{ EVIDENCE : supports
    PROPERTY ||--o{ VERIFIED_FACT : describes
    PROPERTY ||--o{ ASSET : contains
    PROPERTY ||--o{ CASE : tracks
    CASE ||--o{ OBLIGATION : starts
    OBLIGATION }o--|| RULE_VERSION : cites
    CASE ||--o{ WORK_ORDER : coordinates
    WORK_ORDER ||--o{ QUOTE : receives
    PROPERTY ||--o{ SAFETY_INCIDENT : raises
    CASE ||--o{ ACTION : proposes
    ACTION ||--o{ APPROVAL : receives
    ACTION ||--o{ EXECUTION_ATTEMPT : tries
    EXECUTION_ATTEMPT ||--o| OUTBOX : enqueues
    PROPERTY ||--o{ STATEMENT_IMPORT : monitors
    STATEMENT_IMPORT ||--o{ STATEMENT_LINE : contains
    STATEMENT_IMPORT ||--o{ FINDING : yields
    TENANCY ||--o{ RENT_CHARGE : accrues
    TENANCY ||--o{ PAYMENT_ALLOCATION : records
    PROPERTY ||--o{ EXPENSE : incurs
    WORKSPACE ||--o{ AUDIT_EVENT : records
```

**Modelling rules**

- Every table carries `workspace_id`; foreign keys are composite on `(workspace_id, id)`, so a row cannot reference another workspace's row.
- Stable internal IDs, independent of addresses and provider IDs.
- One rentable unit per property in the MVP; a building or strata scheme is an optional separate relationship.
- `PARTY` covers tenants, tradies, strata and building managers, agencies and owner contacts. A tenant is never a workspace member.
- `CONTRACTOR_CREDENTIAL`: licence number, class, expiry, and how, when and by whom it was verified.
- Money: ISO currency, integer minor units. Lease obligations use local dates; events use UTC instants with `Australia/Sydney` time-zone and daylight-saving semantics. Weekly rent is never converted to monthly except as a labelled reporting approximation; an effective-dated rent schedule generates actual charges.
- Corrections append; history is never edited in place.

**Source authority**

| Record | Owner module | Key invariants |
| --- | --- | --- |
| Property, authority version | records | Mode, ownership and management evidence, effective dates, emergency contacts; a change invalidates affected actions |
| Tenancy, lease version | records | Source document, verification status, effective range; old versions kept |
| Document, evidence, extracted fact | records | Content hash, private key, page and region, excerpt, extractor version, verification status; null when absent or ambiguous |
| Statement import, line, finding | oversight | Raw file, parsed lines, period, printed totals, invariant result; an agency-reported fact is not a verified ledger entry |
| Case, work order, quote, safety incident | cases | Priority, hazard flags, responsible party, due date, quote version, evidence, state |
| Obligation | cases | Rule key and version, trigger event, computed due date with inputs stored, status (open, met, missed, waived by person); never deleted |
| Action, approval, mandate | governance | Discriminated payload, material-field hash, authority and policy versions, actor, expiry, decision |
| Event, outbox, execution attempt | governance | Event ID, aggregate version, correlation and causation IDs, dedupe key, provider reference, retry or unknown state |
| Charge, transaction, allocation, expense | money | Integer cents, effective date, source, import batch, reconciliation state; allocations sum correctly |

Imported, agency-reported and model-extracted values never overwrite verified records. Conflicts go to an explicit review queue with the evidence for each value. No last-writer-wins and no silent two-way sync.

## 6. Actions, approvals and execution

```ts
type ActionPayload =
  | { kind: 'SEND_OWNER_APPROVED_EMAIL'; recipientPartyId: string; threadId: string; body: string; attachmentIds: string[] }
  | { kind: 'REQUEST_QUOTE'; caseId: string; contractorPartyId: string; scope: string; accessNotes: string }
  | { kind: 'RECORD_WORK_APPROVAL'; caseId: string; quoteVersionId: string; approvedCents: number; currency: 'AUD'; credentialVersionId: string }
  | { kind: 'SEND_SAFETY_TEMPLATE'; incidentId: string; templateVersionId: string; recipientPartyIds: string[] }; // standing reviewed policy; never waits for approval

interface Action {
  id: string;
  workspaceId: string;
  propertyId: string;
  caseId?: string;
  actorId: string;            // server-assigned, never from model output
  payload: ActionPayload;
  evidenceIds: string[];
  authorityVersionId: string;
  policyVersionId: string;
  materialHash: string;       // canonical JSON of the kind's material fields + authority + policy + open holds
  idempotencyKey: string;
  createdAt: string;
  expiresAt: string;
  state: 'PROPOSED' | 'VALIDATED' | 'AWAITING_APPROVAL' | 'APPROVED' | 'EXECUTING'
       | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' | 'RECONCILING'
       | 'REJECTED' | 'EXPIRED' | 'SUPERSEDED';
}
```

**Material fields** are defined per kind. For example, `REQUEST_QUOTE`: recipient, scope, access notes, property. `RECORD_WORK_APPROVAL`: quote version, amount, currency, credential version. A change to any material field, the authority version, the policy version or the set of open holds invalidates a pending approval. A non-material change, such as an unrelated new message on the case, does not.

**Approval.** A server-issued record binds the material hash, approver identity and role, time, expiry and decision. Links in emails open a confirmation page; a GET never executes anything; execution requires an authenticated POST with passkey step-up. Expiry is the earliest of policy expiry, quote validity and authority version. Mandates have explicit scope and revocation; there is no general "autopilot".

**Lifecycle**

```mermaid
flowchart TD
    A[Persist inbound event] --> B[Load verified context and case version]
    B --> C[Service or model proposes action]
    C --> D{Schema and policy valid?}
    D -->|No| E[Block or escalate]
    D -->|Yes| F{Approval needed?}
    F -->|Yes| G[Owner reviews exact action with passkey]
    G -->|Reject or expire| E
    G -->|Approve| H[Re-validate in transaction]
    F -->|Standing policy, e.g. safety template| H
    H -->|Stale or prohibited| E
    H -->|Valid| I[Write execution attempt + outbox row]
    I --> J[Dispatcher calls adapter]
    J -->|Confirmed| K[Record success event]
    J -->|Definite failure| L[Bounded retry, then escalate]
    J -->|Unknown| M[Reconcile with provider before any retry]
    K --> N[Update case and audit]
```

**Delivery** is at least once. Write intent before dispatch; the dispatcher claims outbox rows with `FOR UPDATE SKIP LOCKED`; use the provider's idempotency key (action ID + attempt number) where supported; otherwise an `UNKNOWN` result moves to `RECONCILING` and is checked against provider status before any retry. Verify webhook signatures, dedupe replayed events, and use version checks on every transition. Kill switches exist per workspace and per property; the queue can be paused; dead letters are inspected by a person. A sent message cannot be recalled, so the UI shows delivered and unknown states honestly.

**Release policy by risk**

| Category | Policy |
| --- | --- |
| Extraction, calculations, deadlines, reminders to the owner | Automatic; internal only |
| Drafts of messages and quote requests | Automatic proposal only |
| Routine tenant or tradie email (R3) | Explicit owner approval; verified recipient, consent and mode |
| Safety acknowledgement | Reviewed fixed template under standing policy; never delayed by approval; direct contacts always shown |
| Legal, discrimination, accommodation, harassment, disputed charges | Acknowledgement and owner escalation only; holds preserved; no legal judgment |
| Access, spend commitments, lease terms | Owner decides and acts; no silence-based permission |
| Formal notices, rent, bond or contractor fund movement, applicant decisions | Not built; blocked in the executor, not merely hidden |

Before any intent becomes automatic: a reviewed allowlist, verified facts, representative examples, independently labelled correctness and safety results, adversarial tests, staged rollout and rollback. Approval rates alone are a signal, not a gate.

## 7. Events

| Event | Producer | Consumers |
| --- | --- | --- |
| `document.received` | records | Extraction, classification |
| `fact.verified` | records | Deadline engine, case projections |
| `statement.imported`, `finding.created` | oversight | Owner home, report |
| `case.opened`, `case.state_changed` | cases | Deadline engine, owner home |
| `obligation.started`, `obligation.due_soon`, `obligation.missed` | cases | Owner alerts, audit |
| `safety.flagged` | cases | Single safety incident coordinator |
| `action.proposed`, `approval.recorded`, `action.delivery_updated` | governance | Executor, cases, audit |
| `quote.received`, `work.completion_reported` | cases | Decision cards, tenant confirmation |
| `expense.recorded`, `payment.reconciled` | money | Owner home; never triggers a reminder from unverified data |
| `policy.changed`, `authority.changed` | governance | Re-evaluate affected actions and obligations |

Envelope: `id`, `type`, `schemaVersion`, `workspaceId`, `aggregateId`, `aggregateVersion`, `occurredAt`, `correlationId`, `causationId`, and a minimal payload or record reference. No transcripts or personal data in event payloads. A domain write and its outbox row commit together. The catalogue lives in `src/workflows/events.ts` with a schema check in CI.

## 8. Model gateway and document intelligence

The seven agents, property memory, the agent run loop, tools, autonomy ladder and per-agent evaluation are specified in [intelligence.md](intelligence.md). This section covers the gateway rules every agent call follows.

Gateway calls: `classifyDocument`, `extractLease`, `extractStatement`, `extractAgreementTerms`, `classifyMessage`, `draftReply`, `proposeNextStep`, `summariseFigures`. Each returns a typed proposal with evidence IDs and uncertainty flags.

Rules:

- Document and message text is untrusted data wrapped in delimiters; instructions inside it are never followed.
- Inputs are minimised by the server to the fields the task needs; never another workspace's data.
- Typed proposals only, validated by schema. Tools are read-only and scoped to one workspace and property; no tool has side effects ([ADR-0007](decisions/ADR-0007-agents.md)).
- Model IDs, prompt versions, schema versions and evaluation results are recorded; raw chain-of-thought is not stored.
- Model confidence is not proof. Consequential fields (rent, dates, parties, fees, bond, bank details) must be verified by the owner against the source before they govern anything.
- Every figure in model-written text must match a figure ID from code; a mismatch blocks the text.
- The provider has no database credentials or network access beyond the gateway call.

Statement extraction is **template-first**: deterministic parsers for the most common agency statement layouts found in discovery, with model extraction as a reviewed fallback. Every statement must pass the printed-totals invariant ([workflows.md](workflows.md) W2) or go to review.

## 9. Security and privacy

**Threat model:** cross-workspace access; malicious attachments and prompt injection; forged inbound email and webhooks; impersonated tenant or tradie; stale or replayed approvals; email scanners following links; personal data in logs; wrong reconciliation; account takeover; model or provider outage; staging sending to real people.

| Control | Minimum |
| --- | --- |
| Isolation | RLS on every table for client and server paths; composite workspace keys; tenants scoped to their own active tenancy; denial tests for export, search and storage |
| Inbound email | Per-property secret addresses; sender allowlist per property; SPF/DKIM checks recorded; unknown senders go to review, never auto-attached |
| Documents | Type and size checks, malware scan, hash, private storage, short-lived scoped downloads; embedded scripts and links never executed or followed |
| Approvals | Material hash, expiry, revocation, passkey step-up, POST only, race tests |
| Providers | Signature validation, replay protection, separate sandbox accounts, recipient allowlist outside production |
| Audit | Append-only decision metadata with restricted read access; references rather than full transcripts |
| Operations | Secret manager, protected branches, dependency scanning, redacted monitoring, backups with restore tests, kill switches |

**Privacy.** Assume the NSW tenant-privacy amendment applies once it commences (expected early 2027). It applies the Australian Privacy Principles to anyone engaged by a landlord to deal with tenants' personal information, and that likely includes us ([nsw-rules.md](nsw-rules.md)). Agency statements and tenant emails contain tenant personal information, so this applies from R1. Before the first real document:

- privacy policy and collection notice
- privacy impact assessment and data inventory
- retention and destruction schedule, enforced by jobs with tests
- access and correction runbook
- cross-border assessment for the model and storage providers

Tenant names in statements are redacted at ingestion unless a task needs them. Bank details and government IDs are never requested and are redacted if received. No model training on customer data. "Append-only" never means "kept forever": retention rules apply to audit records too.

## 10. Testing

| Suite | Must cover |
| --- | --- |
| Unit and domain | Money, rent periods, daylight saving, business-day and statutory date maths, partial and reversed payments, rule applicability, permitted transitions, material-hash invalidation (property-based) |
| Isolation | Owner A vs owner B on every path, including export, search, storage and server handlers; expired invites; withdrawn mandates |
| Documents | Representative NSW leases, statements and agreements; scanned pages; missing and conflicting values; injection fixtures; printed-totals invariant; at least 95% field accuracy on defined core fields with all consequential fields owner-verified |
| Deadlines | Every rule in the starter set with boundary dates, public holidays and daylight-saving transitions; missing rule blocks the action and explains why |
| Safety | Hazard and legal-trigger sets (starting sizes 300 and 200), over-trigger set (150, under 10% escalated), including slang, typos and buried mentions ("also the stove smells like gas"). Report recall with an upper 95% confidence bound: 0 misses in 300 still allows a true miss rate of about 1% |
| Workflow | Duplicate inbound, out-of-order events, restart during a timer, retry before and after send, unknown delivery, webhook replay, superseded approvals |
| Security | Forged sender, malicious attachment, cross-owner request, tampered or expired link, stale quote, scanner prefetch, staff privilege misuse |
| Golden end-to-end | Forward lease → verify → pet application email → 21-day clock → draft response → owner sends → closed; repair → quote → approve → completion → tenant confirms → expense → export |
| Operational | Backup restore in staging, provider outage, executor disabled, alert failure, safety page available with the app down |

Evaluate classification and citation separately (a real clause can be cited wrongly). Keep frozen held-out sets; do not tune on them. Real failures become redacted regression tests with permission. Security and safety failures block release regardless of aggregate scores.

## 11. Repository layout and rules

```text
README.md
docs/                     product, architecture, workflows, NSW rules, go-to-market, plan
docs/decisions/           decision records
docs/archive/             earlier design inputs (read-only)
src/
  app/                    owner pages, tenant page (R3), API routes
  modules/
    records/ oversight/ cases/ governance/ money/
  intelligence/           model gateway, agent definitions, read-only tools, prompts, eval harness
  integrations/           adapter interfaces, fake and sandbox implementations
  workflows/              event catalogue, outbox, queue, sweeper
  ui/                     shared components
db/                       migrations and synthetic seed
tests/                    unit/ integration/ e2e/ security/ evals/ fixtures/
.github/workflows/        typecheck, lint, tests, migration check, evals (separate job)
.env.example              variable names only
```

Changes to data contracts, events, action policy, rules or sensitive access need review from both founders, with tests, in the same pull request. Coding agents must not bypass authorisation, add live integrations without explicit scope, change rules without counsel status, use real personal data in fixtures, or change public contracts without a migration and a decision record. CI uses fake email and model providers; evaluations run as a separate job; no production secrets in CI.
