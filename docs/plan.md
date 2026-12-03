# Plan: steps forward

> Proposed first implementation sequence: F0–F4 in [Digital Property MVP](digital-property-mvp.md), with discovery in parallel. The existing R1 scope and checkpoints remain the release baseline until both founders approve the reconciliation.

Build the MVP and learn from NSW owners at the same time. The plan is a sequence of steps with checkpoints between them, not a calendar. Steps overlap: discovery runs alongside building from the start. A step is done when its checkpoint conditions are met, not when a date arrives. The paid pilot happens with NSW owners while the founders are in Sydney.

## 1. The MVP

The MVP is the owner-side product (R1 in [product.md](product.md)): everything a NSW owner needs so that nothing slips, without the platform ever messaging tenants, tradies or agencies.

**In the MVP**

| Capability | What it includes | Spec |
| --- | --- | --- |
| Capture | Per-property forwarding address and upload; sender checks; deduplication | [workflows.md](workflows.md) W1 |
| Property memory | Documents, evidence, verified facts, timeline, property record; owner review of extracted values | [intelligence.md](intelligence.md) §4 |
| Agents | Intake, Records, Deadlines, Repairs, Money, Correspondence (drafts only), Owner copilot | [intelligence.md](intelligence.md) |
| NSW deadlines | Rule store, deadline engine, the starter rules once counsel has reviewed them, warnings, evidence-based closing | [workflows.md](workflows.md) W3; [nsw-rules.md](nsw-rules.md) |
| Cases | Repairs and multi-party strata cases; decision cards with drafts the owner sends from their own email | W4, W5 |
| Statement oversight | Parser, printed-totals check, agreement terms, findings, owner questions | W2 |
| Money records | Rent schedule, CSV import, expenses, export for the accountant | W7 |
| Ask your property | Copilot answers with citations; weekly brief | [intelligence.md](intelligence.md) §5 |
| Safety | Code-based hazard screen; owner and backup alerts; static safety page | W6 |
| Foundations | Passkeys, workspace isolation, audit, privacy programme, full export | [architecture.md](architecture.md) |

**Not in the MVP:** sending anything from the platform, a tenant page, tradie accounts, SMS, bank feeds, payments, notices, leasing or screening.

**Non-negotiable even under time pressure:** isolation between owners, evidence behind every fact and figure, no silence-as-consent, privacy obligations, and the safety screen. Cut features before cutting any of these.

## 2. Steps

### Step 1: Set up

