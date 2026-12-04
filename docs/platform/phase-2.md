# Phase 2: integrated, persistent tenancy-first product

**Status, 3 December 2026.** Branch `integration/tenancy-first-platform`, draft PR #20 (base `integration/consolidated-platform`). Everything below runs locally on a disposable stack with synthetic data. **Nothing has been applied to the hosted database, deployed to production or merged.** The live-channel gate is still hard-disabled. No paid model call has been made, and none can be made without a budget that a founder authorises explicitly.

## 1. Baselines

| | Commit | What |
|---|---|---|
| Liam's consolidated platform | `64cb6ef` | PR #19: agents, SMS test line, maintenance contacts and dispatch, lease intake with rules and sections |
| Tenancy-first foundation | `ead843e` | Domain modules for onboarding, tenancy, finance, operations, occupancy, portability and the model gateway, plus the local review surface |
| Integration merge | `57ddd62` | The two merged, with semantic conflicts resolved in `29b878d` |
| This report | see `git log -1` on the branch | |

Package A baseline on the merged tree, before any Phase 2 change: lint and types clean, 439 unit tests, 7 prototype tests, 223 pgTAP assertions, upgrade check passing, 10 e2e tests, 8 preview tests and both builds passing.

## 2. What is now persistent

| Domain | Canonical lifecycle | Tables (new in Phase 2) |
|---|---|---|
| Onboarding | intake → upload → extraction → owner review of each term → `activate_tenancy` (owner or admin, atomic, idempotent, audited) | `lease_intakes`, `tenancy_participants`; `lease_versions.confirmed_terms` (frozen at activation) |
| Tenancy | draft → active → ended / discarded. Amendments supersede the previous version the day before the new one starts. Agents read only `operative_lease_version`. | `tenancy_bonds`, `tenancy_notices` |
| Finance | Expected rent is derived from the confirmed terms (`rent-schedule@2026-12-05.1`). Payments are recorded or imported; corrections are reversals, never edits. | `payments_received`, `payment_import_batches`, `expenses` |
| Maintenance | request → case (repair status, quotes, who pays: three separate tracks) | `maintenance_cases`, `case_reports`, `case_quotes` |
| Outbound actions | one lifecycle for every message, dispatch or spend: `proposed → awaiting_approval → approved → executing → confirmed / failed / unknown` (also rejected, revoked, expired). Approval is bound to the SHA-256 of the payload and needs an owner or admin. A dispatch becomes `sent` only through an executing or confirmed action. | `outbound_actions` |
| Co-living (optional) | an owner records which rooms an agreement gives exclusive or shared use of; this decides who a problem affects, never who pays | `tenancy_space_rights` |
| Model spend | reserve the worst-case cost before a call (row-locked, per-request and daily limits), settle the estimate afterwards; no budget exists by default | `private.model_budgets`, `private.model_usage` |

