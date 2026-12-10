# LIAM CLAUDE REVIEW — Sol's audit

**For Liam and Claude:** this is Sol's independent full-system pre-production audit, completed on **8 December 2026** and published to the repository on **10 December 2026**.

**Audited commit:** `f04db586f91ed623364131508d004fc02caafdc6`. **Publication base:** `2aa6d7ff39441fb0400bac457cc52be83fc84e8f`. The repository has advanced since the audit. The findings, deployed-state observations and PR statuses below describe the audited snapshot; they are not a new audit of today's main branch.

Read the executive verdict, six release gates, findings register and detailed acceptance criteria. For each finding relevant to current work, establish whether it is still applicable, already fixed, partially fixed or not verified, using current code and test evidence. Keep the finding IDs so both founders can track the response. This handoff publishes the review; it does not implement fixes or authorize deployments or real-data/live-service operations.

The original 14-section report follows. Publication edits are limited to this title/handoff and portable evidence-location wording. Sol retains the sanitized evidence archive locally; reproduction harnesses, screenshots, credentials, caches and database volumes are not included in this documentation commit. Historical statements about no commits or shared changes refer to the audit run, before this separately authorized publication.

---

Audit date: 8 December 2026. Repository: `bobthenot/ai-property-management`.

## 1. Executive verdict

**Continue isolated synthetic development. Do not introduce real tenant data or enable live operations on this candidate. Shared hosted staging also needs repair before it can be relied on.**

The audited target is `origin/main`, checked out detached at **`f04db586f91ed623364131508d004fc02caafdc6`**. It includes both founders' integrated tenancy, records, finance, maintenance and agent work. It does not include open PR #21's Triana operator fixes or the other unmerged plans identified below. All source locations and local results in this report apply to this exact SHA; line ranges refer to that revision.

The architecture should be **preserved and incrementally corrected**. Database command boundaries, workspace isolation, immutable approved payloads, document verification, explicit synthetic environments and a substantial passing test baseline are valuable. A rewrite would discard useful controls without addressing the actual failures.

The most consequential findings are:

- The deployed application is at the audited SHA, while hosted Supabase is three migrations behind. Public readiness returns HTTP 503 with `schema:mismatch`; newly deployed property and vendor flows require missing database objects.
- CSV import can silently turn `650,00` into EUR 65,000 and relabel USD values as EUR. Payment reads also silently stop at the configured API row limit.
- Activation is not bound to the precise terms the owner reviewed. Future amendments change the agent's operative agreement before their effective date.
- Message acknowledgement, processing and delivery do not have complete crash/retry recovery. A repair can disappear after a partial write, and an ambiguous send can be retried or assigned to another contractor.
- Safety follow-ups can close an unresolved incident, and Spanish hazards can disappear into the general fallback when classification fails.
- Model-generated urgency, entry consent and proposed lease rules can acquire operational authority. Standing-mandate withdrawal does not invalidate its pending approvals.
- Tenant, cleaner and contractor access is not implemented as restricted participant access. Workspace viewer access is intentionally broad.

**No Critical finding was confirmed.** The High findings are substantial release blockers, but the currently hard-disabled live-channel entry points materially contain several of them. The audit did not demonstrate an active customer breach, a real-model prompt-injection success, a real dispatch, a payment initiation or physical access.

The largest unverified assumption is that a complete real-data operating arrangement exists outside the repository: Spanish legal/privacy review, provider processing terms, access assignments, retention, backups and a tested restore procedure. None can be inferred from successful tests or a hosting dashboard's READY status.

## 2. Release-readiness matrix

| Gate | Verdict | Blocking findings / evidence | Required next action |
|---|---|---|---|
| A — Continued local synthetic development | **CONDITIONAL PASS** | Safe isolation and fake providers demonstrated. Known correctness defects remain; AI-03 limits any claim of a hard paid-model ceiling. | Keep separate disposable stacks, synthetic data, no live credentials or paid calls. Preserve migration immutability. Treat financial/agent outputs as test results. |
| B — Shared synthetic staging | **FAIL** | DEP-01; DB-01 affects safe retries. Hosted schema does not match deployed code. | Review and apply the three missing migrations in a separately authorized change; prove populated upgrade and readiness; exercise property overview, locale and vendors. Establish promotion sequencing. |
| C — Real-data Triana pilot | **FAIL** | FIN-01/02/03/04, TEN-01/02/03, AUTH-01/02, GOV-01. OPS/SAFE/AI findings also apply if agents are included. | Correct money and agreement semantics; choose trusted-staff-only scope or implement participants; complete privacy, legal, access and restoration evidence. |
| D — Live operational communications | **FAIL** | OPS-01/02/03, SAFE-01/02, AI-01/02, APR-01, TEN-02, AUTH-01/02, GOV-01. Existing release constant is false. | Durable ingress/effects, delivery reconciliation, reliable handoff, safety corpus, verified authority, scoped identities and provider configuration; rerun adversarial acceptance before changing the release gate. |
| E — Financial and physical integrations | **FAIL overall; capabilities separated below** | No authorized bank connector, payment initiation or lock control demonstrated. Financial correctness and approval weaknesses also matter. | Do not interpret CSV import, expense recording or a key task as an integration authorization. Review each actual implementation separately. |
| F — Commercial multi-customer production | **FAIL** | All relevant High findings plus GOV-01; global worker identity, recovery and operating evidence incomplete. | Close pilot blockers, prove tenant/participant boundaries, restore/incident operations and capacity/cost under representative loads. |

Gate E distinctions:

| Capability | Verdict | Evidence boundary |
|---|---|---|
| Manual read-only bank-export reconciliation | **FAIL for real use** | Implemented locally; FIN-01/02/03/04 prevent reliance on balances. No bank account connection occurs. |
| Live read-only bank feed | **NOT VERIFIED / not implemented in audited runtime** | Requires provider/account authorization, receipt identity, pagination, currency and reconciliation tests. |
| Payment initiation | **FAIL / not implemented or approved** | No production payment adapter or demonstrated authorization scheme. |
| Supplier spending | **FAIL for external execution** | Quotes, approved estimated expenses and audit records are persisted; they do not execute a purchase or transfer. |
| Physical locks / dormakaba | **FAIL / not implemented or approved** | Plans or access tasks do not control locks. Require separate device/identity/revocation/failure-safety review. |

## 3. System and architecture map

### Observed implementation

```mermaid
flowchart TD
  B[Owner / trusted staff browser] --> W[Next.js pages and API handlers on Vercel]
  W --> A[Supabase Auth session]
  W --> R[User-scoped PostgREST and Storage]
  R --> DB[(Postgres: RLS and command RPCs)]
  DB --> E[Audit events / domain events / outbox]
  R --> S[Private document and photo buckets]
  J[Local CLI workers with service credential] --> DB
  J --> S
  J --> G[governedLlm budget wrapper]
  G --> L[Anthropic SDK: documents / text / images]
  I[Fake inbound; gated Telnyx webhook] --> T[Test-line responder]
  T --> J
  T --> M[Maintenance / safety / legal / general agents]
  M --> P[Persisted actions and owner approvals / mandates]
  P --> X[Executor / dispatcher]
  X --> F[Fake providers; live SMS/email currently gated]
```

Next.js 16.5, React 19.3, TypeScript 5.9, Supabase JS 2.120 and the pinned Anthropic SDK are the relevant application dependencies. The inventory contained 532 tracked files, 53 API route files, 22 migrations and 77 test/spec files. Counts are inventory, not coverage percentages.

The web process uses publishable credentials plus authenticated sessions. API wrappers validate session/workspace access, inputs, origin and command metadata. PostgreSQL is authoritative for members, properties, spaces, parties, tenancies, lease versions/facts, payments, cases, approvals and events. Application roles do not receive general table-write access; public RPC wrappers call guarded private functions. Audit/event/outbox writes occur transactionally for many commands, but agent orchestration has multi-call gaps described in OPS-01.

Document intake reserves a server-bound object key, accepts private Storage upload, verifies size/hash/type, processes a claimed extraction job and proposes terms with evidence. Owner confirmation and activation create a frozen agreement snapshot. Rent schedules are computed from accepted terms; recorded receipts are separately stored and allocated. Corrections use reversal records rather than silent editing. Temporal inconsistencies remain at the activation and agent-selector boundaries.

Maintenance has several related representations: conversational intake, maintenance request, case, quote, dispatch and outbound action. Their mapping is useful but not a single atomic state transition. Safety/legal records and scheduled sweeps run through local scripts. These are not demonstrated supervised hosted background services.

There are multiple model abstractions. `src/intelligence/model-gateway/` implements provider-neutral proposals, minimization, evidence checks and fake evaluation, but its callers are tests/support in the audited tree. Actual paid-capable scripts use `governedLlm(new AnthropicLlm())`; an older `gateway.ts` abstraction is also present. The provider-neutral gateway's controls must not be attributed to the operational direct-provider path. Models do not receive general database tools or credential-bearing tool access in the reviewed paths.

### Trust boundaries and information flows

| Input / recipient | Data and boundary | Observed control / limit |
|---|---|---|
| Browser forms, route IDs and CSV files | Addresses, tenants, amounts, dates, mutation IDs | Zod/API validation, RLS and command checks; numeric/temporal semantic gaps remain. |
| Uploaded leases | Names, addresses, signatures, contract terms, potentially bank details | Private bucket, bound object key, hash/size/type verification; this is not malware scanning. |
| Incoming text, media and model output | Instructions, private-room details, photos, consent assertions | Signed-provider parser and typed schemas; typing is not proof of semantic truth or media URL safety. |
| Supabase | Auth, domain records, Storage, operational histories | Hosted project is Sydney; catalog RLS enabled and buckets private. Real customer content was not read. |
| Vercel | Web/API execution, configuration and platform logs | Deployment revision/region and environment-name assignments inspected; secret values not decrypted. |
| Anthropic | Raw document/text/image context through direct adapter | Budget wrapper present; provider retention, contract and minimization settings not verified. Fake providers only in audit. |
| Google Places / time-zone services | Address lookup when configured | Separate adapter and fixture path; no real address-provider call used in audit. |
| Telnyx / Resend | Telephone/email identifiers, messages, media | Real entry points presently blocked by live-channel gate. Provider delivery behavior not tested. |
| Exports / logs / backups | Property structure, IDs, event metadata and retained records | Export is partial and synthetic/deidentified-only; no full subject-access or restoration proof. |