- Both founders agree the decision records ([decisions/](decisions/README.md)).
- Write down roles, time commitments, and who owns support and incidents.
- Shortlist NSW tenancy and privacy lawyers; ask for a fixed-fee scoping memo on the [counsel questions](nsw-rules.md#5-questions-for-counsel).
- Start a list of NSW owners to talk to: personal contacts, investor communities, accountants, brokers.
- Decide with an accountant how pilot owners will pay. Each founder confirms privately what business activity their visa allows.
- Create synthetic NSW fixtures: leases, a management agreement, statements in several layouts, and tenant emails (a pet application, a smoke-alarm fault, a water-ingress case).

### Step 2: Build the foundation

- Repository scaffold and CI: typecheck, lint, tests, migration check.
- Passkey sign-in, workspaces, property scoping and row-level security on every path, with the isolation test suite.
- Records schema; events, outbox and audit; Postgres job queue.
- Agent runtime: agent definitions, read-only scoped tools, proposal schemas, validation, agent run records, and an evaluation harness in CI.

### Step 3: Build the MVP core

In order of dependency:

1. **Capture, Intake and Records:** forwarded items become routed cases and proposed facts; review screen with the source beside each value.
2. **Deadline engine and the Deadlines agent:** starter rules as visibly marked drafts until counsel reviews them.
3. **Cases with the Repairs and Correspondence agents:** repair and strata states, decision cards, drafts the owner sends.
4. **Statement oversight with the Money agent:** template-first parser, printed-totals check, findings and report.
5. **Money records and export.**
6. **Owner copilot and weekly brief.**
7. **Safety screen and static safety page.**

Each agent ships only when its evaluation suite passes ([intelligence.md](intelligence.md) §8).

### Step 4: Learn while building

These run alongside Steps 2 and 3 and feed back into them.

- **Problem interviews** with NSW owners, both self-managing and agency-managed, including satisfied ones (E1).
- **Manual statement and inbox audits** for a handful of owners (E0). They decide how much weight statement oversight gets, and the statement layouts they reveal become parser fixtures.
- **Matched benchmark** against LORDLY and other live products, using the six edge scenarios ([go-to-market.md](go-to-market.md) §4).
- **Usability tests** of MVP screens on synthetic data. US contacts can help here; real pilot data comes only from NSW owners.

### Step 5: Get ready for real owner data

- Privacy programme in place: notices, privacy impact assessment, retention and deletion jobs, access requests.
- Counsel memo received; any rule not reviewed stays blocked in the product.
- Payment set-up working.
- Isolation, injection, invariant, deadline and agent evaluation suites green.
- No outbound adapter in the build.

### Step 6: Pilot with NSW owners

- A paid pilot with consented owners (E2), in person in Sydney where possible.
- Measure deadlines met, owner active minutes, time to first useful record, proposal acceptance per agent, and payment and retention.
- Finish the matched benchmark and check the edge's kill criterion.
- Ship weekly: every real failure becomes a redacted regression test, with permission.

### Step 7: Decide what's next

- Continue, change course or stop, based on the pilot evidence and the triggers in [go-to-market.md](go-to-market.md) §8.
- If continuing, decide:
  - how to operate after leaving Sydney (the MVP is owner-side, so nothing tenant-facing depends on being there)
  - whether to pursue tenant-facing features (R3), only through Checkpoint C
  - which agent intents, if any, have earned more autonomy

## 3. Checkpoints

| Checkpoint | Conditions |
| --- | --- |
| **A: start building beyond the foundation** | Decision records agreed. Discovery under way. Statement-oversight features go ahead once the manual audits show owners acting on what was found; otherwise it stays a free hook and capture and deadlines get the effort |
| **B: real owner data** | Everything in Step 5 |
| **C: tenant-facing beta** | Counsel-approved action allowlist enforced by the executor. NSW privacy obligations operational. Safety activation gate and a live-phone drill. Pilot shows paying owners and a material win. Security review and incident runbook. A support plan that works remotely |
| **D: more autonomy** | Per-intent evaluation evidence with confidence bounds, owner and tenant outcomes, lawful permission, staged rollout, kill switch, decision record |
| **E: scale** | Payback under 6 months per customer, at least 80% retention at 90 days, a matched-test win |

No checkpoint can be waived by a model score, a demo or a deadline.

## 4. Backlog (dependency order)

| Step | ID | Deliverable | Depends on | Done when |
| --- | --- | --- | --- | --- |
| 2 | S-01 | Scaffold, CI, synthetic seed, Postgres queue | none | Clean checkout builds and tests; queue survives a worker restart |
| 2 | S-02 | Passkey auth, workspaces, property scoping, server-side RLS role | S-01 | Isolation suite passes on client and server paths |
| 2 | S-03 | Records schema (property, authority, tenancy, lease, party, document, evidence, fact, asset) | S-02 | Schema tests; composite workspace keys |
| 2 | S-04 | Events, outbox, audit, action schema with a fake executor only | S-03 | Stale, replay, unknown and materiality tests |
| 2 | AG-01 | Agent runtime, read-only tools, proposals, validation, eval harness | S-04 | Scoping and validation tests; evals in CI |
| 3 | C-01 | Inbound capture | S-03 | Spoofed sender held; duplicates idempotent |
| 3 | C-02 | Intake and Records agents; review UI | C-01, AG-01 | Agent evals pass; no silent overwrite |
| 3 | D-01 | Deadline engine and Deadlines agent | S-04, C-02 | Boundary-date tests; unreviewed rules visibly marked |
| 3 | K-01 | Repair and strata cases; Repairs and Correspondence drafts; decision cards | D-01 | Golden end-to-end: pet application to closed; repair to confirmed |
| 3 | O-01 | Statement parser, printed-totals check, agreement terms | C-02 | Fixtures pass the check or route to review |
| 3 | O-02 | Findings, report, Money agent wording | O-01 | Every finding has evidence; every figure matches code |
| 3 | M-01 | Money records and export | S-03 | Partial, reversed and duplicate-payment tests |
| 3 | AG-02 | Owner copilot and weekly brief | AG-01, K-01, M-01 | Copilot evals pass; every answer cited |
| 3 | Q-01 | Safety screen, incident record, static safety page | K-01 | Hazard recall with confidence bound; page works with the app down |
| 5 | P-01 | Privacy programme in product | S-03 | Retention tests; access-request drill |
| 5 | P-02 | Billing and owner-minute instrumentation | S-02 | Pilot owners can be charged; minutes recorded |
| after C | R-01… | Executor with sandbox email; tenant page and intake; tradie links; safety template sending | Checkpoint C | See [workflows.md](workflows.md) W6, W8 |

## 5. Risks

| Risk | Response |
| --- | --- |
| Building ahead of evidence | Foundation first; MVP features follow what discovery shows; no feature without an experiment that needs it |
| Too few NSW owners reachable | Start the list in Step 1; lean on warm introductions; book meetings ahead |
| The edge is not real | Run the matched benchmark early; respect the kill criterion |
| Counsel says a core behaviour needs a licence | Owner-side design; partner with a licensed agent if needed |
| Tenant data mishandled in forwarded emails | Redaction, minimisation and retention jobs before Checkpoint B; any incident pauses the pilot |
| Agent quality or cost | Evaluation gates per agent; template parsers and small models first; cost tracked per property |
| Founder capacity | Cut scope before safeguards; review progress weekly |

## 6. Open founder decisions

1. How owners pay during the pilot, and which entity contracts with them.
2. Test price points for the pilot ([go-to-market.md](go-to-market.md) §7).
3. Budget before revenue: counsel, insurance, incentives for interviews and audits.
4. Who owns support and incidents.
5. After the pilot: stay owner-side, or pursue tenant-facing features.