"Never ask, always send" (PR #15) is retired. A contractor is contacted only after the owner approves the exact message.

## 3. Migrations (all forward-only)

The seven M1 migrations are released and hashed in `supabase/released-migrations.json`. Phase 2 adds five, all after Liam's `20261204010000_consolidated_platform.sql`:

| Migration | Schema version | Contents |
|---|---|---|
| `20261205000000_tenancy_lifecycle.sql` | `2026-12-05.tenancy-lifecycle` | intakes, drafts, term entry, activation check and activation, participants, operative version, frozen confirmed terms, contractor timezone fix, intake backfill |
| `20261205010000_tenancy_records_and_finance.sql` | — | bonds, notices, ending a tenancy, payments, imports (append-only batches), reversals, expenses |
| `20261205020000_operations_and_approvals.sql` | — | outbound actions and the decision command, agent propose/begin/finish, cases, reports, quotes, contractor contact |
| `20261205030000_review_fixes.sql` | `2026-12-05.review-fixes` | fixes from the first independent review (section 7) |
| `20261205040000_space_rights_and_model_budget.sql` | `2026-12-05.rights-and-budget` | room-level rights, durable model budget, tenancy names from confirmed tenants, extraction finish/fail bound to the worker's claim |

`npm run db:check-migrations` verifies that no released file has changed. `npm run db:check-upgrade` verifies two upgrade paths: M1 → latest, and consolidated → latest with a populated lease intake (existing rows unchanged, nothing activated automatically, one intake backfilled). Both must produce a schema identical to a fresh install. Both pass.

## 4. Local launch

Use a **separate, disposable** stack. Never run `db reset` against a database you want to keep. The commands below assume the usual repository stack. To run alongside an existing local database, give the copy its own `project_id` and ports (see "Running a second stack" in [local-development.md](local-development.md)).

```bash
npm ci
npx supabase start                 # local stack (Docker)
npx supabase db reset              # disposable stack only
npm run local:bootstrap            # synthetic workspace, two founders, an outsider
npm run build && npm start         # http://localhost:3000

# In other terminals, as needed:
npm run lease:worker -- --fake     # reads uploaded agreements with the controlled fake reader (no model calls)
npm run actions:execute            # sends approved actions through the fake provider (nothing leaves the machine)
```

Sign in with a one-time code; locally it appears in Mailpit at <http://127.0.0.1:54324>. Then:

1. Tenancies → **Add a tenancy**: choose or create the property and upload the agreement.
2. Run the worker. Review each term beside its passage, then activate the tenancy.
3. Finances → the tenancy: import a bank CSV or record payments, and decide on look-alike rows.
4. Maintenance → report a repair or open a case from a logged request, find contractors, and propose a contact.
5. Inbox: approve the exact message or the spend. Run `npm run actions:execute`.
6. Overview: required actions, rent due and received, outstanding amounts, agreements ending soon.

The full scenario is automated: `npm run test:acceptance` starts the production build, runs steps 1–17, stops the app and restarts the database API, then runs steps 18–22. Those last steps check that records persist, that both founders see the same data, and that an outsider is refused by URL, API and RLS.

### Preserving the founder's existing local database (Triana records)

Do **not** run `db reset` or `local:bootstrap` against it. On the machine that holds it:

1. **Before pulling this branch**, export each property with the app version that created it ([portability.md](portability.md), "Preserving the founder's local records"). Store the exports outside the repository, then check them with `npm run property:dry-run`.
2. Back up the database: `docker exec supabase_db_<project_id> pg_dump -U postgres postgres > ~/property-os-backups/<date>.sql`.
3. Pull the branch and apply only the pending migrations: `npx supabase migration up`. Every migration is forward-only and runs in a transaction. If one stops (for example, the consolidation migration refuses `founder_test` workspaces), nothing has been changed. Stop and ask; do not reset.
4. Existing leases become **draft** tenancies with an intake. Nothing is activated automatically. Review each agreement and activate it. For co-living, record each room agreement's rooms and shared spaces (`record_space_right`).

## 5. Integration ledger

Categories: **fixture-backed** (demo data only) · **domain** (pure logic, unit-tested) · **persisted** (tables and commands, RLS and security tests against a real database) · **integrated** (persisted and used by the owner UI or agents, exercised end to end by the acceptance scenario) · **release-ready** (applied to staging and checked there). **Nothing is release-ready**, because no hosted migration or deployment was authorised.

| Feature | Status | Evidence |
|---|---|---|
| Sign-in, workspaces, roles, RLS | integrated | M1 pgTAP, `data-api.test.ts`, acceptance steps 1 and 20–22 |
| Lease upload, checks, extraction (fake reader) | integrated | `lease-intake.test.ts`, acceptance 2–4 |
| Term review and activation | integrated | `tenancy-lifecycle.test.ts` (20), acceptance 5–7 |
| Amendments and renewals (new version) | persisted | `tenancy-lifecycle.test.ts`; UI entry exists, not in the acceptance run |
| Participants, bond, notices, ending | persisted; bond and notices in the UI | `finance.test.ts`, `tenancy-lifecycle.test.ts` |
| Rent schedule, arrears and credit | integrated (derived from confirmed terms) | `finance.test.ts`, acceptance 8 and 10 |
| Payment import, look-alike decisions, reversals | integrated | `finance.test.ts`, `ledger.test.ts`, acceptance 9 |
| Expenses and property income | integrated | acceptance 10 and 16 |
| Agency statements | domain only | `tests/unit/finance/` |
| Maintenance requests (SMS agent) to cases | integrated | `operations.test.ts`, acceptance 11–12 |
| Contractor match and approved contact | integrated (fake provider) | `operations.test.ts`, pgTAP 08, acceptance 13–15 |
| Quotes and spend approval, who pays | integrated | `operations.test.ts`, acceptance 16 |
| Required actions and Overview | integrated | acceptance 17–18 |
| Co-living room rights and impact | persisted (no UI to record rights yet) | `coliving.test.ts` |
| Occupancy (who lives where, day to day) | domain only | `tests/unit/occupancy/` |
| Model budget and governed client | persisted; every paid entry point uses it | `model-budget.test.ts` |
| Model gateway (provider-neutral) | domain, fake provider; shares the canonical `leaseTermsV1` contract | `tests/unit/model-gateway/` |
| Portability (export, import dry run) | integrated (export route, dry-run CLI) | `tests/unit/portability/` |
| Live SMS, email, payments, dispatch | **disabled** (hard gate unchanged) | `tests/unit/live-channels.test.ts`, `integration-contracts.test.ts` |

## 6. Test evidence (disposable stack, this branch)

| Suite | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm test` (unit) | 445 passed |
| `npm run test:security` (real Data API, RLS) | 104 passed in 10 files |
| `npx supabase test db` (pgTAP) | 223 passed in 9 files |
| `npm run db:lint` | no findings |
| `npm run db:check-migrations` / `db:check-upgrade` | pass (M1 → latest, consolidated → latest) |
| `npm run test:e2e` | 10 passed |
| `npm run test:acceptance` | phase 1 (steps 1–17) and phase 2 (18–22, after restart) passed |
| `npm run build`, `npm run build:preview` | pass |
| CI on PR #20 | see the PR checks |

Screenshots from the acceptance run, showing the real app, real database and synthetic data:

- [Overview](../reviews/assets/phase-2/acceptance-overview.png)
- [Tenancy](../reviews/assets/phase-2/acceptance-tenancy.png)
- [Founder B sees the same case after a restart](../reviews/assets/phase-2/acceptance-founder-b-case.png)

## 7. Security review

Two independent adversarial reviews ran, using a separate reviewer agent that had the code but not the author's conclusions.

**Review 1** (after the persistence and approvals work). Every finding was fixed in `20261205030000_review_fixes.sql` and the CSV parser:

- Outbound actions:
  - expiry is now persistent and swept;
  - a dispatch outcome is applied when the action finishes;
  - outcomes the provider did not confirm can be marked sent or not sent;
  - a dispatch closes its open actions;
  - proposal validation (kind and subject combinations, expiry of at most 7 days);
  - a manual `approved` status needs an admin.
- Lifecycle:
  - discarding an intake withdraws its lease version;
  - finalising refuses to reuse a non-proposed version;
  - activation needs an owner or admin;
  - a reason must have at least 10 characters;
  - a tenancy cannot be ended with a future date.
- Money:
  - bond audit records amounts;
  - the import skip branch is a single transaction;
  - the CSV parser selects amount columns more safely and rejects internal hyphens.
- Contractors must cover the property; a quote cannot be decided on a closed case.

**Review 2** (after the owner UI, co-living, budget and claim work). It found nothing critical or high. Fixed:

- **Model spend:**
  - the ledger now records the reserved worst case (the response does not report usage, and hidden thinking tokens are billed);
  - the worst case covers images, PDF pages, cache writes and the most expensive configured model (fallbacks);
  - a failed settle no longer discards a paid answer;
  - the default timeout is 15 minutes;
  - every budget change is logged append-only.
- **Co-living:**
  - a room agreement without recorded rights is shown as "location to confirm" rather than omitted;
  - rights that start in the future are ignored;
  - an exclusive right now also excludes another agreement's shared right, and the reverse.
- **Activation label:** only the generic label is replaced, and an empty tenant list keeps the old label.
- **Acceptance harness:**
  - refuses to run unless a stack is chosen explicitly;
  - refuses a port that is already in use;
  - stops the whole app process group and checks the port is free.

Open, as release gates:

- `admin_set_model_budget` is callable with the same secret key the agent runtime uses. Changes are logged, but a separate admin credential is needed before any shared deployment.
- `governedLlm` does not apply the environment gate (`APP_ENV`); the database budget still bounds spend.
- The timeout does not abort the HTTP request, because `LlmClient` has no abort signal.
- Hierarchy is not checked: an exclusive right on a room does not conflict with a right on its ensuite.

**Accepted for now** (none can be exploited from the web runtime; each is listed for a later pass):

- an edge case in `start_lease_intake` idempotency;
- the file SHA supplied by the client is not bound to the import rows;
- agent-extracted rule sets are marked verified;
- payment dates are unbounded;
- a stale worker can still save a rule set before its finish is refused;
- model usage is estimated from characters (the estimate errs high);
- no malware scanning of uploads;
- `npm audit`:
  - development only: `vitest`/`tinypool` (critical). The fix is vitest 5, a major upgrade, so it is deferred and not forced;
  - runtime: `@stablelib/ed25519`/`standardwebhooks` (moderate), reachable only through the Anthropic SDK's unused webhook helper.

## 8. Decisions taken

- Approvals and activation need an **owner or admin**. In the acceptance run founder B is an editor: they can see and prepare everything, but not approve.
- Rent allocations are **derived**, not stored. Changing a convention changes the computed history; the convention version is recorded.
- Agency statements are not persisted yet.
- Room rights are optional and recorded only by an owner, never inferred from documents or occupancy.
- The SMS agent and the dispatcher no longer contact a contractor on their own; they propose an action.

## 9. Blockers

1. **Hosted staging.** The Phase 2 migrations have not been applied anywhere hosted. This needs explicit authorisation and a single runner ([staging.md](staging.md)).
2. **Model budget.** No budget has been authorised, so the real lease reader and the agents cannot run outside fakes. To authorise one, run `npm run admin -- model-budget --daily-usd … --per-request-usd … --authorized-by "<founder>"` and set `MODEL_GATEWAY_PRICES_JSON`.
3. **Founder acceptance** of ADR-0011, ADR-0012 and ADR-0013, and of the approval rule (owner or admin).
4. **The founder's local database** must be upgraded by its owner following section 4. It was not touched.
5. **Live channels** stay disabled until the release gates in [security-gates.md](security-gates.md) pass.

## 10. Next priorities

1. A UI for room rights (co-living) and for amendments in the acceptance run.
2. Bind import rows to the uploaded file hash; bound payment dates; a review step for agent rule sets.
3. Persist agency statements and stored allocations, if the founders want frozen history.
4. Run the real lease reader against synthetic agreements under a small authorised budget, then compare it with the fake reader's evaluation set.
5. A staging rehearsal (section 11).

## 11. Proposed staging release procedure (for approval, not executed)

1. Freeze PR #20 and require green CI (lint, types, unit, pgTAP, security, e2e, upgrade check).
2. Take a hosted backup (Supabase PITR or `pg_dump` by the authorised runner) and record the current schema version from `/api/v1/ready`.
3. One authorised runner applies the pending migrations with `supabase db push --linked` after `--dry-run` shows only the five Phase 2 files (plus Liam's consolidated migrations, if they are not yet applied). Never use `db reset` against a hosted database.
4. Check readiness reports `2026-12-05.rights-and-budget`. Run the read-only checks in [staging.md](staging.md) §5.
5. Deploy a **preview** on Vercel from the PR. Smoke-test sign-in, the Overview and one synthetic tenancy (synthetic workspace only).
6. Promote to production only with explicit founder approval. Keep the live-channel gate disabled. No secret keys in Vercel.
7. Rollback: migrations are forward-only, so the database is never rolled back. The previous app version would report a schema mismatch on `/api/v1/ready` and fail closed. Fix forward with a new migration and a new deploy, or, for a broken migration, restore the backup from step 2. Restoring needs founder approval.
