# Tenancy-first onboarding and tenancy domain (Priorities 1–2)

> **Phase 2 (3 December 2026):** persisted and integrated. Intakes, drafts, term review, activation, participants and amendments are database commands (`20261205000000_tenancy_lifecycle.sql`), used by the owner UI and covered by the acceptance scenario. The status line below describes the pre-integration branch. See [phase-2.md](phase-2.md).

**Status (3 December 2026):** domain logic, contracts, evaluation harness, synthetic fixtures, UI components and tests on `feature/tenancy-onboarding`. **Not persisted.** Tenancy commands need the consolidated schema (Phase 2). Code: `src/modules/records/tenancy/`; UI: `src/ui/tenancy/`; tests: `tests/unit/tenancy/` (22).

## Flow

1. **Upload** the agreement (and optionally condition report, bond receipt, ledger, statements). This uses Liam's upload and extraction pipeline (PR #18); nothing here duplicates it.
2. **Extract.** The extractor returns `leaseTermsV1`: each term `found` / `unclear` / `not_stated`, with a value and verbatim evidence.
3. **Review.** `buildReview` makes one item per term, **all pending**. The owner confirms, changes (a reason is required), enters a missing value, or marks an optional term not applicable. "Confirm all found terms" is an explicit button, never automatic.
4. **Missing essentials.** `missingTerms` lists what blocks the tenancy (tenants, premises, type, start, end for fixed terms, rent amount, period and due day) and what is only recommended (landlord, bond).
5. **Compile.** `compileTerms` turns *only settled* values into `TenancyTerms`. Each term carries provenance (confirmed / edited with reason / owner-entered) and its evidence.
6. **Plan.** `planOnboarding` gives the ordered commands: reuse or create the property, the parties, the tenancy, participants, and lease version 1.
   - The jurisdiction, time zone and currency come from the owner, never the document.
   - Each step is labelled `m1` (available today) or `consolidation` (needs the tenancy commands).
7. **Operate.** `establishTenancy` creates the record shown on the tenancy dashboard.

No room inventory is required. A co-living room agreement onboards the same way; room rights are the optional extension on `feature/occupancy-domain`.

## Tenancy lifecycle

- States are derived from the records, never stored: `upcoming`, `fixed_term` (with days remaining), `periodic`, `fixed_term_ended_unresolved`, `notice_given`, `ended`.
- What happens when a fixed term ends depends on the jurisdiction. It comes from a **versioned profile marked `draft_unreviewed`**. AU-NSW continues the tenancy periodically and cites rule version `2026-12-03.draft`. Without a profile, the state is "decision needed" rather than a guess.
- Renewals and amendments add a confirmed version; earlier versions are kept as superseded.
- Bond lodgement, termination notices and their withdrawal, and contractual obligations are recorded. Obligations carry `lawfulnessReview: not_reviewed` — contractual terms are not assumed lawful.
- `tenancyAttention` produces inbox items: fixed term ending, ended without a rule, notice period running, bond not recorded or different from the agreement, and clauses flagged for review.

## Extraction evaluation

`evaluateExtraction(sourceText, extracted, gold)` scores each term. The outcomes are correct, correctly absent, flagged unclear, missed, wrong, hallucinated, ungrounded (the excerpt is not in the source) and value-not-in-evidence (the money amount is absent from its excerpt). It passes only with zero wrong, invented or unsupported values, and reports consequential-term recall. Synthetic fixtures: an NSW-style fixed-term lease and a periodic co-living room agreement. Real model runs plug in through the gateway (`feature/model-gateway`) once an evaluation budget is authorised.

## Integration with the consolidation (Phase 2)

- Replace the structural `ExtractedTermLike` with `import { leaseTermsV1 } from "@/integrations/contracts/lease-terms"`, and validate inputs with it.
- `TenancyRecord` maps onto `public.tenancies` and `public.lease_versions` (status `verified`/`superseded`, `source_document_id`). Confirmed terms map onto `verified_facts` via Liam's fact-review commands, keeping his review events as the audit trail.
- Implement `create_tenancy`, `add_tenancy_participant` and `record_lease_version` as database commands with the same rules, and execute `planOnboarding` steps through them in one authorised flow.
- Bond records, obligations and lifecycle events need tables or fact keys agreed with Liam. Do not add a parallel schema.
