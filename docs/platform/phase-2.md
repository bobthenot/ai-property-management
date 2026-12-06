# Phase 2: integrated, persistent tenancy-first product

**Status, 5 December 2026.** Branch `integration/tenancy-first-platform`, draft PR #20 (base `integration/consolidated-platform`).

- Tests run on a disposable stack with synthetic data.
- The founder's own local database was upgraded in place on 5 December, with their authorisation; see §4.
- **Hosted staging was migrated on 5 December** (founder authorisation; see §11). Nothing has been deployed or merged; `main` still runs M1 code, so the staging site's readiness check reports a schema mismatch until the PRs merge.
- The live-channel gate is still hard-disabled.
- No paid model call has been made. A $15 pilot budget is authorised on the founder's local database only.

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
| Onboarding | intake → upload → extraction → owner review of each term → `activate_tenancy` (editor or above, atomic, idempotent, audited) | `lease_intakes`, `tenancy_participants`; `lease_versions.confirmed_terms` (frozen at activation) |
| Tenancy | draft → active → ended / discarded. Amendments supersede the previous version the day before the new one starts. Agents read only `operative_lease_version`. | `tenancy_bonds`, `tenancy_notices` |
| Finance | Expected rent is derived from the confirmed terms (`rent-schedule@2026-12-05.1`). Payments are recorded or imported; corrections are reversals, never edits. | `payments_received`, `payment_import_batches`, `expenses` |
| Maintenance | request → case (repair status, quotes, who pays: three separate tracks) | `maintenance_cases`, `case_reports`, `case_quotes` |
| Outbound actions | one lifecycle for every outgoing message and contractor dispatch (spending is approved separately, through quote decisions on a case; there is no general spend request yet): `proposed → awaiting_approval → approved → executing → confirmed / failed / unknown` (also rejected, revoked, expired). Approval is bound to the SHA-256 of the payload and needs an editor or above (founder decision, 5 December; viewers cannot). A dispatch becomes `sent` only through an executing or confirmed action. | `outbound_actions` |
| Co-living (optional) | an editor or owner records which rooms an agreement gives exclusive or shared use of (Tenancy → Rooms and shared spaces); this decides who a problem affects, never who pays | `tenancy_space_rights` |
| Model spend | reserve the worst-case cost before a call (row-locked: per-request, daily and lifetime limits under a pilot ceiling of $50 total, $10 a day, $2 a call), then settle the provider's reported cost; no budget exists by default, and one can be set only over a direct database connection | `private.model_budgets`, `private.model_usage`, `private.model_budget_changes` |

