# Build plans

Plans 1 to 6 are the Triana pilot items Liam asked for on 8 December 2026. Plans 8 to 13 cover the texting agent's gaps and the Applicant Screener (also 8 December, see below). Plan 7 (tenant paperwork) is on branch `claude/tenant-paperwork-plan` and plan 14 (owner agent) is in PR #27. Each covers the goal, what is on `main` today (`3f52bca`, after PR #23), the design, schema and migration changes, tests, and open questions. They are plans only: nothing here changes code or the database.

| # | Plan | Triana task (Sol's ledger, PR #21) | Risk | Depends on |
|---|---|---|---|---|
| 1 | [Spanish owner screens](01-spanish-owner-screens.md) | TRI-010 (after TRI-008, done in PR #22) | low | none |
| 2 | [Repair tasks with notes and photos](02-repair-tasks-notes-photos.md) | TRI-011, TRI-013 (workflows 3, 5, 7) | high (new schema, staff access) | plan 4 for agent writes |
| 3 | [Supply lists](03-supply-lists.md) | TRI-014 (workflow 9) | medium | plan 2 (tasks) |
| 4 | [Separate, limited database access for agents](04-agent-runtime-identity.md) | release blocker 1 in `docs/platform/consolidation.md` §6 | high (security) | none; blocks any hosted agent runtime |
| 5 | [Lease extraction fixes](05-lease-extraction-fixes.md) | phase-2 §10 item 1 (real reader) | medium | none |
| 6 | [Remaining texting fixes](06-texting-fixes.md) | TRI-018 groundwork | medium | none (dispatch stays gated) |
| 7 | [Agent-sent paperwork for tenant requests](07-tenant-paperwork.md) | new (Liam, 7 December) | medium (tenant signs) | none; closes plan 6's landlord-alert gap |
| 8 | [Owner hand-offs that really reach the owner](08-owner-handoffs.md) | audit H3 | medium | plan 14's `owner_inbox_items` |
| 9 | [Outbound and building-wide notices](09-tenant-notices.md) | new (Liam, 8 December) | medium | plan 8 |
| 10 | [Complaint case type](10-complaints.md) | new (Liam, 8 December) | medium | plans 8, 9 |
| 11 | [Move-out conversation](11-move-out.md) | new (Liam, 8 December) | medium to high | plans 8, 9; plan 7 for the signed notice |
| 12 | [Lease renewal requests](12-renewal-requests.md) | new (Liam, 8 December) | low to medium | plan 8 |
| 13 | [Applicant Screener](13-applicant-screener.md) | design input `applicant-screener.md` | high (legal, sensitive data) | plans 4, 8, 14; real-data gate; counsel |
| 14 | Owner agent (PR #27) | new (Liam, 8 December) | see PR | none |

## Later plans

| # | Plan | Risk | Depends on |
|---|---|---|---|
| 14 | [The owner agent (run everything by text)](14-owner-agent.md) | high (acts as the owner) | plan 4; plan 7 for forms; plans 08 to 13 for hand-off kinds |
| 15 | [Automatic lease reading](15-automatic-lease-reading.md) | medium to high (hosted agent, unattended spend) | plan 5; plan 16 (hosting); plan 4 step 1 before hosted staging |

Plans 08 to 13 (tenant hand-offs, notices, complaints, move-out, renewals, screener) are built on branch `claude/project-thread-6rrzuc`.

## Suggested order

1. **Plan 5** (lease extraction) and **plan 6** (texting fixes) first: both are code-only or close to it, already have a known test bed (the 2434 Fulton lease and the maintenance eval), and unblock what the agents say and know.
2. **Plan 1** (Spanish screens) in parallel: low risk, no schema, and it is the Owner's first impression.
3. **Plan 4** (agent identity) before any agent runs anywhere but a founder's machine.
4. **Plan 2** (tasks, notes, photos), then **plan 3** (supply lists), which reuses plan 2's task table.

For plans 8 to 13:

1. **Plan 14's owner inbox, then plan 8**: every other plan here hands work to the owner, and today those hand-offs go nowhere (audit H3).
2. **Plan 12** (renewals) and **plan 10** (complaints): small, mostly a sub-agent plus one table.
3. **Plan 9** (notices), then **plan 11** (move-out), which uses plan 9's notice copy and plan 7's signed form.
4. **Plan 13** (screener) last, slice by slice: slice 1 (criteria and rules engine) needs no applicant data and can start any time; slices 2 to 5 wait for plan 4, the real-data gate and counsel review of the first jurisdiction.

Migration slots for plans 8 to 14 (after plan 7's `20261209200000`): `20261210010000` owner inbox (plan 14, also used by plan 8), `20261211020000` notices, `20261211030000` complaints, `20261211040000` move-outs, `20261211050000` renewal requests, `20261211060000` applicant screening (moved after the audit fixes' `20261210100000` to `20261210300000`). Plan 14's other migrations start at `20261210070000`.

## Decisions these plans follow

- **Claude may read real tenant data** (Liam, 7 December 2026). This lets Claude read real leases and messages while building and testing. It does not by itself open the platform's real-data gate (TRI-001: EU hosting, GDPR basics, workspace classification), which still blocks real data on shared staging. Real lease content never goes in git.
- **All data lives in Supabase.** No local-file or in-memory stores outside unit tests.
- **Released migrations are immutable.** Every change is a new forward-only migration after `20261208010000_dispatch_mandate.sql`, and the readiness version moves to the newest one.
- **Dispatch rule** (Liam, 7 December 2026, merged in PR #23): urgent and emergency jobs go to the contractor at once under the owner's standing mandate, with a copy to the owner; routine jobs wait for the owner's approval. This was an exception to Sol's Phase 2 policy (`docs/platform/phase-2.md` §2); **Sol approved auto-sending urgent repairs** (Liam, 8 December 2026). Everything else still follows Sol's rule that a message goes out only after the owner approves its exact text.
- **Email and voicemail channels are off the plan for now** (Liam, 8 December 2026). Their plan PRs (#5, #6) stay open but are not being built; plans 8 to 13 use SMS and the owner app only.
- **No hand-off without a real alert** (plan 8): the tenant is told something was passed on only when the owner was actually alerted.
- **Tenant texts read like a person** texting: short, a follow-up question, no lease citations unless asked (`src/intelligence/sms-style.ts`).

## Where Sol's PR #21 overlaps

PR #21 (`process/triana-builder-protocol`, open) adds `CLAUDE.md`, the builder protocol, the integration ledger (TRI-000 to TRI-022) and the Triana gap analysis. It is not merged, so these plans link to its branch where they cite it. Overlaps are noted in each plan. In short:

- Its `CLAUDE.md` says "discovery first" and "synthetic data only until the real-data gate is approved". Plans 2 and 3 keep their designs small for that reason and list the operator questions they depend on.
- Its ledger should get a row for each plan when both are merged; the TRI numbers above are the mapping.
- It changes `src/modules/money/amount.ts`, `expenses.ts` and several owner pages. Plan 1 touches the same pages, so plan 1 should start after PR #21 merges, or rebase onto it.
