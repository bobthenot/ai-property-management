# Integration ledger

The **single ledger** for Property OS work, under the [builder protocol](../process/builder-protocol.md). One row per task. Capability status for the platform as a whole is in [phase-2.md](phase-2.md) §5.

## Triana pilot (current)

**Baseline:** `main` @ `6d72422`. Hosted staging and the founder's local database are at schema `2026-12-05.pilot-controls`. Gap analysis: [docs/triana/gap-analysis.md](../triana/gap-analysis.md).

| ID | Problem (evidence) | Owner | Depends on | Risk | Status | Candidate SHA / tests | Review | Next action |
|---|---|---|---|---|---|---|---|---|
| TRI-000 | Baseline of how the operator runs Triana ([discovery guide](../triana/operator-discovery.md)). Two rounds of founder answers recorded 5 December | founders + orchestrator (analyst) | — | low | building | — | — | Still open: the bank and an export, how repairs are confirmed (observe), the dormakaba answers from Local operations |
| TRI-001 | Real-data gate: EU project, privacy basics, processor agreements, access, retention, restore, passkeys | orchestrator (data/security); founders decide | inbox 1–6 | high | blocked | — | — | Founder decisions |
| TRI-002 | Activated agreement showed meaningless blockers and lost source passages (walkthrough) | orchestrator | — | low | accepted-for-integration | `532c875`; typecheck, lint, unit, browser check | orchestrator (low tier) | Integrate |
| TRI-006a | Typed amounts misread by 100× (e.g. "650,00" became 65,000) | feature engineer + orchestrator | — | medium | accepted-for-integration | `625402f`; 452 unit, 12 database finance tests | Three reviews; the typed-amount part was confirmed on 29 cases | Integrate |
| TRI-006b | Bank-file import for Spanish exports. A general reader was escalated after two repair cycles (silent misreads, some pre-existing); the reader is restored to its previous behaviour | data/security | the bank name and a blanked export | high | blocked | — | — | Rebuild around that one format: anything else refused, every amount shown before saving. Record rent by hand meanwhile |
| TRI-007 | Expense categories offered ≠ categories the database accepts (analysis C) | orchestrator | — | low | accepted-for-integration | `ca51430`; drift unit test, every category recorded in the database | orchestrator (low tier) | Integrate |
| TRI-008 | Money and dates hard-coded en-AU/ISO in 11 places; Australian defaults for new properties | — | — | low | ready | — | — | Lease |
| TRI-009 | No property-level expenses page; "paid" is always today; hard on a phone | — | TRI-007 | low | ready | — | — | Lease |
| TRI-010 | The Owner can't review in Spanish; language should be Spanish or English per person | — | TRI-008 | low | ready | — | — | Lease after TRI-008 |
| TRI-011 | No assignable task (rent follow-up, inspection, verification, purchase request) | data/security (single schema owner) | founder approval of the design | high | blocked | — | — | Design note for approval |
| TRI-012 | Staff access. Staff work by phone and messaging, so: messaging first through the agent with per-sender permissions; desktop accounts only for the Owner, Local operations and the founder. Today any member sees everything and editors approve spending | data/security + Liam (channels) | ADR + founder decision | high | blocked | — | — | ADR draft |
| TRI-013 | Repair verification: record the contractor's "done" message and photo on the case; Cleaning & inspection checks in person and confirms with no extra steps | data/security | TRI-011/012; observe the current practice | high | blocked | — | — | Observe first |
| TRI-014 | Supplies: Cleaning & inspection's list, usually an Amazon delivery; the cost becomes an expense from the order (no approval step) | feature engineer | the order confirmation format | medium | candidate | — | — | — |
| TRI-015 | One bank export can't be split across rooms | data/security | TRI-006; how transfers are referenced | high | blocked | — | — | Operator evidence |
| TRI-016 | Contractor job page only in the SMS server | — | operator evidence | high | candidate | — | — | — |
| TRI-017 | Connect dormakaba Mobile Access ([plan](../triana/dormakaba-access.md)). "Mobile Access" is the residents' app; the system behind it (resivo, exivo or evolo smart) decides what can connect. Stage 0 needs no connection; Stages 1 and 2 need the vendor API and a separate authorisation | orchestrator + Local operations | Local operations' answers (10 questions) | high | candidate (research done) | — | research: no public API docs, no documented read-only scope, revocation applies only when the resident's app refreshes | Residents use the Mobile Access app, with per-person access to their room, garage and house door or gates (so it is likely exivo or evolo smart). Keys are sent from an app and/or a website, which points to exivo. Confirm with the website address or app name, then ask the installer for the API terms |
| TRI-018 | Residents and staff talk to the platform by WhatsApp or SMS through the communications agent (late-rent reminders, repair updates, supply lists) | Liam (channels) + orchestrator | live-channel gate; WhatsApp Business provider; privacy (TRI-001) | high | candidate | — | — | Coordinate with Liam; provider options |
| TRI-019 | Approve from the phone: a reply approves a drafted message or action, still bound to its exact content | data/security | TRI-018 | high | candidate | — | — | Design note |
| TRI-020 | Residents as participants: a mobile page with no app (their agreement, payments and receipts, requests with photos, house notices) plus SMS/WhatsApp through the agent | Liam (channels) + data/security | TRI-001, TRI-018, an ADR on resident access | high | candidate | — | — | ADR draft for resident access |
| TRI-021 | Automatic late-rent reminders and late charges under an Owner-approved standing policy; charges only as the signed agreement states | data/security | ADR-0004 amendment; legal check (Spain); payment data reliably current (TRI-006b or a bank feed); TRI-018 | high | blocked | — | — | Founder decisions 12–13 |
| TRI-022 | Arrival set up in advance: a pre-arrival page and checklist, an expected-access list for Local operations (Stage 0); later, keys issued with validity from move-in to move-out (Stage 2) | orchestrator + Local operations | TRI-020; TRI-017 answers; access authorisation for Stage 2 | high | candidate | — | — | Stage 0 once residents are participants |
| TRI-023 | Signing agreements electronically (valid in Spain) | — | a provider choice; legal check; TRI-020 | high | candidate | — | — | Founder decision 14 |

