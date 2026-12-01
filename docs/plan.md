# Plan: December 2026 to the end of the Sydney window

**The constraint that shapes everything:** the founders are in Sydney for about two months from January 2027. Discovery, counsel, the paid pilot and the go, pivot or stop decision all have to fit in that window. December is for preparation, remote discovery and building the parts of the product every outcome needs.

Two calendar facts to plan around:

- Australia's summer holidays run from late December to late January, so recruiting and meetings will be thin until about Australia Day (26 January). Use early January for building and for contacts you already have.
- Sydney is 19 hours ahead of Los Angeles in summer. A 2 pm LA call is 9 am the next day in Sydney, which suits remote interviews in December and support after the window.

## 1. Next 7 days

| # | Task | Done when |
| --- | --- | --- |
| 1 | Accept or edit the decision records: [ADR-0001](decisions/ADR-0001-market.md) (NSW, accepted), [ADR-0002](decisions/ADR-0002-edge-and-first-release.md) (edge and first release), [ADR-0006](decisions/ADR-0006-repo-ip-and-roles.md) (repo, IP, roles) | Both founders' names on each |
| 2 | Make the repository private before pushing this base | Setting changed |
| 3 | Write down departure and return dates, weekly hours per founder, and who owns support and incidents | Recorded in ADR-0006 |
| 4 | Email two or three NSW tenancy and privacy lawyers for a fixed-fee scoping memo on the [counsel questions](nsw-rules.md#5-questions-for-counsel), meeting in your first week in Sydney | Engagement letter received |
| 5 | Build a list of 40 NSW owners to approach (family, friends, friends of friends, investor communities, accountants and brokers) | List with source and status |
| 6 | Finalise the interview script and the E0 consent and redaction instructions | Both founders agree |
| 7 | Create synthetic NSW fixtures: two leases, a management agreement, six statements from different layouts, 30 tenant emails including a pet application, a smoke-alarm fault and a water-ingress case | Committed under `tests/fixtures/` |
| 8 | Sign up for LORDLY (iPhone needed; check whether an Australian App Store account is required) and Landlord Wise; record the onboarding time on the synthetic portfolio | First benchmark rows recorded |
| 9 | Decide how pilot owners will pay (US entity invoice vs Australian set-up) with an accountant; confirm privately what business activity each founder's visa allows in Australia | Decision noted |

## 2. Timeline

| When | Engineering | Discovery and commercial | Legal and operations | Exit check |
| --- | --- | --- | --- | --- |
| **Dec, weeks 1–2** (US) | S-01 to S-04: scaffold, CI, passkey auth, isolation suite, records schema, event and outbox tables | E1 remote interviews (target 10); E0 with the first 3 owners | Counsel engaged; privacy policy and collection notice drafted | Gate 0 |
| **Dec, weeks 3–4** (US) | C-01 inbound capture; C-02 extraction and review UI; O-01 statement parser on E0 layouts | E0 to 5 owners; benchmark first pass | Privacy impact assessment draft; retention schedule | Gate A for features beyond the shared core |
| **Holiday period** | D-01 deadline engine with the starter rules (draft, unreviewed); case and decision screens; money records (manual/CSV) | Light-touch contact with E1 people for January meetings | Payment set-up | Internal demo on synthetic data |
| **Sydney weeks 1–2** | Fixes from counsel; R1 hardening; export; owner-time instrumentation | In-person interviews; recruit pilot owners (target 15 to get 10) | Counsel scoping memo; rules marked reviewed or blocked | **Gate B** |
| **Sydney weeks 3–6** | Weekly releases; regression tests from real failures (redacted, with permission) | E2 paid pilot (10–20 owners); E4 baseline; matched benchmark complete; E5 two channels | Weekly safety, privacy and support review | Edge kill criterion checked |
| **Sydney weeks 7–8** | Stabilise; runbooks; remote support set-up | E2 month-2 payments; E3 readiness reviews; E6 cohort continues | Decide R3 path with counsel | **Window decision** |

R3 (tenant-facing messaging) is **not planned inside the window**. It needs Gate C, which depends on the counsel memo, the pilot evidence and an operating plan that works after you leave.

## 3. Gates

**Gate 0: thesis (mid-December).** ADR-0001, ADR-0002 and ADR-0006 accepted; counsel engaged; E0 under way with at least 3 owners; at least 10 E1 interviews booked or done; benchmark first pass started.

**Gate A: build beyond the shared core (late December).** The shared core (auth, isolation, records, capture, extraction, events) is needed by every outcome and can start now on synthetic data. Statement oversight and deadline features go ahead once E0 shows at least 3 of 5 owners acting on something found. If E0 is weak, put the effort into capture and deadlines and keep oversight as a free hook.

**Gate B: real owner data (Sydney week 2).** All of the following:

- How owners will pay is decided, and they can be invoiced
- Privacy policy, collection notice, privacy impact assessment and retention jobs are in place
- Counsel memo received, with any rule not reviewed blocked in the product
- Isolation, injection, invariant and deadline suites are green
- No outbound adapter exists in the build
- Only consented owners

**Gate C: tenant-facing beta (after the window, if ever).** All of the following:

- Counsel-approved action allowlist enforced by the executor
- NSW privacy obligations operational
- Safety activation gate and a live-phone drill
- E2 shows at least 5 paying owners and E4 shows a material win
- Security review and incident runbook done
- A support plan that works from the US

**Gate D: automation and Gate E: scale.** Per-intent evidence with confidence bounds, owner and tenant outcomes, lawful permission, staged rollout and a kill switch; then payback under 6 months per customer, at least 80% retention at 90 days, and a matched-test win.

No gate can be waived by a model score, a demo or a deadline.

## 4. Backlog (dependency order)

| Order | ID | Deliverable | Depends on | Acceptance |
| ---: | --- | --- | --- | --- |
| 1 | S-01 | Repo scaffold, CI (typecheck, lint, tests, migration check), synthetic seed, Postgres queue spike | none | Clean checkout builds and tests; queue survives worker restart |
| 2 | S-02 | Passkey auth, workspaces, property scoping, server-side RLS role | S-01 | Isolation suite passes on client and server paths |
| 3 | S-03 | Records schema: property, authority version, tenancy, lease version, party, document, evidence, fact, asset | S-02 | Schema tests; composite workspace keys |
| 4 | S-04 | Events, outbox, audit, action schema with a fake executor only | S-03 | Stale, replay, unknown and materiality tests |
| 4a | AG-01 | Agent runtime: definitions, read-only scoped tools, proposal schemas, validation, `agent_run` audit, eval harness ([intelligence.md](intelligence.md)) | S-04 | Proposal validation and scoping tests; eval harness runs in CI |
| 5 | C-01 | Inbound capture: per-property address, sender allowlist, hashing, private storage, dedupe | S-03 | Spoofed sender held; duplicates idempotent |
| 6 | C-02 | Classification, extraction, review UI with source beside value | C-01 | Core-field accuracy measured on fixtures; no silent overwrite |
| 7 | D-01 | Deadline engine: rule store, `getRule`, date maths, obligations, warnings, sweep; starter rules as unreviewed drafts | S-04, C-02 | Boundary-date tests; unreviewed rules visibly marked |
| 8 | K-01 | Cases: repair and strata states, decision cards (drafts only), evidence | D-01 | Golden e2e: pet application to closed; repair to confirmed |
| 9 | O-01 | Statement parser (template-first), printed-totals invariant, agreement terms | C-02, E0 layouts | All fixtures pass the invariant or route to review |
| 10 | O-02 | Findings engine and owner report, figure-checked wording | O-01 | Every finding has evidence |
| 11 | M-01 | Money records: rent schedule, CSV import, allocation, expenses, export | S-03 | Partial, reversed and duplicate tests |
| 12 | P-01 | Privacy programme in product: notices, retention and deletion jobs, access-request export | S-03 | Retention tests; access drill |
| 13 | P-02 | Billing by invoice; owner-minute instrumentation | S-02 | Pilot owners can be charged; minutes recorded |
| 13a | AG-02 | Owner copilot v0 ("Ask your property") and weekly brief | AG-01, K-01, M-01 | Copilot eval: ≥95% correct and ≥95% correct abstention; every answer cited |
| 14 | Q-01 | Safety screen (rules) and incident record for owner alerting; static safety page generator | K-01 | Hazard set recall with confidence bound; page works with the app down |
| later | R-01…R-05 | Executor with sandbox email; tenant page; tenant intake pipeline; tradie links; safety template sending | Gate C | See [workflows.md](workflows.md) W6, W8 |

## 5. Risks

| Risk | Mitigation | Trigger to act |
| --- | --- | --- |
| Too few NSW owners reachable during the holidays | Start the list now; lean on warm introductions; book January meetings in December | Fewer than 10 interviews by Sydney week 1 |
| Edge is not real | Matched benchmark early; kill criterion | Competitor matches 4 of 6 edge scenarios |
| Counsel says a core behaviour needs a licence | Owner-side-first design; partner with a licensed agent if needed | Memo conclusion |
| Privacy mishandling of tenant data in forwarded emails | Redaction, minimisation, retention jobs, privacy impact assessment before Gate B | Any unauthorised disclosure stops the pilot |
| Pilot depends on founders being in Sydney | R1 is owner-side only; support from US hours overlaps Sydney mornings | No remote support plan by week 7 |
| Founder capacity | Weekly hours written down; scope cut before safeguards are cut | Two missed weekly goals in a row |
| Building ahead of evidence | Gates; shared core first; features after E0 | Feature work that no experiment needs |

## 6. Open founder decisions

1. Exact Sydney dates, and whether either founder stays longer.
2. How owners pay during the pilot, and which entity contracts with them.
3. Test price points for E2 (see [go-to-market.md](go-to-market.md) §7).
4. Budget before revenue: counsel, insurance, incentives for E0 and E1 participants.
5. Whether to pursue tenant-facing features (R3) after the window, or stay owner-side.
6. Who owns support and incidents, and their hours.
