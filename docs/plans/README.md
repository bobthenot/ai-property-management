# Build plans: Triana pilot items (8 December 2026)

Six plans, one per build item Liam asked for on 8 December 2026. Each covers the goal, what is on `main` today (`3f52bca`, after PR #23), the design, schema and migration changes, tests, and open questions. They are plans only: nothing here changes code or the database.

| # | Plan | Triana task (Sol's ledger, PR #21) | Risk | Depends on |
|---|---|---|---|---|
| 1 | [Spanish owner screens](01-spanish-owner-screens.md) | TRI-010 (after TRI-008, done in PR #22) | low | none |
| 2 | [Repair tasks with notes and photos](02-repair-tasks-notes-photos.md) | TRI-011, TRI-013 (workflows 3, 5, 7) | high (new schema, staff access) | plan 4 for agent writes |
| 3 | [Supply lists](03-supply-lists.md) | TRI-014 (workflow 9) | medium | plan 2 (tasks) |
| 4 | [Separate, limited database access for agents](04-agent-runtime-identity.md) | release blocker 1 in `docs/platform/consolidation.md` §6 | high (security) | none; blocks any hosted agent runtime |
| 5 | [Lease extraction fixes](05-lease-extraction-fixes.md) | phase-2 §10 item 1 (real reader) | medium | none |
| 6 | [Remaining texting fixes](06-texting-fixes.md) | TRI-018 groundwork | medium | none (dispatch stays gated) |
| 7 | [Agent-sent paperwork for tenant requests](07-tenant-paperwork.md) | new (Liam, 7 December) | medium (tenant signs) | none; closes plan 6's landlord-alert gap |

## Later plans

| # | Plan | Risk | Depends on |
|---|---|---|---|
| 14 | [The owner agent (run everything by text)](14-owner-agent.md) | high (acts as the owner) | plan 4; plan 7 for forms; plans 08 to 13 for hand-off kinds |

Plans 07 (tenant paperwork) and 08 to 13 (tenant hand-offs, notices, complaints, move-out, renewals, screener) are on their own branches.

## Suggested order

1. **Plan 5** (lease extraction) and **plan 6** (texting fixes) first: both are code-only or close to it, already have a known test bed (the 2434 Fulton lease and the maintenance eval), and unblock what the agents say and know.
2. **Plan 1** (Spanish screens) in parallel: low risk, no schema, and it is the Owner's first impression.
3. **Plan 4** (agent identity) before any agent runs anywhere but a founder's machine.
4. **Plan 2** (tasks, notes, photos), then **plan 3** (supply lists), which reuses plan 2's task table.

## Decisions these plans follow

- **Claude may read real tenant data** (Liam, 7 December 2026). This lets Claude read real leases and messages while building and testing. It does not by itself open the platform's real-data gate (TRI-001: EU hosting, GDPR basics, workspace classification), which still blocks real data on shared staging. Real lease content never goes in git.
- **All data lives in Supabase.** No local-file or in-memory stores outside unit tests.
- **Released migrations are immutable.** Every change is a new forward-only migration after `20261208010000_dispatch_mandate.sql`, and the readiness version moves to the newest one.
- **Dispatch rule** (Liam, 7 December 2026, merged in PR #23): urgent and emergency jobs go to the contractor at once under the owner's standing mandate, with a copy to the owner; routine jobs wait for the owner's approval. **This conflicts with Sol's Phase 2 policy** (`docs/platform/phase-2.md` §2: "A contractor is contacted only after the owner approves the exact message"). The mandate keeps Sol's approval lifecycle (the runtime approves under a recorded owner rule, checked by the database), but Sol should confirm.
- **Tenant texts read like a person** texting: short, a follow-up question, no lease citations unless asked (`src/intelligence/sms-style.ts`).

## Where Sol's PR #21 overlaps

PR #21 (`process/triana-builder-protocol`, open) adds `CLAUDE.md`, the builder protocol, the integration ledger (TRI-000 to TRI-022) and the Triana gap analysis. It is not merged, so these plans link to its branch where they cite it. Overlaps are noted in each plan. In short:

- Its `CLAUDE.md` says "discovery first" and "synthetic data only until the real-data gate is approved". Plans 2 and 3 keep their designs small for that reason and list the operator questions they depend on.
- Its ledger should get a row for each plan when both are merged; the TRI numbers above are the mapping.
- It changes `src/modules/money/amount.ts`, `expenses.ts` and several owner pages. Plan 1 touches the same pages, so plan 1 should start after PR #21 merges, or rebase onto it.