Superseded: TRI-003 (navigation and wording) is kept as a candidate inside TRI-010. TRI-004 became TRI-008 and TRI-010. TRI-005 became TRI-007, TRI-009 and the spreadsheet import, which waits for the file.

**Dependencies:**
- TRI-008 → TRI-010.
- TRI-006b waits for the bank export.
- TRI-018 → TRI-019; TRI-018 and TRI-001 gate every live message.
- TRI-007 → TRI-009.
- TRI-011 → TRI-013 and TRI-014.
- TRI-012 gates any staff account.
- TRI-001 gates all real data.
- The schema tasks (011–015) have one owner and run one after another.

Statuses: `candidate` (a hypothesis), `ready → leased → building → verifying → reviewing → accepted-for-integration`, or `blocked`.

### Founder inbox (material decisions only)

1. **Repository:** make it private, and turn on MFA for every infrastructure account.
2. **Real Triana data:**
   - a new EU Supabase project (Paris or Frankfurt, Pro plan at $25 a month) with a Vercel Pro team ($20 per seat a month) and EU functions;
   - staging stays synthetic.
3. **GDPR:**
   - The Owner is the controller and Property OS its processor.
   - Residents receive an information notice.
   - Processor agreements with Supabase, Vercel and the email provider.
   - Decide whether Anthropic may see real data; until then, no model calls on real data.
   - A professional check.
4. **Retention** periods, and how audit history is erased.
5. **Staff access:** which roles get accounts, and what each may see (TRI-012).
6. **Accept ADR-0011, 0012 and 0013**, or amend them.
7. **Bank:** start with the bank's own export (TRI-006/015); an aggregator only later.
8. **dormakaba:** manual comparison only; no issuing or revoking access.
9. **Bank date column:** when an export has both *Fecha valor* and *Fecha operación*, which one counts as the date the rent arrived? TRI-006 defaults to *Fecha valor*.
10. **TRI-006, decided 5 December:** keep the typed-amount fix; restore the bank reader; rebuild bank import around the operator's export. (Original escalation below.)
11. **WhatsApp:** a WhatsApp Business provider and the live-channel gate are needed for messaging-first staff and resident workflows (TRI-018). This is shared with Liam's channel work.
12. **Automatic late-rent reminders (TRI-021).**
    - Approve one standing policy: templates, timing, channel and stop conditions.
    - This amends ADR-0004, which today allows only safety notices to run without per-message approval.
    - Accept the safeguard: no automatic reminder unless payments were reconciled within the last day.
13. **Late charges:** applied only where the signed agreement states them. Confirm with a professional that they are enforceable in Spain.
14. **E-signature (TRI-023):** choose a provider, and confirm legal validity under eIDAS for Spanish rental agreements.
15. **What a "new housemate" notice may share** (date, room, anything personal only with consent).

    Original escalation for item 10: **TRI-006, escalated.** A general bank CSV reader can't be made safe by counting cells; three reviews found silent misreads, some already present in today's importer. Recommendation:
    - (a) **Keep** the typed-amount fix (manual fields read "650,00" correctly and refuse ambiguous input; reviewers confirmed it).
    - (b) **Don't use bank CSV import for real data** until it is rebuilt around the operator's actual bank export: a fixed profile for that bank's columns and format, refusing anything else, with the owner reviewing every row's amount before recording.
    - (c) **Until then,** record rent manually, or import only files whose format has been checked.

    Waiting on: the bank name and an export with values blanked (operator question 1).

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
