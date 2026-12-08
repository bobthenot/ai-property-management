# Plan 3: Supply lists

**Ledger:** TRI-014 (Sol's PR #21). **Workflow:** 9, "Cleaning & inspection submits a supply list". **Risk:** medium (lowered from high once the founder said supplies are a list, not an approval).

## Goal

Cleaning staff send a list of supplies they need, usually as a text. The Owner sees the list, marks items bought, and the cost becomes an expense. There is no approval step (gap analysis answer 4).

## Current state on main

- There is nowhere to record a supply list. Today it is a WhatsApp message to the Owner, who buys occasionally.
- `public.expenses` (migration `20261205010000`) has `category`, `payee`, `description`, `incurred_on`, `paid_on`, `amount_minor`, `currency`, `status`, `source_kind` and `source_id`. `source_kind` already allows an expense to point back at what created it (maintenance cases use it).
- Expenses are entered on a room's finance page; TRI-009 adds a property-level expenses page.
- The SMS director routes only tenant messages; staff have no sender role yet.

## Design

1. **A supply list** belongs to a property and has items, a sender (a staff party), a status (`open`, `partly_bought`, `bought`, `cancelled`) and a received time.
2. **Items** have a name, a quantity (free text, such as "2 packs"), and a status (`needed`, `bought`, `not_buying`). Optional notes.
3. **From a message.** When a known staff sender texts something that reads as a supply list, the director routes it to a new `supplies` sub-agent. The model only splits the text into items (name, quantity); code decides everything else. The reply confirms in one short line ("Got it, 6 items for Calle Triana. I'll let the owner know."), in the sender's language.
4. **Before channels are live,** a member can paste or type the list on the web; same tables.
5. **The Owner buys.** On the list page the Owner ticks items bought and enters one total, the payee (shop) and the paid date. That creates one expense with `category = 'supplies'` (or the closest existing category, see questions), `source_kind = 'supply_list'` and `source_id` = the list.
6. **A task** (plan 2, kind `purchase`) is created for the Owner when a list arrives, so it shows in required actions. It closes when the list is `bought` or `cancelled`.
7. **Recurring items** (the same 10 things every two weeks) are not in scope. If the operator shows that pattern, a "repeat last list" button is the smallest fix.

## Schema and migration changes

Forward migration `2026120904xxxx_supply_lists.sql`, after plan 2's:

- `public.supply_lists` and `public.supply_list_items`, workspace-scoped with composite FKs and member-select RLS.
- Commands: `create_supply_list` (member), `agent_record_supply_list` (agent runtime, bound to its property per plan 4), `set_supply_item_status`, `record_supply_purchase` (editor or above; writes the expense and closes the task in one transaction).
- `expenses.source_kind`: allow `'supply_list'`. If `expenses_category_check` lacks a supplies category, add one; both are in released migrations, so drop and recreate the constraints in the new migration.
- Bump the readiness version.

## Tests

- pgTAP: recording a purchase creates exactly one expense in the property's currency and closes the task; a second call with the same idempotency key does nothing.
- Security: other workspaces cannot read lists; viewers cannot record purchases.
- Unit: the item splitter handles commas, new lines, bullets, quantities in Spanish ("2 paquetes de bayetas") and refuses a message with no items.
- Agent eval: five staff messages, three of them lists, two not (a repair report, a question); only the lists become lists.

## Open questions

1. Are supplies approved before buying, or reimbursed after? Is there a spending limit? (Operator question 4.) The plan follows the founder's answer that there is no approval.
2. Does the cleaner sometimes buy and get reimbursed? If so, the expense payee is the cleaner, and a reimbursement status is needed.
3. Which expense category: a new `supplies` or the existing `repairs_maintenance`/`cleaning`? Check the Owner's spreadsheet categories.
4. Is the list per property, or one list across properties?

## Overlap with Sol's PR #21

TRI-014 in Sol's ledger waits on TRI-011 (tasks, plan 2) and the list format. PR #21's TRI-007 fixed `expenses` categories in the UI; this plan must keep the UI list and the database check in step (Sol's drift test in `tests/unit/finance/expense-categories.test.ts` will catch a mismatch).
