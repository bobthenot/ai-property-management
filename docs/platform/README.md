# Connected platform — implementation (M0/M1)

**Status, 3 December 2026:** M0 (identity, workspaces, authorization) and M1 (canonical digital property: properties, authority, parties, spaces, assets, audit, events and outbox) are implemented and tested locally against a full local Supabase stack. **Nothing has been applied to the hosted staging database or deployed.** This implements the *proposed* baseline in [infrastructure-contract.md](../infrastructure-contract.md) and the *proposed* ADR-0011, ADR-0012 and ADR-0013. None of them has founder acceptance yet.

| Document | What it covers |
|---|---|
| [local-development.md](local-development.md) | Prerequisites, first run, daily commands, tests, troubleshooting |
| [database.md](database.md) | Tables, scope keys, authorization model, commands, error codes, release gates, migrations |
| [staging.md](staging.md) | How to apply migrations to staging and deploy to Vercel, the environment variables, and the current blockers |
| [integration-handoff.md](integration-handoff.md) | For Liam: contracts, fixtures, what changes in the channel adapters, what is not available yet |
| [security-gates.md](security-gates.md) | Known limitations and the gates before any real data |
| [reconciliation.md](reconciliation.md) | How the brief, the contract and earlier documents were reconciled, and the deviations |
| [implementation-report.md](implementation-report.md) | Founder handoff report: what was built, the commands run and the results |
| [lease-intake.md](lease-intake.md) | M3 first slice: lease upload, checks, extraction of terms, rules and sections, owner review |
| [../process/builder-protocol.md](../process/builder-protocol.md) | **How we work (from 5 December 2026):** the builder protocol, measured by the operator's real workflows |
| [../triana/operator-discovery.md](../triana/operator-discovery.md) | Triana operator discovery: what to observe, where private notes live, and candidate workflows against the product |
| [integration-ledger.md](integration-ledger.md) | The single ledger: Triana tasks and the founders' decision inbox |
| [phase-2.md](phase-2.md) | **Start here (Phase 2):** integrated, persistent tenancy-first product: baselines, migrations, local launch, ledger, test evidence, security review, blockers, staging procedure |
| [consolidation.md](consolidation.md) | The consolidated branch (December 2026): the consolidated branch, migration list and rules, canonical tables, security review, release restrictions, how feature branches integrate, local launch |
| [integration-ledger.md](integration-ledger.md) | Tenancy-first MVP build: every feature branch, its tests, blockers and next integration action |
| [tenancy-onboarding.md](tenancy-onboarding.md) | P1/P2: document-driven onboarding and the tenancy lifecycle (domain code, not persisted) |
| [occupancy-extension.md](occupancy-extension.md) | Optional room-level rights and occupancy for co-living |
| [finance.md](finance.md) | P3: rent schedules, payments, reconciliation, expenses, agency statements (no payment processing) |
| [operations.md](operations.md) | P4: maintenance cases, approvals, inbox, deadlines, required actions |
| [portability.md](portability.md) | Portable property export and import dry run; preserving local records |
| [model-gateway.md](model-gateway.md) | Provider-neutral model gateway and the agent migration plan |
| [owner-experience.md](owner-experience.md) | Owner navigation and the local, fixture-backed review surface |

## What exists

```text
src/app/                 Next.js App Router: pages, /api/v1 route handlers, sign-in
src/proxy.ts             Session refresh, per-request CSP nonce, optimistic redirect
src/lib/                 env validation (fails closed), Supabase SSR client, API handler, logger
src/modules/records/     workspaces, memberships, properties, authority, parties, spaces, assets
src/modules/governance/  error contract, activity read model
src/modules/{cases,money,oversight}/  boundaries only (README), later milestones
src/integrations/        versioned adapter contracts, fake adapter, external-action gate
src/workflows/events.ts  domain event catalogue and envelope v1
src/intelligence/        model gateway interface only (reports "unavailable")
src/ui/                  design system and shared client components
supabase/                CLI v3 config (config.jsonc), 7 migrations, local seed, pgTAP tests, email template
scripts/                 admin CLI (named operations), local bootstrap
tests/                   unit, security (real Data API), e2e (Playwright), fixtures
```

## Milestone status

| Increment | Status |
|---|---|
| M0: app shell, local CLI, CI, auth, root identity | Implemented and tested locally. CI is defined and runs on GitHub after push. |
| M1: properties, parties, spaces, assets, authority, audit, events and outbox | Implemented and tested locally. The T35 empty fixture is seeded locally only. |
| M2: tenancies, rights, occupancy | Not started. The schema conventions, contracts and UI slots are prepared. |
| M3: documents, storage, evidence, facts | Not started. |
| Review fixes (A–G) | Explicit preview mode, owner invariant on every path, concurrency-safe tree and placement rules, readiness check, corrected security wording, full PR #4 reconciliation tested |
| M4: shared staging release | **Blocked**: no commercial-use Vercel team, founder approval pending, repository is public. Staging itself is verified healthy and empty. See [staging.md](staging.md). |
| M5–M6 | Not started. Integration contracts and gateway interface only. |
