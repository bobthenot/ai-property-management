# Triana: operator discovery

**Purpose:** learn how the operator runs the property today, before building anything more. Then compare the product with that workflow, name the adoption blockers, and choose the smallest sufficient improvement ([builder protocol](../process/builder-protocol.md) §6).

**Status, 5 December 2026:** discovery has started. Nothing below is an accepted requirement. Every workflow is a hypothesis until an observation confirms it.

## Rules for evidence

- **Where notes live.** Observation notes, screenshots, spreadsheets and messages stay **outside Git**, in `~/property-os-private/triana/` (mode 700). A copy of the note template is there.
- **Redaction.** Refer to rooms and people by alias (Room 1–10, Resident A, Contractor X). Round amounts or give ranges if exact figures aren't needed. Don't copy tenant names, phone numbers, IDs, IBANs or contract text into the repository, into prompts sent to outside services, or into test fixtures.
- **Only patterns enter Git.** For example: "rent arrives by transfer and Bizum, checked weekly in the bank app, about 40 minutes a month". Never the underlying records.
- **Product work** uses synthetic examples until the real-data gate is approved (ledger task TRI-001).

## What to capture for each workflow

One card per recurring workflow. Watching the operator do it, or walking through last month's instance, beats a hypothetical description.

| Field | What to note |
|---|---|
| Trigger | What starts it (a date, a message, a move-out, a bank notification) |
| Frequency | How often, and how many rooms or people are involved |
| Steps today | What the operator actually does, in order |
| Tools | Spreadsheet, bank app, WhatsApp, email, paper, Drive, the gestor's portal |
| Time | Minutes per occurrence, and per month |
| Documents | What is read, produced or kept |
| What goes wrong | Misses, late discoveries, disputes, double entry in the last three months |
| Workaround | How it is caught or fixed today |
| Done means | How the operator knows it is finished |
| Device and language | Phone or laptop; Spanish or English |
| Would give up first | If the operator could drop one chore, would it be this one? |

## Candidate workflows for a Madrid co-living house (hypotheses)

| # | Workflow | Likely frequency | What the product does today | Known gaps (from the 5 December walkthrough) |
|---|---|---|---|---|
| A | Collect and check rent; chase late payers | Monthly, per room | Rent schedule per room agreement, bank CSV import with look-alike decisions, arrears and "paid to", overview alerts (**integrated**, synthetic only) | English and AUD wording; no grouping by month; Bizum or cash handling unknown; no automatic bank feed; reminders can't be sent (live sends are off) |
| B | Room turnover: contract, deposit (*fianza*), move-in, move-out, deposit return | Several times a year | Upload a contract, review its terms, activate; record the deposit; end a tenancy; room rights (**integrated**) | Spanish contracts not tested with the real reader; the Madrid deposit lodgement isn't modelled; no inventory or check-in record; no deposit-return workflow |
| C | Repairs reported by residents | Weekly or monthly | Cases, who is affected, contractors, quotes and spend approval (**integrated**); SMS intake (fake provider only) | Residents probably use WhatsApp; the Inbox is empty without live channels; contractors are entered manually |
| D | Shared running costs: utilities, internet, cleaning, supplies | Monthly | Expenses, one at a time (**persisted**, but hard to find) | No expenses page of its own; no import; utility splitting or inclusion is unknown |
| E | Owner costs: *comunidad*, IBI, insurance | Monthly or yearly | Expenses (as above) | No place for the documents (invoices, policies); no recurring entries |
| F | Annual accounts and tax (income and expenses for the *gestor*) | Yearly | Cash-basis income and expense summary per property (**integrated**) | No export or statement for the *gestor* |
| G | Talking to residents: rules, notices, conflicts | Ad hoc | Not covered (live messaging is off) | Probably out of scope at first |
| H | Finding documents: contracts, receipts, IDs | Ad hoc | Leases only (**integrated**) | No general document vault |

Leasing, advertising and tenant screening stay out of scope (plan and ADRs).

## Baseline to record before any change

- Minutes per month for each workflow (A–H).
- How many tools are used, and where the same data is entered twice.
- Misses in the last three months: rent noticed late, a repair forgotten, a deposit or document that couldn't be found.
- The operator's own ranking of the three most annoying tasks.
- Device (phone or laptop) and language preference.

## From evidence to work

1. Score each observed workflow: frequency × time × pain × risk of a miss.
2. Pick **one** workflow. Write the operator's acceptance scenario in their own terms, for example: "at the start of the month I can see which rooms haven't paid, without opening the bank app".
3. Compare the product with that scenario in a browser, on synthetic data shaped like the observation.
4. List the adoption blockers. Choose the smallest change that removes them. A manual, assisted step is acceptable.
5. Open a task contract (TRI-00N) in the [integration ledger](../platform/integration-ledger.md).
6. After real use, record before and after: minutes, duplicate entry, closure.