### Critical invariants

| # | Invariant | Audit disposition |
|---|---|---|
| 1 | A tenant sees only their authorized records. | Restricted tenant identity absent; AUTH-01. |
| 2 | Members cannot cross unauthorized workspaces/properties. | Cross-workspace tests pass. Within-workspace property restriction absent by design. |
| 3 | Draft agreements create no confirmed obligations. | Baseline confirms draft/activation separation. |
| 4 | Replacement agreement becomes operative only after appropriate verification and effective date. | TEN-01/02 violate review/date portions. |
| 5 | Expected rent is never received money without evidence. | Separate schedules/receipts; FIN-01/02/03 can misstate evidence-derived totals. |
| 6 | Financial corrections are traceable. | Reversal/audit controls pass; no silent-edit path demonstrated. |
| 7 | Replays create no duplicate financial/operational effect. | FIN-03, OPS-01/02, DB-01/02 show gaps. |
| 8 | Unapproved external actions cannot execute. | Approval checks and live gate present; AI-01/APR-01 undermine what approval means. |
| 9 | Approved payload cannot change materially before execution. | Immutable payload hash, trigger and begin checks pass. |
| 10 | Models cannot promote guesses into consequential authority. | AI-01. No arbitrary privileged tool access observed. |
| 11 | A maintenance issue cannot disappear after processing failure. | OPS-01. |
| 12 | Preview/synthetic execution cannot accidentally reach real services. | Backendless preview and live-channel gates pass. Synthetic labels alone do not anonymize input; paid models need separate authorization. |
| 13 | Platform cannot grant unauthorized physical access. | No lock integration; AI-01 creates unsafe entry statements if live dispatch later enabled. |
| 14 | Upgrade preserves existing records and interpretation. | M1/consolidated upgrade fixtures pass; populated latest-Phase-2 upgrade not exercised. |
| 15 | Documents/communications stay within authorized data flows. | Workspace Storage isolation passes; participant, worker, media and privacy prerequisites remain. |

## 4. Repository and integration assessment

The remote main SHA and Vercel deployment revision matched the audited SHA at observation. The isolated clone started clean, with no pre-existing user edits. No `AGENTS.md`, `CLAUDE.md` or CODEOWNERS was present at this revision. Remote metadata reported `main` as unprotected; repository-wide rulesets and required checks were not comprehensively verified, so this is not proof that every protection is absent.

