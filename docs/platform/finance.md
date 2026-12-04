# Finance (Priority 3): expected rent, received payments, expenses

> **Phase 2 (3 December 2026):** persisted and integrated. Payments, imports, reversals, bonds, notices and expenses are tables and commands (`20261205010000_tenancy_records_and_finance.sql`); expected rent is derived from the confirmed terms. Agency statements remain domain-only. The status line below describes the pre-integration branch. See [phase-2.md](phase-2.md).

Module: `src/modules/money/` (pure, deterministic TypeScript). Presentational panels: `src/ui/finance/finance-panels.tsx`. Tests: `tests/unit/finance/`.

**Status: domain logic and fixtures only.** There are no finance tables yet, and nothing here is persisted or deployed. Rent schedules are built from the tenancy domain (`@/modules/records` → `tenancy`), which itself waits for Liam's `tenancies` / `lease_versions` tables (Phase 2 consolidation).

## Boundaries

- **Expected and observed money stay separate.** A `RentCharge` is what the confirmed agreement says is due. A `RentPayment` is money the owner recorded or imported as received. Rent is never "paid" unless a recorded payment was allocated to it.
- **No payment processing, no custody of funds, no bank connections.** Bank and ledger data come from files the owner provides; they are previewed before anything is saved.
- **Only confirmed terms.** Schedules come from `TenancyRecord.versions`, which onboarding builds only from owner-confirmed terms. Unverified model output never reaches this module.
- Money is integer minor units plus an ISO currency. Dates are local `YYYY-MM-DD`.

## Rent schedule (`schedule.ts`)

`scheduleForTenancy(tenancy, through)` returns the charges due on or before `through`.

| Convention | Rule |
|---|---|
| Timing | Rent in advance, one charge per period, due on the agreed day (a weekday for weekly/fortnightly, a day of the month for monthly) |
| Start stub | If the tenancy starts before the first due day, the stub is prorated |
| Proration | Weekly ÷ 7, fortnightly ÷ 14, monthly × 12 ÷ 365 per day; rounded once per charge |
| Short months | Day 29–31 due dates clamp to the month's last day and return to the anchor the next month |
| Rent changes | Each confirmed agreement version is a segment from its effective date |
| End | Recorded end, or a termination notice's end date, with a prorated last period. A fixed term ending under a jurisdiction profile that continues periodically (AU-NSW draft) keeps charging; an unknown profile stops at the end date |
| Horizon | `through` limits which charges are listed; it never clips a period |

These are documented conventions, not legal advice. Jurisdiction-specific rules are in the tenancy profiles (`draft_unreviewed`).

## Payments and ledger import (`transactions.ts`)

`importLedgerCsv` reads a CSV with date and amount columns (header names such as `Date`, `Amount`, `Credit`, `Description`/`Reference`). It accepts ISO and `DD/MM/YYYY` dates and `$1,234.50`, `(20.00)` and `-20` amounts. It returns a preview:

- `payments` (credits only);
- `issues` per row: `invalid_date`, `invalid_amount`, `debit_ignored`, `duplicate_in_file`, `already_imported`, `missing_column`;
- totals.

Identical rows within one file are flagged, not silently merged, so the owner can confirm whether they are two real payments. Re-importing the same file is safe: each row's `sourceKey` (date, amount, normalised reference) is checked against keys already recorded.

## Allocation and balances (`allocation.ts`)

`allocatePayments({ charges, payments, asOf })` allocates oldest charge first, in receipt order. It supports partial payments and holds overpayments as credit. Payments after `asOf`, or for another tenancy or currency, are not applied; the last two are listed as `unallocatedPayments`. The result gives, per charge, `paid` / `part_paid` / `unpaid` / `not_yet_due` and whether it is overdue, plus arrears, credit, received, expected to date and the "paid to" date.

## Expenses and summaries (`expenses.ts`)

`Expense` records a category, payee, incurred and paid dates, an optional invoice document and an optional maintenance case. `propertySummary` is cash basis: rent by `receivedOn`, expenses by `paidOn`, estimates excluded. It reports totals by category and counts expenses without an invoice.

## Agency statement review (`agency-statement.ts`)

`reviewAgencyStatement` compares an owner statement with the expected schedule and the agreed management fee rate, and raises questions; it never "corrects" the statement:

- printed totals that don't add up;
- rent collected below or above expected;
- a management fee that differs from the agreed rate (tolerance: the larger of $1 or 1%);
- disbursements without a description.

## Using it

```ts
import { allocatePayments, importLedgerCsv, scheduleForTenancy } from "@/modules/money";

const charges = scheduleForTenancy(tenancyRecord, "2026-12-31");
const preview = importLedgerCsv({ csv, currency: "AUD", tenancyId: tenancyRecord.id, source: "ledger_import", newId: () => crypto.randomUUID() });
const balance = allocatePayments({ tenancyId: tenancyRecord.id, currency: "AUD", charges, payments: preview.payments, asOf: "2026-12-03" });
```

`tests/support/tenancy-fixtures.ts` builds the synthetic NSW lease and the co-living room agreement through the real onboarding path.

## Persistence later (proposed, not built)

These would be additive migrations after consolidation, following the command-only write model in [database.md](database.md):

- `rent_charges` (derived; regenerable from versions, so possibly a view or cache);
- `payments_received` with a unique `(workspace_id, tenancy_id, source_key)`;
- `payment_allocations`;
- `expenses` with an invoice `document_id` (M3);
- `agency_statements` and their lines.

None of this is a parallel schema: tenancy keys refer to Liam's `tenancies`.
