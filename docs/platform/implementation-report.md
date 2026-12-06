# Implementation report: connected platform M0/M1

**Date:** 3 December 2026. **Scope:** M0 and M1 of the proposed [infrastructure contract](../infrastructure-contract.md), plus prepared interfaces for M2–M6. Everything was built and verified in a cloud development container against a local Supabase stack. This report states only what was actually run and observed.

## Repository

- **Base:** `main` at `b7fdf5a` (PR #7 merged), plus your existing `foundation/connected-platform` commit `e4afc65` (ADR-0011). The work builds on that commit, so the branch fast-forwards.
- **Commits:**
  1. Record infrastructure contract and proposed platform amendments
  2. Scaffold the Next.js application toolchain
  3. Add canonical M0/M1 schema with RLS, commands and pgTAP tests
  4. Add the authenticated digital property application
  5. Add versioned integration contracts and synthetic fixtures
  6. Add unit and Data API security test suites
  7. Add two-founder browser tests and fix issues they found
  8. Add application CI and Vercel project configuration
  9. Document the connected platform (this report)
- Push status, pull request and GitHub CI results are reported in the handoff message, not here, because this file is committed before the push.
- Liam's branches (PRs #3–6), `main` and `prototype/digital-property` were not modified.

## Application

**Implemented:**

- invite-only email one-time-code sign-in;
- workspaces;
- the portfolio, with property creation;
- property overview: identity, authority, a recorded/not-recorded checklist and next steps;
- a hierarchical spaces editor (nest, move, archive);
- an assets editor (location, condition, retire; location history in the audit trail);
- people relationships;
- an activity feed attributed to the person who made each change;
- members and roles;
- labelled unavailable sections for occupancy, documents, review, maintenance and finances;
- 10-second change polling, and explicit conflict reconciliation on stale saves;
- a versioned `/api/v1` with a stable error contract;
- a health endpoint.

**Run locally:** see [local-development.md](local-development.md) (`npm ci`, `npm run db:start`, `npm run local:bootstrap`, `npm run build && npm start`, then <http://localhost:3000>).

**Browser checks actually performed:** Playwright drove headless Chromium against the production build. I also captured screenshots of sign-in, portfolio, overview, spaces, assets, activity, T35 overview and members at 1280 px, plus spaces at a 390 px mobile width, and reviewed them visually. That review led to three fixes: "Add space" no longer nests under the selected space, wording and plurals were corrected, and floors are no longer flagged as unclassified.

## Database

- **Tables:**
  - `workspaces`, `workspace_memberships`, `properties`, `authority_versions`, `parties`, `property_parties`, `spaces`, `assets`, `audit_events`;
  - `private.domain_events`, `private.outbox`, `private.event_consumers`, `private.command_idempotency`;
  - view `activity_events`.
- **Migrations (local only):** `20261203044849_foundation`, `…044851_workspace_identity`, `…044853_governance_events`, `…044854_properties_and_authority`, `…044856_parties_spaces_assets`, `…044857_record_commands`, `…044859_membership_and_admin_commands`.
- **RLS and grants:**
  - RLS is on for every table.
  - `authenticated` may SELECT exposed tables, and nothing else.
  - `anon` and `service_role` have no table privileges.
  - All writes go through 13 command wrappers and 3 admin operations ([database.md](database.md)).
- **Constraints:** composite scope foreign keys; tree cycle and depth checks; immutability triggers; append-only triggers; validation checks; and five release-gate constraints.
- **Remote status:** **not applied.** Hosted staging was not inspected or changed from this session: there were no credentials, and the network policy blocked the project host.

## Infrastructure

- **Supabase staging:** unchanged. Status not verified from this session; the contract recorded it as healthy on 2 December.
- **Vercel:** not configured and not deployed. **Blocker:** there is no commercial-use team; only a personal Hobby workspace exists. `vercel.json` (Next.js, `npm ci`, `npm run build`, region `syd1`) and the environment-variable plan are ready. Current Vercel documentation could not be re-checked from this environment because `vercel.com` was not reachable.
- **Other blockers:** both founders must review the migrations and contract; the repository is public; ADR-0011/0012/0013 are proposed, not accepted. See [staging.md](staging.md).

## Testing (commands run, all from a clean database)

| Command | Result |
|---|---|
| `npx supabase db reset` (×2) | Both succeeded; all 7 migrations applied, then the seed |
| `npm run db:lint` | No issues in `public` or `private` |
| `npm run db:test` (after each reset) | 5 files, **122/122** passed, twice |
| `npm run db:types` + `git diff --exit-code` | No drift |
| `npm run lint` | 0 errors, 0 warnings |
| `npm run typecheck` | 0 errors |
| `npm test` | 6 files, **41/41** passed |
| `npm run test:prototype` | **7/7** passed (prototype unchanged) |
| `npm run test:security` | **17/17** passed (real GoTrue sessions + PostgREST) |
| `npm run build` | Succeeded; every route dynamic, proxy active |
| `npm run test:e2e` | **7/7** passed (two browser contexts, real one-time codes via the local mail catcher); 0 server-log errors |

**Security results:**

- Anonymous access is denied, and the private schema and GraphQL are unreachable.
- Direct table, audit and membership writes are denied, and audit forgery is impossible.
- The service key has no blanket access.
- Outsiders get 404 by ID, by URL and by API.
- Viewer and editor limits hold, and no one can escalate their own role.
- Revocation takes effect on the next request.
- Cross-workspace and cross-property references are rejected, even for the database owner.
- Stale edits return 409 with the current version.
- A failed command leaves no audit, event or outbox rows.
- Cross-origin mutations return 403.

**Known gaps:**

- GitHub Actions has not run yet (it runs after the push).
- No real cross-device test over the internet; both sessions ran on one machine.
- No accessibility audit tool was run beyond semantic markup and keyboard focus styles.
- No load tests.
- Storage and document tests wait for M3.

## Architecture

- **Followed:**
  - modular monolith on Next.js and Supabase;
  - `supabase/migrations` as the only schema source;
  - RLS plus command-only writes;
  - composite scope keys;
  - transactional audit, events and outbox;
  - no Prisma, no microservices, no realtime and no agents;
  - NSW remains the commercial market; T35 is learning-only.
- **Proposed** (needing both founders): ADR-0012 (co-living space tree, amending architecture §5) and ADR-0013:
  - Sydney staging;
  - migrations directory;
  - temporary staging OTP;
  - roles;
  - commands;
  - Vercel topology;
  - database release gates.
- **Deviations and naming choices:** listed in [reconciliation.md](reconciliation.md).
- **Outstanding founder approvals:**
  - the contract and the ADRs above;
  - the staging auth exception;
  - a Vercel commercial team and its spend;
  - the first staging release;
  - making the repository private;
  - a privacy and international transfer review before any real T35 record.

## Review-fix increment (3 December, after independent review of `d7adbad`)

All items from the independent engineering review, without redesign or new milestones (no M2/M3 work):

| Item | Change | Evidence |
|---|---|---|
| A. Preview configuration | `APP_ENV` is required (no default to `local`); empty values count as unset; Vercel's `VERCEL_ENV` must agree (`preview` ⇒ `APP_ENV=preview` and no Supabase variables; `production` ⇒ `APP_ENV=staging`). In no-backend mode, login and app routes lead to the explanation page. | 3 new unit tests; `tests/preview` (6 Playwright tests, in CI) against a real preview build; a manual run with staging variables copied into a preview returned 503 everywhere and contacted nothing |
| B. Owner invariant | One locking trigger keeps at least one active owner on every path (commands, admin operations, direct SQL, auth-user deletion). Recovery procedure documented; no bypass switch. | pgTAP `06_owner_invariant` (14); 2 concurrent ownership races; the pre-fix behaviour (admin revoke of the only owner succeeded) reproduced in a rolled-back transaction |
| C. Concurrency | Space archival, child creation, reparenting and asset placement serialise on the existing per-property advisory lock; child writes take `FOR SHARE` on the property; archiving a space with active assets is refused | `tests/security/concurrency.test.ts` (10 two-transaction tests in both orders): 6 failed before the fix and pass after; 3 sequential pgTAP regressions |
| D. Readiness | `/api/v1/health` unchanged (liveness and configuration). New `/api/v1/ready` checks Auth plus the public `platform_readiness()` probe with the publishable key only (no records, no privileged key, schema contract `2026-12-03.m1`). | pgTAP checks on the probe; e2e asserts ready; manual runs showed `schema: mismatch` with the probe dropped and `database: unreachable` with PostgREST stopped |
| E. Security wording | The workspace classification is described as a declared label, not content inspection; real tenant information stays prohibited by operating rule until the privacy and transfer gates are met. External-action prohibitions unchanged. | `security-gates.md`, `database.md`, ADR-0013 G, column comment |
| F. Liam's branch | The complete PR #4 branch was merged in a scratch worktree, the five conflicts resolved, and the lockfile regenerated. Combined typecheck, lint (after one one-line change), 119 unit tests including 78 SMS tests, DB, security, preview, e2e and both builds pass. Exact steps are in [integration-handoff.md](integration-handoff.md). | Liam's branch untouched (still `b5ddd67`) |
| Also fixed | pgTAP fixtures used `outsider@example.test`, which collides with `npm run local:bootstrap`; found during F and fixed with per-run addresses | 141/141 with bootstrap accounts present |

**Migration strategy:** hosted staging was independently verified as `ACTIVE_HEALTHY` with no application tables and no applied migrations. The fixes were therefore folded into the seven original migrations (pre-release consolidation rule in [database.md](database.md)). From the first remote push onwards, migrations are forward-only.

**Local verification after the fixes**, from clean databases:

| Suite | Result |
|---|---|
| `npm run db:test` on two clean resets | 6 files, **141/141** each time |
| `npm run db:lint` | clean |
| Types drift | none |
| `npm run lint` / `npm run typecheck` | clean |
| `npm test` | **44/44** |
| `npm run test:prototype` | **7/7** |
| `npm run test:security` | **27/27** (17 Data API + 10 concurrency) |
| `npm run build` / `npm run build:preview` | succeed |
| `npm run test:preview` | **6/6** |
| `npm run test:e2e` | **7/7**, 0 server-log errors |

GitHub Actions results for the pushed fixes are reported in the PR, not here, because this file is committed before the push.

## Release preparation (3 December, after review of `181cdbe`)

The independent review confirmed that the PR-triggered CI run for `181cdbe` passed. Final small items, with no new features:

| Item | Change | Evidence |
|---|---|---|
| 1. Readiness marker | `platform_readiness()` moved from the first migration to the newest, so a partially applied sequence cannot report "ready" | Superseded in December 2026 by `npm run db:check-migrations` / `db:check-upgrade` ([consolidation.md](consolidation.md)), which keep released migrations unchanged. Original check: static check plus a real reset to the second-to-last migration (probe 404 → schema mismatch). It failed against the `181cdbe` layout and passes now. 5 readiness unit tests. |
| 2. Vercel metadata | `APP_ENV=staging` now requires `VERCEL_ENV=production`, so the guard fails closed if system variables are not exposed. Health reports `vercelEnv`. The runbook covers per-variable environment scoping and post-deploy verification. | 1 new unit test; the preview test asserts `vercelEnv: preview` |
| 3–4. Docs | The PR description shows the latest CI results. The SMS reconciliation is stated as tested against the intermediate commit `cb4f259`, and Liam re-runs the checks on the final `main`. | — |

## Next steps

1. **Review** this branch (both founders) and accept or amend ADR-0011/0012/0013. Make the repository private.
2. **Staging (M4):** configure Supabase Auth and the Data API, apply migrations with one runner, run pgTAP remotely, invite founders, create a Vercel team and project, deploy, and run the release checks ([staging.md](staging.md)).
3. **M2 occupancy:** tenancies, participants, lease versions, tenancy space rights (exclusive vs shared overlap rules), occupancy assignments. The scope conventions, event names and UI slot are ready.
4. **M3 documents:** private bucket and upload lifecycle, hashing and dedupe, evidence, fact proposals and review.
5. **Liam's integration:** reconcile `package.json` with PR #4, move the SMS store and identity onto the contracts, and decide on an adapter server identity ([integration-handoff.md](integration-handoff.md)).
6. **Before real data:** the gates in [security-gates.md](security-gates.md), including passkeys, the privacy programme and the T35 transfer assessment.