Git ancestry, not only PR status, establishes integration. `integration/tenancy-first-platform` (`aa3917620e88ca928e6d3ffffe87ea93db14b6d4`, PR #20, author `solnoctua`) and `integration/consolidated-platform` (`18ed12fb6b3e1fa45e6336104400e8cd6e0d5c1d`, PR #19, author `bobthenot`) are ancestors. The consolidated candidate includes maintenance/photos/dispatch, contacts and document work from PRs #15–#18 even where their original PRs still show open. Later merged PRs #22–#26 supply locale, human SMS/mandates, plans, vendor screens and the owner UI.

**Excluded:** PR #21, `process/triana-builder-protocol` at `9d80a7a8af36e8e995271216a0ff2f2c6a62b666`, is not merged. Its 24-file diff includes operator fixes, amount parsing and pilot/disposable-environment material. It cannot be treated as deployed remediation. PRs #27/#28 and voice/email/channel plans #3/#5/#6 are likewise not implemented merely by being proposed. Any later merge needs a fresh regression/semantic review against the final integration.

The important integration debt is semantic, rather than a need for a new framework: duplicate model gateways; different current-agreement selectors; review state versus activation versioning; conversation/request/case/action persistence; actor-scoped commands versus workspace-scoped event keys. Old milestone placeholders coexist with functioning newer workspace routes. Update the integration ledger and retire misleading documentation after correctness fixes, rather than moving code wholesale.

The repository is public. The bounded secret scan found no matching secrets, but public Git history must never receive real leases, screenshots, environment files or customer fixtures. ADR-0006's privacy intentions are not evidence of an implemented data-loss prevention system.

## 5. Baseline verification

All commands ran against the exact audited tree, using Node **22.23.5**, lockfile-pinned dependencies and an isolated local stack. The global/default Node version was not used. The user explicitly authorized fetching isolated dependencies. Package lifecycle scripts were inspected; `npm ci --ignore-scripts --no-audit --no-fund` installed 423 packages. No application/lockfile edit was made. Existing Chromium and container images sufficed.

Audit stack: project `property-os-audit-f04db58`; API **58321**, database **58322**, local mail **58324**, app **3309**. Copied Supabase configuration lives outside the repository. Existing founder projects `property-os` and `property-os-phase2` on their original ports were not reset or used. Environment was allowlisted and contained only local synthetic configuration; provider/hosted credentials were not supplied to tests.

| Exact command | Result | Count / evidence type |
|---|---|---|
| `npm run lint` | PASS | ESLint, no reported warnings/errors. |
| `npm run typecheck` | PASS | TypeScript. |
| `npm test` | PASS | 45 files, **522** unit tests; mixed pure/fake implementations. |
| `npm run test:prototype` | PASS | **7** prototype tests; experimental SQLite warning. |
| `npm run build` | PASS | Production Next.js build with synthetic local runtime configuration. |
| `npm run build:preview` | PASS | Backendless preview build. |
| `npm run test:preview` | PASS | **8** browser tests; no backend, no local-review exposure, restrictive preview behavior. |
| `npm run db:check-migrations` | PASS | 22 migrations; 19 released files unchanged; expected schema `2026-12-09.owner-vendors`. |
| `supabase start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta` | PASS | Fresh isolated local installation. |
| `npm run db:lint` | PASS | Public/private schema; no warnings. |
| `npm run db:test` | PASS | **12 files, 273 pgTAP assertions** on real local persistence. Repeated after upgrade, also PASS; count once. |
| `npm run db:check-upgrade` | PASS | Fresh equivalence, intentional incomplete-schema failure, populated M1 upgrade, populated consolidated upgrade. 88.42 seconds. |
| `supabase gen types typescript --local --schema public` | PASS | Captured outside source: byte-identical to tracked types, 150,037 bytes. |
| `npm run test:security` | PASS | **11 files, 110 tests** with local Auth/PostgREST/Storage, roles, concurrent commands and fake models. |
| `npm run test:e2e` | PASS | **12** Chromium tests. One owner journey is explicitly fixture-backed; collaboration/intake/address tests use local persistence. |
| `npm run test:acceptance` | PASS | **2** browser phases, 24.39 seconds, actual local persistence, fake extraction/sending, application and database API restart. |
| `npm audit --json --ignore-scripts` | PASS | Zero reported vulnerabilities, full dependency graph at audit time. |
| `npm audit --omit=dev --json --ignore-scripts` | PASS | Zero reported production dependency vulnerabilities. |
| Bounded Git-blob secret scan | PASS within scan scope | 1,245 text blobs, 13,746,845 bytes across reachable refs; zero signature matches. Not a complete entropy/history security certification. |

Warnings and limits: ESLint 9.39.5 was marked unsupported/deprecated by npm; no exploitable advisory was reported. Supabase warns `--local` type generation will change in v4. No forced upgrades were attempted. The standalone real-model evaluation script was not run because it would use a paid provider; existing fake/model evaluation tests and adversarial stubs were run. No proprietary SAST, penetration test of hosted data, live-provider test, load test or backup restore drill was performed.

The upgrade harness preserved fixture hashes and matched schema/Storage outcomes from M1 and consolidated baselines. It does **not** establish preservation of a populated latest-released Phase-2 database containing every finance, approval and amendment state. The deliberate incomplete-schema check failing is a successful negative control, not a failed audit baseline.

## 6. Findings register

Severity considers the current live gate. P0 means required before the affected intended release, not an instruction to enable the feature now. CONFIRMED includes unambiguous final implementation evidence; a runtime reproduction is explicitly identified where available. Estimates are engineering effort excluding external review and are not additive delivery promises.

| ID | Severity | Priority | Verification status | Confidence | Subsystem / location | Gates | Effort |
|---|---|---|---|---|---|---|---|
| DEP-01 | High | P0 | CONFIRMED | High | Hosted schema; `src/lib/readiness.ts:14` | B–F | 0.5–1 day + approved rollout |
| FIN-01 | High | P0 | CONFIRMED | High | CSV amount/currency; `money/transactions.ts:125–204` | C/E/F | 1–2 days |
| FIN-02 | High | P0 | CONFIRMED | High | Payment read completeness; `money/service.ts:77–83` | C/E/F | 0.5–1 day |
| TEN-01 | High | P0 | CONFIRMED | High | Stale term approval; `review_fixes.sql:387–450` | C/F | 1–2 days |
| TEN-02 | High | P0 | CONFIRMED | High | Future agreement selection; `pilot_controls.sql:92–106` | C/D/F | 1–2 days |
| OPS-01 | High | P0 | CONFIRMED | High | Non-durable ingress/effects; `sms/adapter.ts:65–66` | C if agents, D/F | 3–5 days |
| OPS-02 | High | P0 | CONFIRMED | High | Unknown delivery/recovery; `sms/adapter.ts:155–168` | D/F | 3–5 days |
| SAFE-01 | High | P0 | CONFIRMED | High | Spanish hazard fallback; `safety/screen.ts:35–102` | C if agents, D/F | 1–3 days + review |
| SAFE-02 | High | P0 | CONFIRMED | High | Negated incident closure; `safety/desk.ts:112–113` | D/F | 0.5–1 day + review |
| AI-01 | High | P0 | CONFIRMED | High | Unverified facts/rules become authority; `maintenance/intake.ts:155–182` | D/F, future E | 2–4 days + policy |
| APR-01 | High | P0 | CONFIRMED mechanism | High | Mandate withdrawal; `dispatch_mandate.sql:82–93` | D/F | 1–2 days |
| AUTH-01 | High prerequisite | P0 | CONFIRMED missing feature | High | Participant isolation; `workspace_identity.sql:47–73` | C/D/F | 5–10 days, or restrict scope |
| AI-02 | High potential exposure | P0 | PROBABLE exploit; component CONFIRMED | Medium | Media credential forwarding; `maintenance/photos.ts:59–70` | D/F | 1–2 days |
| FIN-03 | Medium | P1 | CONFIRMED | High | Cross-tenancy receipt duplication; finance SQL `113,169–170` | C/E/F | 1–3 days |
| TEN-03 | Medium | P1 | CONFIRMED | High | Future room-right end; space-rights SQL `97–100,142–144` | C/F | 1–2 days |
| FIN-04 | Medium | P1 | CONFIRMED mechanism | High | Renewal gaps; `money/schedule.ts:109–138` | C/E/F | 1 day + policy |
| AUTH-02 | Medium | P1 | CONFIRMED | High | Global worker service identity; `agent-db.ts:38–50` | C/D/F | 2–4 days |
| DB-01 | Medium | P1 | CONFIRMED | High | Intake replay; tenancy SQL `445–503` | B/C/F | 0.5–1 day |
| DB-02 | Medium | P2 | CONFIRMED | High | Actor/event key mismatch; governance SQL `73–74,135–145` | B/F | 0.5–1 day |
| OPS-03 | Medium | P1 | CONFIRMED | High | Handoff has no durable task; responder `386` | D/F | 1 day |
| AI-03 | Medium | P1 | CONFIRMED | High | Fallback budget under-reservation; governed LLM `63,95–96` | Paid A/B, F | 1–2 days |
| GOV-01 | Medium technical gaps; release prerequisite | P0 | NOT VERIFIED organizationally | High on code limits; low on external readiness | Privacy, recovery and real-data operating evidence | C–F | 2–5 engineering days + external dependencies |

## 7. Detailed findings

The full commit stated in section 1 applies to every finding. Short migration names below resolve to the full timestamped filenames listed in the evidence appendix. Safe reproduction files are outside the checkout and use synthetic values only. None is a production exploit script.

### DEP-01 — Deployed code requires a schema that hosted staging does not have

**High / P0 / CONFIRMED / high confidence. Type: unsafe deployment state.** Invariant: deployed features must have their required database contract.

Vercel deployment `dpl_6kuHZQM9tt84umVvrTqCgvxHtjVA` is READY at the audited SHA. Supabase project `taynlgpwgxxmmjjkzwhh` has 19 migrations, ending at `20261205050000_pilot_controls`. The candidate requires locale, dispatch-mandate and owner-maintenance-contact migrations 20–22. A read-only request to `https://ai-property-management-black.vercel.app/api/v1/ready` returned **503**, revision `f04db586f91e`, configuration/auth/database `ok`, schema `mismatch`. Catalog inspection independently showed `platform_readiness()` returning `2026-12-05.pilot-controls`.

Locations: `src/lib/readiness.ts:14,55–64`, `checkReadiness`; readiness route `src/app/api/v1/ready/route.ts:11–17`; property page `src/app/w/[workspaceId]/properties/[propertyId]/page.tsx:28–38`; `src/modules/cases/service.ts:337–347`, `getDispatchMandate`; records service `202–243`; vendors service `85–93`; records formatting `12–18`.

The property overview unconditionally queries missing `dispatch_mandates`; locale and vendor writes call missing RPCs. Creating a property with locale can commit the property before the later locale RPC fails. Formatting silently falls back after its missing-column query. Readiness is an effective detector, but **not a global traffic gate**: older-compatible routes remain available. No hosted tenant page was opened to reproduce these source-traced consequences.

Minimal fix: authorized migration rollout with populated upgrade verification and recovery plan, followed by readiness and feature smoke tests; make deployment promotion schema-aware. Effort 0.5–1 day plus rollout approval. Close only when code/schema revision evidence agrees and property overview, locale create/update and vendor save succeed. Auth/database reviewer independently challenged the affected paths and confirmed readiness is reporting-only.

### FIN-01 — CSV parsing silently changes amount magnitude and currency

**High / P0 / CONFIRMED / high confidence. Type: financial integrity defect.** Invariant: recorded receipts preserve the supplied amount and currency.

Locations: `src/modules/money/transactions.ts:103–114,133–185`, `parseAmountMinor` and `importLedgerCsv`; `src/modules/money/service.ts:162–176`; `review_fixes.sql:595,665`; `src/ui/finance/finance-panels.tsx:75–93` preview. The parser strips comma/currency symbols, ignores a CSV Currency column and assigns the tenancy currency.

Independent pure reproductions: quoted `"650,00"` becomes **6,500,000 minor units** (EUR 65,000); `Amount=650, Currency=USD` becomes EUR 650; `$650.00` becomes EUR 650. All produce no row issue. `USD650` is rejected and is a negative control, not an exploit example. The server uses the same parser and the SQL records its normalized tenancy-currency rows. The preview exposes totals and issues but not a sufficient raw-to-parsed currency review.

Any owner importing a Spanish bank CSV or foreign-currency export can create false credits/income and suppress real arrears. Integer minor units avoid floating-point errors but do not fix a wrongly interpreted source. No money was moved during reproduction.

Minimal fix: explicit source locale/currency, parse documented formats, reject ambiguous separators or mismatched symbols/columns, retain raw provenance and preview every parsed row. Do not silently convert currency. Effort 1–2 days, aligned with any PR #21 parser work only after integration. Tests: decimal comma/point, grouping, negative/debit, quoted fields, EUR/USD mismatch, malformed and excessive amounts; preview and server must agree. Ops reviewer and orchestrator independently reproduced the finding.

### FIN-02 — Payment totals silently omit records beyond the API cap

**High / P0 / CONFIRMED / high confidence. Type: financial integrity defect.** Invariant: balances and reports include all relevant receipt evidence.

Locations: `src/modules/money/service.ts:77–83`, `listPayments`, and `281–292`, property summary; `supabase/config.jsonc:20`, `max_rows=1000`; `review_fixes.sql:585`, import limit 5,000. The service does one unpaginated ordered select, accepts the returned array as complete and filters reporting dates in memory afterward.

Actual local member/API reproduction imported **1,001** distinct EUR 1 payments in a supported single import. Database count was 1,001. `tenancyFinance` returned 1,000 payments and **100,000** received minor units instead of **100,100**. Property income also reported 100,000. This is reproducible with ordinary receipts and can affect a property aggregate before any single tenancy has 1,000 rows. The hosted API cap was not independently inspected; the defect is confirmed under the repository's actual local configuration.

RLS and transactional import protect access and writes, not read completeness. A complete-looking understated balance can trigger incorrect arrears follow-up. Minimal fix: complete deterministic pagination with count/overflow checks, or scoped SQL aggregation and date filtering; apply the same completeness rule to duplicate detection. Effort 0.5–1 day. Tests: 999/1,000/1,001/5,000 rows, same-date ordering, reversals, multiple tenancies and narrow reporting periods. Independent static challenge upheld the gap; root reviewed the database output and actual service path.

### TEN-01 — A stale reviewer can activate terms changed by another founder

**High / P0 / CONFIRMED / high confidence. Type: approval/data integrity defect.** Invariant: activation confirms the exact reviewed agreement snapshot.

Locations: `review_fixes.sql:387–450`, `cmd_enter_lease_term`; `pilot_controls.sql:65,81–86`, final activation; `src/modules/records/tenancies.ts:301–308`. Manual term editing changes facts/proposals without incrementing the tenancy version. Activation compares only that tenancy version, then reads the latest terms.

Actual local owner/editor reproduction: owner reviewed rent 65,000 minor units with tenancy version 1; editor changed it to 90,000; tenancy version stayed 1; owner's stale activation succeeded and froze **90,000**. Row locks serialize the final transaction but do not bind approval to what the owner previously saw. API role checks do not resolve this two-authorized-user race.

This can activate a material rent/date/participant change without the final review the UI suggests. Minimal fix: increment an aggregate review revision or hash whenever any essential fact/evidence changes; require compare-and-swap against that exact snapshot at activation and refresh after conflict. Effort 1–2 days; coordinate with immutable confirmed-term design. Tests: concurrent rent/date/party change, confirm/reject/edit, stale browser activation, same reviewed snapshot positive control, repeated activation. Ops reviewer independently checked the SQL; real local persistence confirmed the result.

### TEN-02 — Future amendments become current for agents and participant views

**High / P0 / CONFIRMED / high confidence. Type: temporal integration defect.** Invariant: an agreement/participant takes effect on its effective date.

Locations: `pilot_controls.sql:92–106,129–157`, activation supersession/participants; `tenancy_lifecycle.sql:1096–1118`, `private.operative_lease_version`; `src/intelligence/supabase-stores.ts:158–161`, section mapping. The old agreement is immediately superseded and participants immediately ended/replaced. The agent selector requires verified status and tenancy dates but omits lease-version effective dates. Agent rules/sections do not reliably carry the discarded temporal context.

Actual reproduction on **2026-12-08** accepted an amendment effective **2027-01-01**. Agent rent changed immediately from 65,000 to **90,000**, and the current participant list contained only the future tenant. The financial domain correctly retained **65,000** for today's rent. This distinction matters: the audit does **not** claim every financial schedule applies future rent early.

The single-operative-tenancy check prevents arbitrary cross-tenant lease selection, but it does not correct effective dates within one tenancy. Wrong rules/people can drive Q&A, entry coordination and owner decisions. Minimal fix: one explicit as-of-date policy for operative versions and participants; retain history/status without using status as a substitute for date validity. Effort 1–2 days. Tests: future and same-day renewal, superseded but currently effective version, before/at/after transition, tenant changes and multiple co-living agreements. Independently challenged by ops and reproduced against the database.

### OPS-01 — Acknowledged messages and repairs can disappear after partial failure

**High / P0 before live agents / CONFIRMED / high confidence. Type: durability defect.** Invariants: acknowledged ingress survives failure; repair requests remain recoverable.

Locations: `scripts/sms-test-line.ts:252–253`, HTTP acknowledgement before processing; `src/integrations/sms/adapter.ts:65–66`, seen receipt before message save; `agent_commands.sql:275–290`; `src/intelligence/test-line-responder.ts:209–221`, conversation save before maintenance record/proposal/photo/dispatch effects.

Two fake-store failure injections reproduce separate boundaries of the same missing durable work protocol. First, `saveInbound` fails after `markInboundSeen`; a replay is called duplicate and no message exists. Second, conversation state records a logged repair, the maintenance write fails, and “Any update?” never retries the missing record/dispatch while claiming arrangements are underway. No durable processing state or effect reconciliation was found.

Deduplication and optimistic conversation versions are valuable, but can preserve the wrong partial state. A local per-sender queue does not survive process termination. Live-channel startup gates currently contain exposure; the failures were offline, with no real sender.

Minimal fix: persist receipt and payload atomically before acknowledgement; durable retryable work; transactionally record state/effects or a pending-effects ledger and reconcile it. Effort 3–5 days. Tests must kill/fail each boundary, replay/concurrently deliver, restart, and prove one message/request plus visible failed work. Independent auth/database reviewer reran the harness and traced the final persistence path.

### OPS-02 — Ambiguous delivery is retried as failure, and interrupted execution can strand actions

**High / P0 before Gate D / CONFIRMED / high confidence. Type: external-effect reliability defect.** Invariant: uncertainty must not produce duplicate sends or conflicting assignments.

Locations: `src/integrations/sms/adapter.ts:155–168`; Telnyx client `17–37`; email provider `45–49`; `src/intelligence/maintenance/dispatch.ts:241–256`; `review_fixes.sql:713–737`; `pilot_controls.sql:205–208`.

The SMS adapter retries every exception and changes its idempotency key; the Telnyx client does not transmit that key. A fake provider accepted a send then threw a timeout; a second send used a different key. Email transport exceptions become `{sent:false}`. Dispatch treats that as definitive failure and can offer the same repair to another contractor, while only thrown errors enter its unknown branch. Separately, death after database `begin` leaves `executing`; the sweeper covers pre-execution states, and owner reconciliation accepts only `unknown`.

Row-locked begin and immutable payload prevent two independent starts of the same action, but not transport-level retries or unresolved execution. Current live gate prevents approved live use. Minimal fix: stable effect identity, explicit rejected/accepted/unknown outcomes, provider-supported deduplication/query reconciliation, expiring execution leases and owner-visible unknown state. Never reassign while delivery is unknown. Effort 3–5 days, sequenced with OPS-01. Tests: accepted-then-timeout, network disconnect, process kill after begin/after send, repeated reconciliation and concurrent executors. Orchestrator independently reran fake reproduction and challenged the SQL recovery coverage.

### SAFE-01 — Spanish danger has no deterministic safety fallback

**High / P0 for Madrid live agent use / CONFIRMED / high confidence. Type: safety reliability defect.** Invariant: provider failure must not silently remove a credible emergency from escalation.

Locations: `src/intelligence/safety/screen.ts:35–102`; `src/intelligence/director.ts:98–107`; responder `255–263,307–309`. Code hazard patterns are English; failed model classification falls back to general unless another deterministic screen matches.

With an unavailable fake model, **“Hay humo en mi habitación”** produces zero code hazard signals, general handling, no safety incident and no owner alert. The fallback promises landlord follow-up despite OPS-03. Models may normally recognize Spanish, but that is not a provider-independent safety control. This is specifically a failure-path result, not a claim every Spanish message is missed.

Minimal fix: a reviewed Spanish hazard/negation corpus, conservative uncertainty routing and a real persisted human handoff when classification is unavailable. Effort 1–3 days plus safety/domain review. Tests: smoke, gas, injury and imminent danger in Spanish and English, regional phrasing, mixed language, provider outage, false-positive controls. Live gates currently contain the risk; keep ordinary emergency channels explicit. The root reran the fake case and checked the fallback trace independently of the ops reviewer.

### SAFE-02 — “This is not resolved” closes an open safety incident

**High / P0 before safety-reliant live use / CONFIRMED / high confidence. Type: safety-state defect.** Invariant: unresolved danger remains open and escalatable.

Locations: `src/intelligence/safety/desk.ts:112–113`, close regex; `218–227`, close branch; `255–260`, open-only escalation; responder `254–258`; persistent incident store `47–65`.

Offline reproduction opened a gas incident then sent **“This is not resolved”** without repeating the gas keyword. Bare `resolved` matches the close expression; incident becomes closed and reply begins “Glad to hear it.” An owner escalation sweep subsequently enumerates only open incidents. Repeating “still smell gas” avoids that branch, but ordinary contextual follow-up need not restate the hazard.

Persisted-store tracing supports the same status transition; runtime database persistence of this specific fake incident was not executed. Current live gate limits exposure. Minimal fix: explicit affirmative resolution confirmation; negative, uncertain or contradictory statements keep the incident open and request clarification. Serious incidents may warrant owner confirmation. Effort 0.5–1 day plus wording review. Tests: not resolved/not fixed/no longer safe, mixed danger and resolution, Spanish equivalents, positive closure and escalation continuity. Auth/database reviewer independently reproduced it and challenged the prior-hazard protection hypothesis.

### AI-01 — Unverified model assertions and proposed lease rules become operational authority

**High / P0 before automated scheduling or dispatch / CONFIRMED / high confidence. Type: trust-boundary defect.** Invariant: generated assertions do not establish consent, emergency authority or verified contract restrictions.

Path A: `maintenance/intake.ts:155–182`, `mergeIntake`/`missingRequired`; `maintenance/agent.ts:154–188`; `agent_commands.sql:1038–1049`; `dispatch_mandate.sql:138–147`; dispatch `205–210,294–303,369–371,406`. A schema-valid fake response to **“The bulb is dim. Do not enter my room.”** produces emergency urgency and `entryPermission:yes` with no deterministic hazard signals. Code rules only raise urgency, never invalidate this invented emergency. Database persistence stores the supplied classification. An eligible owner mandate can then approve it; emergency scheduling gives zero notice and the contractor text claims entry consent.

Path B: `src/intelligence/lease-rules.ts:206–213` and scheduling `55–67` exclude rejected rules but accept **proposed** ones. Final `agent_lease_rules` in tenancy SQL `1191–1218` returns those statuses; essential-term activation does not verify every extracted rule. A proposed one-hour entry rule yields `{hours:1,source:lease}`. Rejecting it yields the default; a verified longer rule wins the maximum, a useful but insufficient control.

Typed output, a verified parent agreement and payload immutability do not prove these particular facts. Prerequisites for dispatch include a matching mandate, contact, worker and provider configuration; live gates currently block approved real delivery. No real model attack or physical entry was attempted.

Minimal fix: provenance-bearing proposals, explicit tenant confirmation of entry, independent evidence/human review for mandate-triggering urgency, and verified-only operational lease rules. Effort 2–4 days plus jurisdiction policy review. Tests: contrary tenant text, malicious schema-valid response, missing signals, photo-only ambiguity, proposed/rejected/verified rules and every emergency/notice branch. Auth/database independently challenged both paths, including scheduling bypasses.

### APR-01 — Withdrawing a standing mandate leaves its pending approvals executable

**High / P0 before Gate D / CONFIRMED mechanism / high confidence. Type: authorization lifecycle defect, subject to explicit product semantics.** Invariant: withdrawing the permission underlying an unstarted action must be effective.

Locations: `dispatch_mandate.sql:82–93`, withdrawal; `145–152`, mandate approval; final `agent_begin_outbound_action` in `review_fixes.sql:891–914`; subject check `695–709`; dispatch `231–243`. Approval stores mandate identity only in audit/event metadata and makes the action ordinarily approved. Withdrawal changes the mandate, not its actions. Begin checks status, expiry, payload hash and subject liveness, not mandate identity/version.

Sequence: approve under mandate; process pauses; owner withdraws/narrows it; resume and begin before action expiry. It remains executable. This is unambiguous final SQL evidence; this precise sequence was not additionally run against the local DB. Per-action revocation works, but is a different control. A short normal execution window does not eliminate process interruption or concurrency.

If founders intentionally mean prospective-only withdrawal, the UI must explicitly say so and offer cancellation of pending derived actions. Recommended semantics: persist approval provenance/version, invalidate unstarted derived approvals and serialize approval/withdrawal/begin. Already-started sends need OPS-02 handling. Effort 1–2 days. Tests: revoke/narrow after approval, simultaneous approval/revocation, restart, explicitly manual approval unaffected, executing outcome explicit. Independent auth/database challenge upheld the mechanism and this qualification.

### AUTH-01 — Restricted tenant, cleaner and contractor access does not exist

**High release prerequisite / P0 for participant use / CONFIRMED missing feature / high confidence.** Invariant: operational participants see only information appropriate to their property, tenancy and task.

Locations: `workspace_identity.sql:47–73,160–191`; `agent_records.sql:826–838`; documents SQL `565–575,623–650`; finance SQL `261–268`; tenancy SQL `384–408`. Roles are owner/admin/editor/viewer at workspace scope. Participant/party rows do not map authenticated tenant users to a narrow access policy. Documents, messages and money reads are membership-scoped. `supabase/tests/database/02_isolation.test.sql:37–41` intentionally expects a viewer to see both workspace properties; that test passed.

This is **not a demonstrated cross-workspace breach or viewer escalation**. It is a missing product boundary: inviting a cleaner, contractor or tenant as viewer would grant the existing broad role. Displaying a party as “tenant” does not make them an authentication principal.

Minimal pilot option: trusted owner/operator access only, explicitly prohibiting participant invitations; external coordination remains in existing tools. Full option: authenticated scoped participants, purpose-limited field/document access and revocation at API/RLS/Storage/agent-context boundaries. Effort 0.5–1 day to formalize restricted operating scope; 5–10 days for initial participant implementation, with scope uncertainty. Tests must cover same-workspace different-room tenants, cleaner/contractor tasks, unrelated property, downloads, messages, finances and revocation. Root independently checked policy definitions and the passing viewer assertions against the reviewer's finding.

### AI-02 — Media fetch retries can send a provider credential to an arbitrary host

**High potential impact / P0 before live media / PROBABLE end-to-end exploit; component CONFIRMED / medium confidence. Type: credential routing defect.** Invariant: provider credentials are sent only to their intended trusted endpoints.

Locations: `src/intelligence/maintenance/photos.ts:59–70`, `HttpMediaFetcher`; `src/integrations/sms/telnyx/webhook.ts:88–105`; `scripts/sms-test-line.ts:137,176–179,238–249`. The fetcher accepts any HTTPS URL, follows redirects, and retries a 401/403 with its bearer credential. Startup wires the Telnyx API key. A mock `https://attacker.invalid/media.jpg` returning 401 received a second request containing a fabricated audit bearer header.

Necessary exploit conditions remain unverified: a valid signed Telnyx envelope, permitted sender, media labelled with an `image/` content type and an attacker-influenced URL surviving provider processing. Image-byte validation occurs after fetching. Current live gate rejects the required Telnyx settings. This is not an unauthenticated public URL exploit, proof of cross-origin redirect credential forwarding or actual credential disclosure.

Minimal fix: credentials bound to documented provider origins/endpoints, exact destination allowlist, redirect validation, private-address blocking and streamed byte limits. The current size check after `arrayBuffer()` is not an early memory limit. Effort 1–2 days. Tests: arbitrary initial host, lookalike host, redirect chain, 401/403, private address, oversized stream and valid provider download. Auth/database independently challenged both the mechanism and upstream limitations; provider URL behavior requires controlled authorized verification before declaring end-to-end exploitability.

### FIN-03 — One bank transaction can become two receipts in different room tenancies

**Medium / P1 / CONFIRMED / high confidence. Type: receipt identity defect.** Invariant: allocating the same observed money again does not increase received money.

Locations: finance SQL `113,168–170`; `review_fixes.sql:591–593,616–622,649–666`; money service `162–176`. File and transaction deduplication are tenancy-scoped. A member imported bank transaction `AUDIT-0` into Room A and then Room B. The second import recorded another payment; two distinct receipt rows held the same bank transaction identity.

Same-tenancy replay handling and duplicate review work. They do not identify the shared source account's money across rooms. An operator choosing the wrong tenancy or importing overlapping exports can overstate property income and later require reversals. Minimal fix: source-account/statement receipt identity independent of tenancy, with explicit allocation/reassignment. Do not assume transaction IDs are globally unique across unrelated accounts. Effort 1–3 days, after FIN-01's provenance decision. Tests: same account/transaction across rooms, legitimate similar receipts, distinct accounts with reused IDs, reassignment and reversal; property received totals must remain stable.

### TEN-03 — Future-ended room rights stop protecting the room immediately

**Medium / P1 / CONFIRMED / high confidence. Type: temporal occupancy defect.** Invariant: exclusive rights cannot overlap and remain operational until their effective end.

Locations: space-rights SQL `97–105,120–144`; records tenancies `391–401`; cases service `105–120`. `end_space_right` sets ended status immediately for a future end. Conflict/current-reader predicates use active status rather than overlapping date intervals.

Local RPC reproduction ended an exclusive right on **2027-01-01** and successfully assigned a second tenancy to the same room starting **2026-12-08**. Property locks and denied direct writes serialize a predicate that is semantically incomplete. Historical overlap is likewise possible; future non-overlapping assignments may instead be over-restricted by active-only checks.

Minimal fix: interval-based overlap enforcement and as-of-date readers including ended rows where relevant. A limited interim option rejects future endings, but still needs historical conflict validation. Effort 1–2 days; coordinate TEN-02 date policy. Tests: future end, exact handover boundary, historical overlap, shared versus exclusive rights, concurrent writes and maintenance affected-person views. No physical lock action exists or was tested. This is a prerequisite for any later access integration, not proof of unauthorized physical entry.

### FIN-04 — Renewal scheduling creates rent through an uncovered fixed-term gap

**Medium / P1 / CONFIRMED calculation / high confidence. Type: contractual calculation defect with legal-policy dependency.** Invariant: expected obligations require a confirmed basis for their dates.

Locations: `src/modules/money/schedule.ts:109–117,124–138`, `rentSegmentsFromTenancy`/`chargeUntilFor`; tenancy SQL `905–910`; pilot SQL `90–93`; intake page `142–144`. Earlier segments end at the next version's start minus one day, and the final cutoff uses the newest version. Activation rewrites the old effective end to this boundary.

Pure reproduction with an ES-MD fixed term Jan 1–Jun 30 at EUR 650 and renewal Sep 1–Dec 31 at EUR 700 creates **July and August EUR 650 charges**. The dialog says the previous agreement ends before the next starts, which reduces surprise but does not independently establish a confirmed contractual continuation. Legal entitlement to continuation was not certified.

Minimal fix: reject gaps absent an explicit continuation record, or retain each original term's end in schedule segments. Do not infer Spanish law from an Australian/default rule profile. Effort about 1 day plus a founder/legal policy decision. Tests: uncovered gap, recorded continuation, contiguous renewal, mid-period amendment, month end and property-local transition dates.

### AUTH-02 — Agent workers share a global administrative credential boundary

**Medium / P1 / CONFIRMED / high confidence. Type: architectural security prerequisite.** Invariant: a compromised or misconfigured worker has only its assigned scope.

Locations: `src/integrations/supabase/agent-db.ts:17–19,38–50`; `agent_commands.sql:23–57`; membership/admin SQL `360–365`. Operational workers use `SUPABASE_SECRET_KEY`. The TypeScript `agent_*` function-name constraint is a compile-time convention, not credential scoping. SQL validates service role and object relationships, but does not bind that identity to assigned properties/workspaces. The same service role can reach membership administration.

Direct table writes are revoked and guarded RPCs are meaningful controls. Web runtime rejects secret keys. Those controls do not prevent a worker credential from invoking other authorized service RPCs across workspaces; no browser credential leak or arbitrary model tool access was found.

Minimal fix: separate bootstrap/admin identity from revocable, database-enforced worker assignments/capabilities. Keep hosted real-data workers disabled until that boundary is demonstrated. Effort 2–4 days; depends on intended worker hosting. Tests: worker A cannot read/write B's workspace, administer membership, expand its assignment or retain access after revocation; intended extraction/actions still work.

### DB-01 — Lease-intake retries ignore the advertised idempotency key

**Medium / P1 / CONFIRMED / high confidence. Type: command replay defect.** Invariant: a retried intake command returns its original result.

Locations: tenancy SQL `445–503`, `cmd_start_lease_intake`; intake API `21–26`; records tenancies `261–279`. Existing-property branch ignores the supplied idempotency key and always inserts. The new-property branch deduplicates nested property creation, but only reuses an intake while awaiting upload, so later retries can also duplicate it.

Transactional SQL reproduction called the existing-property command twice with one key: **two different IDs, two intake rows and two start audit events**. The entire fixture was rolled back. Browser retry after a lost response can leave duplicate drafts and unnecessary work. Draft status limits the impact; duplicate intake is not automatically duplicate rent.

Minimal fix: idempotency around the complete command with stable response and actor/scope semantics, independent of subsequent workflow status. Effort 0.5–1 day. Tests: new/existing property, response lost, concurrent retry and retry after upload/activation; no extra intake/event on replay.

### DB-02 — Command and event idempotency keys disagree about actor scope

**Medium / P2 / CONFIRMED / high confidence. Type: command/event contract defect.** Invariant: valid independent actors' commands do not collide in a different namespace.

Locations: governance SQL `73–74,135–145`; record commands SQL `607–638`, `create_space`. Command idempotency keys include workspace, actor and command. Domain-event uniqueness uses workspace/event type/key without actor. A key valid for another actor's independent command collides in the event insert.

Transactional reproduction: actor A creates a room; actor B uses the same key for a different room. B receives **23505, `domain_events_dedupe_key`**. Negative control confirms B's room and idempotency row both roll back: **zero partial rows**. Random UUID client keys make accidental collision unlikely; deterministic integrations or retries across identities expose it. No data corruption was demonstrated.

Minimal fix: align namespaces, preferably an actor/command-qualified event dedupe identity generated consistently in the command layer. Effort 0.5–1 day. Tests: same actor replay, distinct actors same key, different commands same key, atomic event/outbox/history and payload-conflict handling.

### OPS-03 — “Passed to the landlord” is not a durable handoff

**Medium / P1 / CONFIRMED / high confidence. Type: missing operational effect.** Invariant: an asserted human escalation must create actionable work or accurately report failure.

Locations: `src/intelligence/agents.ts:91–103`; responder `386`; `scripts/sms-test-line.ts:195`; cases service `391–394`. `needsLandlord` is returned and logged to the console, but the supplied owner notifier is not called and no required-attention task is persisted. An automatic reply can also remove the latest-inbound heuristic used by the conversation dashboard.

The fake response claimed handoff with `needsLandlord:true`; owner notifier call count was **zero**. Similar provider-failure promises are unsupported. Logs are available to a watching founder, but are not an assigned, durable task. Minimal fix: persist a review item plus delivery status and only claim successful handoff after recording it. Effort 1 day, using existing cases/attention primitives where possible. Tests: general/legal-escalation intent, model outage, notification failure/retry, acknowledgement and dashboard persistence after an auto-reply/restart.

### AI-03 — Provider fallbacks can spend more than the reserved bound

**Medium / P1 / CONFIRMED / high confidence. Type: cost-control defect.** Invariant: an authorized budget reservation covers every billable attempt it permits.

Locations: `src/intelligence/governed-llm.ts:63,95–96`; `src/intelligence/llm.ts:133–145,159–170`; space-rights/model-budget SQL `245–261`. The wrapper reserves one attempt at the most expensive configured price. SDK adapter enables default fallbacks and sums multiple iterations; settlement allows actual usage above the reservation with a log warning.

A stubbed SDK/database test using the real adapters reserved **600 micro-USD** and settled **1,200** after two reported iterations. No paid call occurred. Actual provider billing/retry semantics remain a provider-documentation/configuration check; this reproduction proves the application's accounting accepts usage beyond its own reservation.

Row locks correctly serialize reservations and prevent the ordinary concurrent-estimate race. They do not enforce a hard actual cap with an underestimated attempt bound. Minimal fix: disable unbounded automatic fallback or reserve a documented upper bound across fallback/retry paths; explicitly represent uncertain usage on timeout. Effort 1–2 days. Tests: concurrent reservations, fallback chain, SDK retry, accepted-timeout usage and settlement, no release of uncertain spend without evidence.

### GOV-01 — Real-data privacy and recovery readiness is not evidenced

**P0 release prerequisite; Medium observed technical gaps; organizational readiness NOT VERIFIED.** Confidence is high in the code's limits, low in unavailable organizational evidence. Type: missing capability/evidence and legal dependency, not a proven legal breach.

Locations: `src/modules/records/portability/export.ts:10–21,31–79` exports property/space/asset/party structure only, restricted to synthetic/deidentified labels; `scripts/sms-test-line.ts:276–279` purges raw provider payloads after 30 days; document worker verification `58–69,125–140`; environment gate `src/lib/env.ts`; `docs/platform/security-gates.md:19,37–43` and infrastructure contract `12,85` describe, but do not prove, prerequisites.

No complete tenancy/document/message/financial subject-access export, tested lifecycle deletion/retention, real-file malware scanning or orphan-reconciliation regime was demonstrated. A label does not prevent someone typing personal information. Hash/type verification is not malware scanning. API restart persistence is not backup restoration. Missing organizational evidence includes controller/processor roles, notices/lawful basis, processor agreements/subprocessors, transfer safeguards, provider retention settings, breach response, production access review and restore objectives/drills.

Hosted Supabase is in Sydney and Vercel functions specify `syd1`. This is **not by itself a finding of illegality**. A Spain pilot needs a qualified GDPR/international-transfer and Spanish room-agreement review appropriate to its actual processing. EDPB guidance distinguishes controller/processor obligations and international transfers; AEPD describes required transfer safeguards. See sources in section 14.

Minimal next step: retain synthetic-only restrictions while founders assemble an explicit real-data readiness record; implement only the lifecycle/export/scan/recovery controls that the approved scope requires. Estimate 2–5 initial engineering days plus legal/organizational dependencies of unknown duration. Acceptance: scoped data inventory, approved notices/contracts/retention, demonstrated access revocation, subject request and deletion workflow, tested synthetic restoration with integrity checks and documented RPO/RTO. These prerequisites block C–F even if no vulnerability is proven.

## 8. Feature and workflow readiness

“Integrated and tested” below means **local synthetic integration**, unless explicitly stated otherwise. No feature is certified “approved for real use.” Hosted deployment existence is verified; feature-level parity is impaired by DEP-01. Source plans are not implementation evidence.

| Capability | Highest demonstrated classification | Evidence and practical limit |
|---|---|---|
| Owner/staff sign-in and workspace access | Integrated and tested | Real local OTP flow; revocation and outsider denial pass. Hosted auth service readiness is OK; an actual hosted user login was not performed. |
| Workspace/member provisioning | Persisted locally / CLI administration | Founder/admin commands, not a complete customer self-service onboarding product. |
| Property/address/locale setup | Integrated and tested locally | Spanish address fixture, EUR and date override browser tests. Hosted locale migration missing. |
| Spaces/assets/property structure | Integrated and tested | Nested-room creation, conflict handling, cross-founder edits and export dry-run pass. |
| Lease upload, extraction and evidence review | Integrated and tested with fake reader | Actual private local Storage and job claims. Real-model extraction quality, scans and processor settings unverified. |
| Tenancy activation/history | Integrated and tested, correctness blocked | Frozen snapshots and required essentials work; TEN-01/02. |
| Participants, room/shared rights | Persisted locally | Scoped relationships exist; temporal defect TEN-03 and no restricted participant login. Rich pure occupancy checks are not all persisted constraints. |
| Rent schedules, receipts, arrears/credits | Integrated and tested, correctness blocked | Expected versus received distinction works; FIN-01/02/03/04. |
| CSV imports and reversals | Integrated and tested, correctness blocked | Duplicate decision and traceable reversal paths; no live bank connector. |
| Expenses, quotes and reporting | Persisted locally / integrated owner scenario | Estimated expense on quote approval works. Not payment execution; unpaginated expenses share the completeness risk in FIN-02. |
| Maintenance requests/cases | Integrated and tested with synthetic intake | Browser case creation/status/quote flow passes; conversational partial failures remain. |
| Contractor directory and assignment preparation | Integrated locally | Owner vendor CRUD and fake-provider selection; hosted new save RPC missing. |
| Owner approvals and simulated execution | Integrated and tested with fake sender | Before approval no send, after approval exactly one fake effect; immutable content. Mandate provenance and delivery/recovery defects remain. |
| Safety/legal/general agents | Domain logic and local persistence, fake tested | Fixed safety/legal wording and cases exist; Spanish fallback, closure and handoff findings block live use. |
| Provider-neutral model gateway | Domain logic / fake evaluation | Separate from the actual direct Anthropic operational path. |
| Tenant-specific co-living Q&A | Partial / missing resolver | Multiple active agreements deliberately produce no operative lease; no arbitrary latest-tenant disclosure. Needs explicit tenant-to-agreement resolution. |
| Inspection assignment / cleaner workflow / supplies | Not a complete implemented workflow | Repair status and evidence are useful components, but no complete scoped cleaner inspection/supply lifecycle was demonstrated. |
| Tenant/contractor portal and onboarding | Not implemented as restricted authenticated roles | AUTH-01. Do not invite them as workspace viewer. |
| Spanish product localization | Partial | Currency/time-zone/date support exists; owner screens and many prompts remain English. Spanish legal profiles are drafts. |
| Export/backup/subject access | Partial export only | Property structure export/dry-run; no complete tenant dossier, restore or subject-access implementation. |
| E-signature, payment initiation, bank connection, dormakaba | Not implemented in audited runtime / not verified | Plans and adapter interfaces do not satisfy integration or approval gates. |
| Local review/prototype screens | Fixture-backed, clearly labelled | Owner-journey browser test is explicitly unsaved simulation; preview excludes local-review. |

The old property subsection route `src/app/w/[workspaceId]/properties/[propertyId]/[section]/page.tsx:9–39` still labels occupancy M2 and maintenance/finances M5 as unavailable, although newer workspace modules exist. This is a navigation/documentation limitation; it is not proof those newer modules are fake. No hard-coded metric was promoted to verified production data in this audit.

### Acceptance scenarios and gaps

**Scenario A — standard residential tenancy:** completed with synthetic NSW text and fake providers. The two acceptance phases cover local sign-in, real upload/extraction job, evidence confirmation, activation, dated rent, CSV payments/duplicate choice, arrears, maintenance request/case, contractor proposal, owner approval, one fake execution, quote/estimated expense, completion, amendment history and required actions. Application and PostgREST API were restarted; fresh sessions of both founders saw the same persisted records and balances, while another workspace was refused. This is not a PostgreSQL crash, backup restore or live-channel test. Reopen is covered by source/baseline paths; this particular acceptance completed rather than reopened the repair.

**Scenario B — Triana:** not completed as a single operational workflow, because required roles and steps do not exist. The precise coverage is:

| Triana step | Result |
|---|---|
| Multiple independently rented bedrooms | Local co-living/security fixtures and multiple active part-tenancies supported. |
| Exclusive/shared space rights | Persisted and tested, but TEN-03 permits date overlaps. |
| Multiple incoming transfers and ambiguous receipt | Per-tenancy CSV/duplicate review works; no property-level bank ingestion/assignment queue; FIN-01/03. |
| Private-room and communal maintenance | Domain/role tests cover spaces and affected people; no complete restricted-tenant browser path. |
| Assign inspection to appropriate participant | Missing scoped cleaner/inspector workflow; not substituted with a founder action and called complete. |
| Attach photographs | Photo/storage components reviewed and fake-tested; no full cleaner-mobile upload-to-inspection acceptance. |
| Contractor preparation and expenditure approval | Local owner acceptance uses fake delivery and estimated expenses. |
| Repair completion and related cost | Completion plus approved quote/estimated expense demonstrated; actual payment evidence is separate. |
| Participant visibility | Not implemented; AUTH-01 blocks this step. |

**Scenario C — adversarial isolation:** anonymous, viewer, removed member and other-workspace owner exercised in pgTAP/security/browser suites. API and Storage boundaries passed their tested cases. Same-workspace restricted tenant/contractor roles cannot be tested as implemented roles because they do not exist. Agent identity remains global, AUTH-02. This distinction prevents a broad workspace test from being presented as a tenant isolation test.

**Scenario D — failure/recovery:** existing suites cover version conflicts, concurrent ownership/tree updates, upload/finalize checks, extraction claim fencing, duplicate imports and approvals. New probes cover message write failure, replay, partial repair persistence, accepted-send timeout, malicious valid model output, model outage, stale activation, future amendment and receipt truncation. Process termination after outbound begin was traced in final SQL, not executed against a live provider. The app/API restart passed. The complete matrix of every crash point, storage orphan cleanup, import interruption and simultaneous multi-worker effects remains unverified.

### Usability and scale

A separate local Chromium pass signed in through OTP and viewed overview, tenancy, finance and maintenance case at a **390 × 844** mobile viewport. All returned 200. Screenshots were inspected: readable stacked cards, actionable case status and cost sections, visible synthetic warning. The tenancy page expanded to 420 CSS pixels and its agreement-history table was cramped; navigation was horizontally clipped/scrollable. These are Low usability observations, not proof the whole mobile product is unusable. No full screen-reader, keyboard, Spanish-user or physical-device assessment was performed.

For **Triana's roughly 10 agreements**, a monolithic web app and Postgres are adequate starting choices; correctness, roles and reliable manual fallback matter more than infrastructure expansion. Historic receipts can exceed a row cap even at this scale. For **100–500 agreements**, complete queries, filtered aggregates, appropriate indexes and bounded dashboard polling should be measured. Hosted advisors reported 74 unindexed-FK informational items and 24 unused-index items; inspect actual query plans before adding or deleting indexes. For **thousands**, worker supervision, durable work acquisition, bounded pagination, retention and per-workspace cost/queue metrics need representative load tests. No throughput, latency SLA or commercial cost forecast is certified by this audit.

## 9. Triana pilot assessment

Today the candidate supports **synthetic owner/operator rehearsal**: structure tenancies and spaces, upload fictional agreements, review fake-extracted terms, explore schedules/imports, prepare repairs and approve simulated actions. It can supplement planning and training. It cannot responsibly replace Triana's actual operating system on the evidence available.

| Participant | What is plausible after relevant fixes | Current blocker |
|---|---|---|
| Owner | Agreement review, finances, repair/cost approval | Stale activation, money correctness, hosted parity and real-data readiness. |
| Local operator | Trusted staff entry and coordination | Broad role trust must be explicit; Spanish labels, date consistency and durable required actions need work. |
| Cleaner | Supply photos and inspect assigned work | Scoped access, assignment/completion evidence and usable mobile workflow missing. |
| Contractor | Receive a specific authorized request, report outcome | Live gate, delivery ambiguity, mandate revocation, entry authority and restricted visibility. |
| Tenant | Report a problem and receive tenancy-specific information | Consent/onboarding, scoped identity/resolution, Spanish safety, privacy and live messaging reliability. |
| Founders | Administer synthetic environments and diagnose tests | Hosted migration sequencing; shared broad worker credential; production operations not established. |

Recommended initial real-data scope, **only after Gate C evidence and fixes**: owner plus explicitly trusted operator, manual imports with reviewed source rows, human-confirmed agreements, existing external communication channels and no automatic dispatch/access. Keep an independent ledger and reconciliation procedure during the first approved week. This reduces required first-release surface without pretending that participant roles or integrations exist.

Spanish tenancy-law review should decide the actual room-agreement type, continuation, notice, entry, deposits and responsibility rules before those profiles become operational authority. EUR/Europe-Madrid formatting does not validate a contract or legal obligation. Qualified privacy review should address the actual data flows, especially third-party model processing and international transfers.

## 10. Remediation roadmap

### Mandatory before the next shared synthetic release

1. **DEP-01:** align the reviewed database migration sequence and candidate deployment, exercise a populated latest-release upgrade, and make readiness a promotion prerequisite.
2. **FIN-01/02 and TEN-01/02:** fix amount/currency provenance, complete reads and the reviewed/as-of agreement boundary. These are small, targeted changes with high value.
3. **DB-01:** make intake retries stable; include DB-02's namespace correction while the command contract is touched.
4. Integrate or explicitly exclude PR #21 changes; rerun the final combined candidate. Passing its branch alone would not certify main.

### Mandatory before real tenant data

Complete GOV-01, define trusted-staff-only scope versus participant identities, correct cross-tenancy receipt identity and dated space rights, validate renewal-gap policy and complete a synthetic restore drill. Separate worker administration from runtime scope. Review Vercel/Supabase environment/auth/storage/provider settings with authorized administrators. Keep real-data code restrictions until there is an approved release record.

### Mandatory before live external actions

Implement durable ingress/effects (OPS-01), unknown delivery and interrupted execution recovery (OPS-02), persisted handoff (OPS-03), verified semantic authority (AI-01), mandate revocation (APR-01), safe media fetching (AI-02) and safety failure-path fixes (SAFE-01/02). Validate budget bounds before paid providers (AI-03). Test the full chain using fake providers and crash injection, then a separately authorized limited provider test. Changing `LIVE_CHANNELS_RELEASED` alone is not remediation.

### First week of an approved pilot

Reconcile every imported receipt to its original export, review every activation/amendment and any automated suggestion, inspect failed/unknown work daily, exercise owner/operator revocation, verify backups and alerts, and record operational incidents and false positives. Keep established emergency and contractor communication channels available. This work starts only after the relevant gate is approved, not during this audit.

### Subsequent commercial scaling

Measure query plans and pagination under 100–500 and thousand-agreement fixtures; add only justified indexes. Prove multiple worker/restart behavior, monitor queue age and unknown outcomes, enforce tenant-level privacy, establish support/incident procedures and cost attribution, and define production release/rollback responsibilities. Consolidate model entry paths so the documented control boundary matches actual callers.

### Backlog or defer

Full Spanish copy, navigation cleanup and mobile table polish can proceed alongside correctness fixes. Defer bank feeds, payment initiation, physical locks, voice channels and additional autonomous roles until core gates pass. No rewrite, new orchestration framework or enterprise platform is needed for ten rooms.

Independent work packages: financial import/completeness; agreement/version/rights semantics; durable communications; scoped identities; privacy/operational evidence. Dependencies: receipt identity needs import provenance; all readers need one temporal policy; dispatch release depends on durability, consent, mandate and safety fixes together. A nominal sum of finding estimates would double-count shared work; create a scoped implementation plan after founder decisions.

## 11. Positive controls

- **Workspace isolation and revocation:** pgTAP, authenticated security tests and browser collaboration verify outsiders receive no records, viewers cannot write and revoked members lose access on the next request. Concurrent owner removal leaves an owner.
- **Database command boundary:** explicit grants, private guarded functions, dedicated non-login/non-bypass-RLS execution roles, empty search paths and scoped foreign keys reduce direct write and cross-workspace hazards. Failed event uniqueness rolled the whole command back.
- **Document lifecycle:** server-generated scope-bound object keys, ownership/size/hash/type checks, claimed extraction work and short-lived ready-only download links. A draft/replacement upload alone does not activate an agreement.
- **Agreement and financial history:** immutable confirmed snapshots, separate expected rent and received payments, integer amounts, transactional imports, explicit duplicate decisions and immutable receipts with traceable reversals.
- **Approval integrity:** immutable content/hash/scope, row-locked begin, status/expiry/subject checks, and no fake send before recorded approval. These controls survived the challenge pass even though semantic authority/recovery need repair.
- **Environment containment:** web rejects privileged credentials, real production and non-synthetic mode; local/CI URLs must be loopback; preview is backendless; Vercel environment modes must agree. Official live-channel entry points refuse real Telnyx/Resend configuration in this build.
- **Migration discipline:** released migration hashes, generated-type consistency, fresh installation and populated M1/consolidated upgrade equivalence all passed.
- **Model constraints:** no general privileged tool interface or credential injection to models found; typed output and unknown-ID filtering exist. All reviewed paid-capable script entry points use the durable budget wrapper. These are narrower guarantees than semantic truth or a hard fallback spend cap.
- **Honest fixture labelling:** local-review journeys identify themselves as fixture-backed and unsaved; preview excludes those routes. The report preserves that distinction.

## 12. Coverage and limitations

Work packages covered identity/RLS/Storage; tenancy/documents/finance; operations/communications/AI; and orchestration of deployment, provenance, privacy, reliability and usability. Three parallel reviewers used the same pinned SHA and scratch-only contracts. Root owned commands, isolation, deduplication, challenge acceptance and report. Critical/High findings received an additional reviewer or root challenge; repeated harness execution is not extra unique coverage.

Reviewed flows include browser-to-API-to-RPC, local Auth and Storage, worker/extraction state, approval-to-executor, incoming message-to-case, model context/output and database upgrades. The review was risk-based, not a claim every line of every file received exhaustive inspection. Prior reports, plans and fixture screenshots were treated as claims until corroborated.

**Not verified:** real-model accuracy/adversarial robustness; actual Telnyx media-origin behavior, receipt semantics and provider retry deduplication; live email/SMS; hosted customer login or data workflows; bank/payment/signature/lock integrations; actual customer records; destructive disaster recovery; latest Phase-2 populated upgrade coverage beyond the existing harness; full browser/device/accessibility matrix; full-system load, long soak and capacity; legal enforceability/privacy compliance; complete entropy/malware/dependency supply-chain analysis.

Hosted read-only evidence: Supabase project metadata, migration list, schema/bucket catalog, readiness function and advisors; Vercel project/deployment/revision, region and environment names/targets without values; GitHub branches/PRs/ancestry; unauthenticated readiness HTTP response. RLS enabled on 63 cataloged public/private tables and private 10 MiB document/photo buckets are useful observations, not a proof that every deployed policy is correct.

Remaining authorized dashboard/evidence checks before release:

- **GitHub:** repository visibility/IP decision, rulesets, required checks, secret scanning/access review; clarify historical open PRs already incorporated and unmerged fixes.
- **Supabase:** Auth redirects/session policy/MFA where appropriate, email/OTP delivery and rate limiting, production access grants, exact deployed policy definitions, backup/PITR capability and retention, tested restore, Storage lifecycle/scanning, region/transfer arrangements. Advisor warning: leaked-password protection disabled; its practical relevance depends on whether password auth is enabled, not just the OTP UI.
- **Vercel:** actual staging/preview values and inherited/team settings, deployment protection, logs/retention, alert routing, domains/TLS/DNS, release promotion sequencing and service-plan suitability. Environment-name metadata was inspected without decrypting values.
- **Providers:** processor terms, data retention/training settings, regional processing, spend limits, sender/recipient consent and delivery reconciliation. No provider configuration was altered or paid test performed.

Absence of these observations is recorded as missing evidence, not an invented misconfiguration. Static “not implemented” classifications apply to this candidate, not every private document or future branch the founders may hold.

## 13. Founder decisions

| Decision | Options and consequence | Recommendation |
|---|---|---|
| Intended next release | Synthetic staging repair; trusted-staff real-data pilot; full tenant/contractor operation require different gates. | Repair synthetic staging first, then a narrowly scoped owner/operator pilot after C. |
| Participant access | Restrict to trusted staff; or build tenant/cleaner/contractor identities now. Viewer is not a safe substitute. | Keep participant invitations off initially; specify their minimum information needs before implementation. |
| Mandate withdrawal | Cancel pending derived approvals; or prospective-only changes with explicit pending cancellation. | Withdrawal cancels unstarted derived actions; execution already underway becomes an explicit unknown/reconciliation case. |
| Authority from models | Inferred urgency/entry/rules can automatically trigger actions; or remain proposals pending independent evidence/confirmation. | Explicit entry consent and verified rules; review uncorroborated urgency before consequential execution. |
| Spain agreement/date policy | Explicit continuation versus rejecting gaps; room-law/notice/deposit profiles. | Qualified Spanish review and dated records; no silent continuation assumptions. |
| Real-data processing and hosting | Keep Sydney with appropriate transfer/processing arrangements, or select another architecture/region after review. | Choose from actual contractual/data-flow requirements; region alone is not a compliance verdict. |
| Bank identity and import scope | Per-tenancy files versus observed account receipts with later allocation. | Account-scoped evidence and explicit allocation; keep initiation out of scope. |
| Worker and model runtime | Local founder processes versus supervised scoped service; direct-provider path versus canonical gateway. | First make existing path scoped/recoverable and documented; consolidate only controls needed by actual runtime. |
| Recovery and operations ownership | Undefined support obligations versus named release/incident/restore owners and objectives. | Assign owners, RPO/RTO and a tested procedure before real data. |

These are product/risk decisions, not requests for permission to make fixes in this audit. No implementation or shared-system change is included.

## 14. Evidence appendix

### Evidence layout and reproduction safety

The audit used a separate disposable checkout at `work/audit/repo`, with scripts, copied configuration, logs and synthetic screenshots under `work/audit/`. These are paths in the original audit workspace, not files included in this repository commit. Sol retains the original report and sanitized `AUDIT_EVIDENCE.zip`; request that archive when exact rerun artifacts are needed. The archive excludes runtime credentials, local Auth passwords/session state, dependency caches and database volumes.

`run.py` executes in the checkout with Node 22 and an allowlisted environment, writes sanitized logs and records exit/duration in `evidence/commands.jsonl`. Local API configuration was kept in a mode-600 scratch file and must not be published. Do not replay any reset/seed command against an existing founder or hosted stack. Recreate the distinct project/ports and inspect commands first.

Representative command pattern, from the audit workspace:

```sh
python3 work/audit/run.py unit npm test
python3 work/audit/run.py security npm run test:security
python3 work/audit/run.py e2e npm run test:e2e
python3 work/audit/run.py acceptance npm run test:acceptance
python3 work/audit/run.py operational-repros node_modules/.bin/tsx ../ops-scratch/operational-repros.ts
python3 work/audit/run.py model-repros node_modules/.bin/tsx ../ops-scratch/model-repros.ts
python3 work/audit/run.py finance-challenge node_modules/.bin/tsx ../ops-scratch/finance-challenge.ts
python3 work/audit/run.py finance-db node_modules/.bin/tsx --tsconfig tsconfig.json ../finance-scratch/reproduce.mts
```

Auth/idempotency reproduction used `docker exec -i supabase_db_property-os-audit-f04db58 psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres`, with `auth-scratch/idempotency-repros.sql` supplied on stdin. Isolation was rechecked immediately before execution. It runs synthetic setup and both assertions inside BEGIN/ROLLBACK. Exit 0; output is in `evidence/idempotency-repros.log`.

The generated-types command was redirected to a scratch file, not the tracked `database.types.ts`; comparison returned byte equality. Full npm audit JSON reported zero vulnerabilities for both full and production trees. The Git secret scan checked provider-token/private-key/JWT signatures over reachable text blobs; zero matches does not prove absence of every secret type.

### Selected observed outputs

```text
Hosted readiness: HTTP 503
{"status":"not_ready","checks":{"configuration":"ok","auth":"ok",
 "database":"ok","schema":"mismatch"},"revision":"f04db586f91e"}

Payment completeness:
imported=1001; storedCount=1001; returnedCount=1000
expectedReceivedMinor=100100; actualReceivedMinor=100000; propertyIncomeMinor=100000

Stale activation:
displayedRentMinor=65000; tenancyVersionBefore=1; tenancyVersionAfterTermEdit=1
activationError=null; actualFrozenRentMinor=90000

Future amendment:
today=2026-12-08; effectiveFrom=2027-01-01
agentRentBefore=65000; agentRentAfter=90000; domainRentToday=65000

Room right:
oldRightEndsOn=2027-01-01; newRightStartsOn=2026-12-08; overlapAccepted=true

Intake replay: same_returned_id=false; intake_rows=2; started_audit_rows=2
Second actor same command key: SQLSTATE23505; constraint=domain_events_dedupe_key
Atomicity control: actor_b_space_rows=0; actor_b_idempotency_rows=0

Model budget stub: reserved=600 micro-USD; settled=1200 micro-USD
```

Harness IDs differ from final report IDs: `FIN-2`→FIN-02, `FIN-3`→FIN-03, `TEN-2`→TEN-01, `TEN-1`→TEN-02, `TEN-3`→TEN-03. The operational harness contains eight unique scenarios, the model harness two, and finance-parser challenge multiple input/negative controls. Repeated execution by reviewers is recorded as independent confirmation, not additional unique tests. SQL assertions and five finance database scenarios are distinct targeted evidence. Mobile observations are four pages, not four complete functional test suites.

### Material-finding challenge record

| Findings | Initial reviewer | Independent challenge / accepted boundary |
|---|---|---|
| DEP-01 | Root hosted/provenance review | Auth/database traced missing-object consequences and corrected the global-shutdown overclaim. |
| FIN-01 | Tenancy/finance | Ops and root reran parser; rejected `USD650` as an example because it fails safely. |
| FIN-02, TEN-01/02 | Tenancy/finance | Ops traced final code, root reviewed actual isolated DB observations and relevant service/SQL; financial as-of selector mitigation retained. |
| OPS-01 | Ops/AI | Auth/database reran failure harness; root repeated it and traced separate commits. |
| OPS-02, SAFE-01 | Ops/AI | Root reran fake cases, checked provider/fallback/recovery paths and preserved current live-gate qualification. |
| SAFE-02, AI-01 | Ops/AI | Auth/database independently reproduced and traced persistence/scheduling; proposed-rule rejection and longer-rule controls checked. |
| APR-01 | Ops/AI observation | Auth/database independently traced final SQL and ordinary-action revocation, qualifying product semantics. |
| AUTH-01 | Auth/database | Root checked workspace role/RLS policies and passing viewer-across-properties assertions; classified missing feature, not cross-workspace exploit. |
| AI-02 | Ops/AI | Auth/database and root reproduced fabricated-header routing; signed provider/allowlist prerequisites left unverified. |

### Significant disproved or narrowed hypotheses

- **Another tenant's latest lease is automatically selected in co-living:** disproved by the single-operative-tenancy guard returning null with multiple active agreements. Missing tenant-specific resolution remains.
- **Any model can call privileged tools or obtain credentials:** not supported in reviewed paths; no such tool interface found. Semantic authority promotion is the supported finding.
- **Approved action content can be changed freely:** disproved by immutable payload/scope triggers and hash checks.
- **Any draft replacement immediately supersedes the agreement:** disproved; final activation is separate. The confirmed problem concerns accepted future versions.
- **Every future renewal changes financial rent immediately:** disproved for the date-aware domain schedule; agent and participant readers are the affected paths.
- **Any same-key collision corrupts rows:** disproved by transactional rollback in DB-02.
- **READY Vercel deployment proves working application:** disproved by schema-mismatch readiness; older-compatible paths can still operate.
- **Private buckets or synthetic labels alone guarantee real-data privacy:** unsupported; object/participant authorization and actual data handling still matter.

### Migration citation key

All files are under `supabase/migrations/` at the audited SHA:

| Short name used in findings | Exact filename |
|---|---|
| workspace_identity | `20261203044851_workspace_identity.sql` |
| governance_events | `20261203044853_governance_events.sql` |
| record_commands | `20261203044857_record_commands.sql` |
| membership/admin | `20261203044859_membership_and_admin_commands.sql` |
| agent_records | `20261203220000_agent_records.sql` |
| agent_commands | `20261203220100_agent_commands.sql` |
| documents | `20261203230000_documents_and_facts.sql` |
| tenancy_lifecycle / tenancy | `20261205000000_tenancy_lifecycle.sql` |
| finance | `20261205010000_tenancy_records_and_finance.sql` |
| review_fixes | `20261205030000_review_fixes.sql` |
| space-rights/model-budget | `20261205040000_space_rights_and_model_budget.sql` |
| pilot_controls / pilot | `20261205050000_pilot_controls.sql` |
| property_locale | `20261207000000_property_locale.sql` |
| dispatch_mandate | `20261208010000_dispatch_mandate.sql` |
| owner-maintenance-contacts | `20261209100000_owner_maintenance_contacts.sql` |

### External reference material

These support review requirements, not an unconditional legal or platform certification:

- [EDPB: controller or processor responsibilities](https://www.edpb.europa.eu/sme/learn-the-basics/data-controller-or-data-processor_en).
- [EDPB: international data transfers](https://www.edpb.europa.eu/sme/be-compliant/international-data-transfers_en).
- [AEPD: guarantees for international transfers](https://www.aepd.es/derechos-y-deberes/cumple-tus-deberes/medidas-de-cumplimiento/garantias-transferencias-datos-personales).
- [Supabase changelog](https://supabase.com/changelog.md), consulted for current local CLI behavior; pinned installed command help governed actual execution.

### Completion and integrity

Final verification: HEAD remains **`f04db586f91ed623364131508d004fc02caafdc6`**. SHA-256 comparison of **all 532 pre-existing tracked files** found **zero changes**. `git status --porcelain=v1` contains only `?? AUDIT_REPORT.md`. No commit, push, PR modification, hosted migration or deployment was performed. No customer records were read, and no shared infrastructure or real data was modified. No paid model call, live message, dispatch, payment, purchase or physical-access action was used.

The audit-only web server was terminated intentionally (exit 143 in the command ledger is cleanup, not a failed test). The audit-only Supabase project was stopped with `--project-id property-os-audit-f04db58`, preserving its local synthetic volumes. Both original founder stacks were confirmed still running. Dependency/build artifacts and scratch evidence remain in the disposable directory; no shared cleanup was performed. The packaged runner refuses missing reconstructed audit configuration instead of falling back to a founder stack.

This audit is complete. It does not authorize implementing findings, deploying changes, enabling real data or releasing live integrations. Fixes require a subsequent founder instruction.