"Never ask, always send" (PR #15) is retired. A contractor is contacted only after the owner approves the exact message.

## 3. Migrations (all forward-only)

The seven M1 migrations are released and hashed in `supabase/released-migrations.json`. Phase 2 adds six, all after Liam's `20261204010000_consolidated_platform.sql`:

| Migration | Schema version | Contents |
|---|---|---|
| `20261205000000_tenancy_lifecycle.sql` | `2026-12-05.tenancy-lifecycle` | intakes, drafts, term entry, activation check and activation, participants, operative version, frozen confirmed terms, contractor timezone fix, intake backfill |
| `20261205010000_tenancy_records_and_finance.sql` | — | bonds, notices, ending a tenancy, payments, imports (append-only batches), reversals, expenses |
| `20261205020000_operations_and_approvals.sql` | — | outbound actions and the decision command, agent propose/begin/finish, cases, reports, quotes, contractor contact |
| `20261205030000_review_fixes.sql` | `2026-12-05.review-fixes` | fixes from the first independent review (section 7) |
| `20261205040000_space_rights_and_model_budget.sql` | `2026-12-05.rights-and-budget` | room-level rights, durable model budget, tenancy names from confirmed tenants, extraction finish/fail bound to the worker's claim |
| `20261205050000_pilot_controls.sql` | `2026-12-05.pilot-controls` | editors approve and activate; budget lifetime total, pilot ceiling and database-only administration; payment date bounds |

**Frozen since 5 December.** All twelve migrations after M1 are applied to the founder's local database. Treat them as released: change them only with new migrations, even though `released-migrations.json` lists only what is on hosted staging. (A budget row created under `040000` before `050000` runs would fail `050000`'s ceiling check. No such database exists: the founder's had no budget when both ran together.)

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

### The founder's local database (T35): upgraded 5 December 2026

Done with the founder's authorisation. The database was never reset.

1. **Backups** were written to `~/property-os-backups/` (folder mode 700, files 600, outside the repository):
   - a full `pg_dump`: `2026-12-05-before-phase2-full.sql`;
   - data-only exports of the app and auth tables.
2. **Rehearsal.** The exported data was loaded into the disposable stack at M1 and the 12 pending migrations were applied. Row counts and content hashes of every M1 table were identical before and after.
3. **Upgrade.** `npx supabase migration up --db-url …54322` applied the same 12 migrations to the founder's database. Counts and content hashes are unchanged, and readiness reports `2026-12-05.pilot-controls`.
4. **Budget.** A pilot model budget was authorised on it: $15 in total, $5 a day, $2 a call.

To restore the backup (only if ever needed, and only with the founder's decision): stop the app, then load the full dump into a **fresh** stack. Never load it on top of the upgraded database.

The founder's `main` checkout still holds M1 code, so its app now reports a schema mismatch. Run the app from this branch instead. The founder's database has no leases yet. When agreements are uploaded, review and activate each one, then record each room agreement's rooms and shared spaces on its tenancy page.

## 5. Integration ledger

Categories: **fixture-backed** (demo data only) · **domain** (pure logic, unit-tested) · **persisted** (tables and commands, RLS and security tests against a real database) · **integrated** (persisted and used by the owner UI or agents, exercised end to end by the acceptance scenario) · **release-ready** (applied to staging and checked there). **Nothing is release-ready**, because no hosted migration or deployment was authorised.

| Feature | Status | Evidence |
|---|---|---|
| Sign-in, workspaces, roles, RLS | integrated | M1 pgTAP, `data-api.test.ts`, acceptance steps 1 and 20–22 |
| Lease upload, checks, extraction (fake reader) | integrated | `lease-intake.test.ts`, acceptance 2–4 |
| Term review and activation | integrated | `tenancy-lifecycle.test.ts` (20), acceptance 5–7 |
| Amendments and renewals (new version) | integrated | `tenancy-lifecycle.test.ts`, acceptance 17a (renewal from the end of the term; rent changes only from then) |
| Participants, bond, notices, ending | persisted; bond and notices in the UI | `finance.test.ts`, `tenancy-lifecycle.test.ts` |
| Rent schedule, arrears and credit | integrated (derived from confirmed terms) | `finance.test.ts`, acceptance 8 and 10 |
| Payment import, look-alike decisions, reversals | integrated (the server parses and hashes the file; payment dates bounded) | `finance.test.ts`, `ledger.test.ts`, acceptance 9 |
| Expenses and property income | integrated | acceptance 10 and 16 |
| Agency statements | domain only | `tests/unit/finance/` |
| Maintenance requests (SMS agent) to cases | integrated | `operations.test.ts`, acceptance 11–12 |
| Contractor match and approved contact | integrated (fake provider) | `operations.test.ts`, pgTAP 08, acceptance 13–15 |
| Quotes and spend approval, who pays | integrated | `operations.test.ts`, acceptance 16 |
| Required actions and Overview | integrated | acceptance 17–18 |
| Co-living room rights and impact | integrated (Rooms and shared spaces on room agreements) | `coliving.test.ts` |
| Occupancy (who lives where, day to day) | domain only | `tests/unit/occupancy/` |
| Model budget and governed client | persisted; every paid entry point uses it; real usage settled; timeout cancels the request; off outside local and staging | `model-budget.test.ts` |
| Model gateway (provider-neutral) | domain, fake provider; shares the canonical `leaseTermsV1` contract | `tests/unit/model-gateway/` |
| Portability (export, import dry run) | integrated (export route, dry-run CLI) | `tests/unit/portability/` |
| Live SMS, email, payments, dispatch | **disabled** (hard gate unchanged) | `tests/unit/live-channels.test.ts`, `integration-contracts.test.ts` |

## 6. Test evidence (disposable stack, this branch)

| Suite | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | clean |
| `npm test` (unit) | 447 passed |
| `npm run test:security` (real Data API, RLS) | 108 passed in 10 files |
| `npx supabase test db` (pgTAP) | 223 passed in 9 files |
| `npm run db:lint` | no findings |
| `npm run db:check-migrations` / `db:check-upgrade` | pass (M1 → latest, consolidated → latest) |
| `npm run test:e2e` | 10 passed |
| `npm run test:acceptance` | phase 1 (steps 1–17a, including a renewal) and phase 2 (18–22, after restart) passed |
| `npm audit` | 0 vulnerabilities (vitest upgraded 3.2.7 → 5.1.2) |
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
  - activation needs an owner or admin (since 5 December: editor or above);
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

**Review 3** (coherence with Liam's PR #19, and the pilot round; Opus 5.5, high effort). Verdict: coherent. The major behaviour changes are deliberate and documented, and migration conventions hold. Fixed:

- **Approvals that lapse:**
  - An offer the owner declines now moves on to the next contact, again for approval.
  - An approval that expires tells the owner the job is still unassigned. For urgent and emergency jobs, it also tells the tenant the landlord is arranging it. Each follow-up happens once (durable marker).
- **Fallback costs:**
  - Fallback models are priced (Opus 5, Opus 4.8, Sonnet 5).
  - Every attempt's tokens are counted.
  - Spend above a reservation is logged.
- **Environment gate:** paid calls need `APP_ENV` set explicitly.
- **Import:**
  - The size limits line up.
  - The preview names rows dated in the future, and refuses files over 5,000 rows before sending.
- **Room rights:** ending a right checks that it belongs to the tenancy in the URL.
- **Stale docs and usage text** were corrected in Liam's channel docs, the eval script and the gateway doc. The model variables were added to `.env.example`.

Still open (low):

- The email offer states the deadline set when the offer was prepared, which may have passed if it is approved late.
- A single call can still overshoot a limit by up to one call's cost.
- The date trigger does not name the row; the preview now does.
- Editors can approve what they proposed themselves (founder decision; ADR-0004 does not require two people).

Fixed since (5 December):

- Model budgets can no longer be set with the API secret key; only over a direct connection to the local database.
- The environment gate applies: paid calls are off outside local and staging.
- The timeout cancels the HTTP request.
- Actual usage is settled.
- The server binds imported rows to the file.
- Payment dates are bounded.
- The vitest advisories are resolved.

Open, as release gates:

- Hierarchy is not checked: an exclusive right on a room does not conflict with a right on its ensuite.
- Hosted budgets are set in the Supabase SQL editor by a founder. The local tool deliberately never handles a hosted database password.

**Accepted for now** (none can be exploited from the web runtime; each is listed for a later pass):

- an edge case in `start_lease_intake` idempotency;
- agent-extracted rule sets are marked verified;
- a stale worker can still save a rule set before its finish is refused;
- no malware scanning of uploads.

## 8. Decisions taken

- **Editors may approve** messages and spending and activate tenancies (founder decision, 5 December 2026). Viewers cannot.
- **Model spend is capped for the pilot**: $50 total, $10 a day and $2 a call at most per budget, enforced by the database. Raising the ceiling for go-to-market needs a migration. The pilot authorisation is $20: $15 local, with up to $5 for staging if approved.
- Rent allocations are **derived**, not stored. Changing a convention changes the computed history; the convention version is recorded.
- Agency statements are not persisted yet.
- Room rights are optional and recorded only by an owner, never inferred from documents or occupancy.
- The SMS agent and the dispatcher no longer contact a contractor on their own; they propose an action.

## 9. Blockers

1. **Merge.** Staging's database is at `2026-12-05.pilot-controls`, but the staging URL (Vercel "Production" of `main`, ADR-0013 F) still runs M1 code. Its readiness check reports a schema mismatch until PR #20 is merged into PR #19's branch and PR #19 into `main`.
2. **Founder acceptance** of ADR-0011, ADR-0012 and ADR-0013.
3. **Liam's review** of PR #19 and PR #20.
4. **Live channels** stay disabled until the release gates in [security-gates.md](security-gates.md) pass.

## 10. Next priorities

1. Run the real lease reader on a synthetic agreement under the pilot budget, and compare it with the fake reader.
2. Room hierarchy in rights (a room and its ensuite).
3. A review step for agent-extracted rule sets.
4. Snapshot statements when one is issued (see the rent-history decision).

## 11. Staging release procedure (executed for the database, 5 December 2026)

Done, with the founder's authorisation (treating PR #19 as reviewed):

- **Backups** of staging's schema and data were taken with `supabase db dump --remote`, into `~/property-os-backups/staging-2026-12-05-before-phase2-*.sql` (mode 600).
- **Baseline:** 1 workspace (`synthetic`), 2 members, 1 property, 4 parties, 13 audit events, 2 users.
- **Dry run** listed exactly the 12 pending migrations and no seeds. `supabase db push --remote` applied them.
- **After:** the same counts and content hashes, and 19 migrations recorded remotely.
- **Release manifest:** the twelve are recorded in `supabase/released-migrations.json` as the "Phase 2" release. The populated-upgrade check stays pinned to M1.
- **Staging site:** health OK; readiness reports `schema: mismatch` (expected until the merge).
- **Not done:** no staging model budget. Set one in the Supabase SQL editor if staging agents should run (see [model-gateway.md](model-gateway.md)). The procedure below remains the reference for the next release.

1. Freeze PR #20 and require green CI (lint, types, unit, pgTAP, security, e2e, upgrade check).
2. Take a hosted backup (Supabase PITR or `pg_dump` by the authorised runner) and record the current schema version from `/api/v1/ready`.
3. One authorised runner applies the pending migrations with `supabase db push --linked` after `--dry-run` shows only the expected files. Staging currently has the seven M1 migrations, so twelve are pending. Never use `db reset` against a hosted database.
4. Check readiness reports `2026-12-05.pilot-controls`. Add the applied files to `supabase/released-migrations.json` in the same commit. Run the read-only checks in [staging.md](staging.md) §5.
5. Deploy a **preview** on Vercel from the PR. Smoke-test sign-in, the Overview and one synthetic tenancy (synthetic workspace only).
6. Promote to production only with explicit founder approval. Keep the live-channel gate disabled. No secret keys in Vercel.
7. Rollback: migrations are forward-only, so the database is never rolled back. The previous app version would report a schema mismatch on `/api/v1/ready` and fail closed. Fix forward with a new migration and a new deploy, or, for a broken migration, restore the backup from step 2. Restoring needs founder approval.
