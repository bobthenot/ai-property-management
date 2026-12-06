# Integration ledger

The **single ledger** for Property OS work, under the [builder protocol](../process/builder-protocol.md). One row per task. Capability status for the platform as a whole is in [phase-2.md](phase-2.md) §5.

## Triana pilot (current)

**Baseline:** `main` @ `6d72422` (PR #19 and PR #20 merged, 5 December 2026). Hosted staging and the founder's local database are both at schema `2026-12-05.pilot-controls`.

| ID | Problem (evidence) | Owner | Depends on | Risk | Status | Candidate SHA / tests | Review findings | Next action |
|---|---|---|---|---|---|---|---|---|
| TRI-000 | How does the operator run Triana today? Baseline the time, tools, misses and preferences ([operator-discovery.md](../triana/operator-discovery.md)) | Sol (as operator) + orchestrator (analyst, read-only) | — | low | building (gathering evidence) | — | — | Fill in workflow cards in `~/property-os-private/triana/`, outside Git; then score them and pick one workflow |
| TRI-001 | Real-data pilot gate: privacy and transfer assessment, hosting and processors, access, retention and deletion, backup and recovery, legal workflow review | orchestrator (data/security), founders decide | founder decisions (inbox 1–4) | high | blocked | — | — | Founder decisions below |
| TRI-002 | Defect (walkthrough, 5 December): an activated agreement's review page shows meaningless blockers, and confirmed terms no longer show their source passage | orchestrator | — | low | accepted-for-integration | see the TRI-002 commit; typecheck, lint, 447 unit tests, a browser check of an activated intake | orchestrator review (low tier) | Integrate with the next batch |
| TRI-003 | Navigation and wording: two menus, outdated "Available in M2/M3" labels, technical activity log | unassigned | TRI-000 (does it block the operator?) | low | candidate | — | — | Confirm with observation |
| TRI-004 | Spanish interface and Spanish terms (*fianza*, EUR, dates) | unassigned | TRI-000 (language preference) | medium | candidate | — | — | Confirm with observation |
| TRI-005 | Expenses and documents: a place of their own, import, recurring costs (*comunidad*, IBI, utilities) | unassigned | TRI-000 (workflows D, E, H) | medium | candidate | — | — | Confirm with observation |

Statuses: `candidate` (a hypothesis awaiting evidence), `ready → leased → building → verifying → reviewing → accepted-for-integration`, or `blocked`.

### Founder inbox (material decisions only)

1. **Repository visibility.** It is public. Make it private before any real material comes near it.
2. **Where real Triana data lives.** Staging is in Sydney and labelled synthetic. Spanish residents' data needs a privacy and transfer assessment; EU hosting alone may not be enough.
3. **Vercel plan.** A personal Hobby account can't be used commercially, and a team plan costs money.
4. **Operator language and device.** To be answered by TRI-000.
5. **Focus.** Is Triana (Madrid co-living) the wedge, or a learning case alongside the NSW thesis? This affects how much Spain-specific work is justified.

---

## History: parallel feature-branch build (4 December 2026)


> **Phase 2 (3 December 2026):** superseded for status by the Phase 2 ledger (five categories: fixture-backed, domain, persisted, integrated, release-ready). This page records the parallel feature-branch build. See [phase-2.md](phase-2.md).

**Updated 4 December 2026.** One row per work package. All branches start from `main` at `8083d3a` (PR #8 and PR #4 merged). None of them modifies Liam's branches, agent entry points, historical migrations or any database. All data is synthetic.

| Branch @ commit | Milestone / feature | Depends on | Acceptance tests completed | Outstanding blockers | Next integration action |
|---|---|---|---|---|---|
| `feature/occupancy-domain` @ `f263539` | M2 optional room-level rights and occupancy (co-living) | `main` | 19 unit tests (validation, overlap, inherited rights, capacity, commands) | Tenancy and lease-version tables (consolidation) | Persist on top of the consolidated `tenancies`/`lease_versions`: `tenancy_participants`, `tenancy_space_rights`, `occupancy_assignments` (additive migrations) |
| `feature/tenancy-onboarding` @ `6012ccb` | P1 document-driven onboarding, P2 tenancy lifecycle | `main`; mirrors `leaseTermsV1` (PR #18) structurally | 22 unit tests (review decisions, missing essentials, compile, plan, lifecycle, extraction evaluation) | `leaseTermsV1`, `tenancies`, `lease_versions`, document storage | Replace `ExtractedTermLike` with `leaseTermsV1` and wire the review panel to Liam's fact review; run the plan's consolidation steps as commands |
| `feature/finance-domain` @ `42ed532` | P3 rent schedules, payments, allocation, expenses, agency statements | tenancy-onboarding | 15 unit tests (proration, clamping, rent changes, notice end, horizon, allocation, CSV import, summaries, statement review) | Tenancy tables; finance tables not yet proposed for review | Propose additive migrations (`payments_received` unique on source key, allocations, expenses, statements) |
| `feature/operations-workflows` @ `18a668f` | P4 maintenance cases, approvals, inbox, deadlines, required actions | finance-domain; reads Liam's dispatch statuses | 12 unit tests, including the 7 maintenance scenarios | `maintenance_requests`, `maintenance_dispatches`, inbound storage, identity resolution | Turn logged requests into case reports. Add case tables referencing request IDs. Owner approvals go through command wrappers, and dispatch stays in Liam's tables |
| `feature/property-portability` @ `d5dde69` | WP-B portable format v1, read-only export, import dry run | `main` (M1 services) | 7 unit tests, e2e export, dry-run and outsider 404 (local stack) | None for export. Applying a plan is not built (needs review) | Founder exports the local co-living property ([portability.md](portability.md)). Later: reviewed "apply plan" step; format v2 adds tenancies |
| `feature/model-gateway` @ `7bdfca9` | WP-D provider-neutral gateway, fake and LlmClient providers, evaluation | `main` (`LlmClient`) | 13 unit tests (minimisation, fencing, schema, evidence downgrade, retries, policy, budget, evaluation) | Authorised budget for any paid call. Agent migration waits for consolidation | Move lease extraction and maintenance intake behind operations ([model-gateway.md](model-gateway.md), migration plan) |
| `feature/owner-experience` (this branch) | WP-E navigation, local review surface, acceptance scenario, this ledger | all of the above (merged) | Unit 377/377 (35 files); pgTAP 141/141; security 27/27; e2e 9/9, including the owner journey; preview 8/8, including the review-surface 404; prototype 7/7; lint, typecheck and type drift clean; production and preview builds succeed | Persistence for every owner section except Properties and Settings | After consolidation, rebase onto the consolidated `main` and replace fixture inputs with stored records, section by section |

## Notes for consolidation

- **Small follow-ups only on this branch:** pluralised action text, and the "approve contacting" priority now follows case urgency. These are in `src/modules/cases/required-actions.ts` on `feature/owner-experience`, not back-ported to `feature/operations-workflows`.
- **Merge order** (only one conflict, in `src/modules/records/index.ts`, resolved by keeping all namespace exports):
  1. `operations-workflows` (contains tenancy and finance);
  2. `occupancy-domain`;
  3. `property-portability`;
  4. `model-gateway`.
- **No migrations were added** on any branch. Every persistence step above is a proposal for review.
- **Not modified:** Liam's agent entry points (`src/intelligence/maintenance/*`, `legal/*`, SMS responders) and `src/intelligence/llm.ts`.
