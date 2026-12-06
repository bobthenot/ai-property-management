# Triana: gap analysis (5 December 2026)

**Baseline:** `c10e79e` (`main` @ `6d72422`, plus the process docs).

**Sources:**
- Three read-only analyses: pilot readiness, operational workflows, and finance and operator experience.
- The founder's walkthrough.
- Founder-reported roles: the Owner; Local operations (arrivals, digital access, payment follow-ups); Cleaning & inspection (cleaning, inspections, maintenance verification, incidents, supplies); the maintenance contractor; tenants.

Nothing here is a requirement until the operator's evidence confirms it. Task IDs refer to the [integration ledger](../platform/integration-ledger.md).

## The ten acceptance workflows today

| # | Workflow | Status | What prevents adoption | Next step |
|---|---|---|---|---|
| 1 | A lease is reviewed and tied to a room | **Works** (integrated, synthetic) | New properties default to AU-NSW/AUD; ES-MD is labelled "learning only" | Defaults follow the property (TRI-008) |
| 2 | Incoming rent is reconciled against the agreement | **Blocked** | **Spanish bank files are rejected, and once their headers match, amounts are wrong by 100×** (also in every manual amount field). Import works one room at a time, so a single bank export can't be split across ten rooms | TRI-006 (building); then TRI-015 once we know how residents reference transfers |
| 3 | Unpaid rent becomes a follow-up task for Local operations | **Partial** | The overdue alert is computed on each view, with no assignee and no "done". No task concept exists | TRI-011 |
| 4 | A tenant reports a maintenance issue | **Works with a member entering it** (the SMS intake works only with the fake provider) | Residents probably use WhatsApp, and live channels are off | A member records it for now; the channel is decided with evidence |
| 5 | Cleaning & inspection verifies the issue and attaches a photo | **Missing** | No way to add a note to a case after opening it; members can't upload photos | TRI-013 |
| 6 | The contractor receives an approved, simulated assignment | **Works** (simulated, plain text) | The job link exists only in the SMS server | Enough for the pilot (TRI-016 later) |
| 7 | Repair completion is verified | **Partial** | Any editor can close a case with no confirmation | TRI-013 (a verification note is required before closing) |
| 8 | The resulting expense is recorded | **Works, with friction** | Expenses sit on a room's finance page, "paid" always means today, and three categories were refused by the database (fixed in TRI-007) | TRI-009 |
| 9 | Cleaning & inspection submits a supply purchase request | **Missing** | No request or approval for spending outside a repair quote | TRI-014 (after TRI-011) |
| 10 | The Owner reviews finances, issues and decisions in Spanish | **Missing** | No translations at all; money is en-AU, dates are ISO, wording is Australian (bond, lodgement) | TRI-008, then TRI-010 |

## What can be reused as it is

- Agreement intake and review, with room rights.
- Rent schedules, allocation, arrears and look-alike payment decisions.
- The expense record, and the summaries by category and period.
- Maintenance cases: impact, quotes, the separate "who pays" track, contractor matching.
- One approval lifecycle, bound to the content hash, with follow-up when an approval lapses.
- The fake executor, the model budget, audit trails, isolation tests and the disposable test stacks.
- Liam's SMS intake and dispatcher, once channels are approved.

## What blocks real operator adoption (beyond the workflows)

1. **Real data isn't allowed yet.**
   - The database accepts only `synthetic` or `deidentified` workspaces, the app refuses real-data mode, and staging is in Sydney, used for tests and not production-grade.
   - The repository is public.
   - There is no privacy notice, processor agreement, retention plan, tested restore or passkey.
   - These are gates, not bugs (TRI-001).
2. **Roles are too broad for staff.**
   - Every member can read everything in the workspace: tenants, rents, leases.
   - An editor can also approve spending.
   - Local operations and Cleaning & inspection need a narrower participation (TRI-012, design first, high risk).
3. **Language.** The Owner works in Spanish; the product is English only.

## Can begin now (safe, independent, no dependence on documents)

| ID | Change | Risk | State |
|---|---|---|---|
| TRI-002 | An activated agreement shows its state and keeps each term's source passage | low | done (`532c875`) |
| TRI-007 | Expense categories match the database, with plain labels | low | done (`ca51430`) |
| TRI-006 | Spanish amounts in forms and bank CSV files: decimal comma, `;` delimiter, Spanish headers, ambiguous values rejected | medium | building, then independent review |
| TRI-008 | One money and date formatting module that follows the property (es-ES/EUR for Triana) | low | ready after TRI-006 |
| TRI-009 | A property-level expenses page with a paid date, usable on a phone | low | ready after TRI-007 |
| TRI-010 | Spanish for the Owner's screens (Overview, Finances, menu) | low | ready after TRI-008 |

## Depends on documents, integration details or founder decisions

| ID | Change | Waiting for |
|---|---|---|
| TRI-001 | Real-data gate: EU project, privacy basics, access, retention, restore | Founder decisions (inbox) and a professional GDPR check |
| TRI-011 | Assignable tasks (rent follow-up, inspection, verification, purchase request) | Approval of the design and the schema change (high risk) |
| TRI-012 | Restricted staff participation ("my tasks" only) | An ADR and founder decision; adversarial review |
| TRI-013 | Case notes, photos and verified closure | TRI-011/012 design; who confirms repairs today |
| TRI-014 | Supply purchase request → approval → expense | TRI-011; whether purchases are approved first or reimbursed |
| TRI-015 | One bank export split across rooms | How residents reference transfers; Bizum and cash share |
| TRI-016 | The contractor job page in the web app for case assignments | Operator evidence; external-surface review |
| TRI-017 | A dormakaba expected-access list, compared by hand | The product, app and admin account the operator uses (no access changes) |
| — | Spreadsheet import mapping (expenses, recurring costs) | The Owner's spreadsheet, provided through an approved process |
| — | Bank aggregator (read-only) | Only if manual export proves to be the real pain. GoCardless no longer accepts new sign-ups; Enable Banking covers the major Spanish banks, by quote |

## Questions for the operator

1. **Bank:**
   - Which bank, and is it a personal or business account?
   - Which export formats does it offer (CSV, XLSX, Norma 43)?
   - What is the header row of an export (values blanked)?
   - How do residents label their transfers?
   - How much rent arrives by Bizum or cash?
2. **Rent follow-up:** how and when does Local operations chase late rent today (WhatsApp, calls)? Who decides when to escalate?
3. **Repairs:**
   - How do residents report them?
   - Who confirms that a repair is fixed?
   - Are photos taken today, and where are they kept?
4. **Purchases:** are supplies approved before buying, or reimbursed afterwards? Is there a spending limit?
5. **dormakaba:**
   - Which product and app?
   - Is it cloud-connected or offline?
   - Are credentials mobile keys, PINs or cards?
   - Who holds the admin account?
   - Is there an installer contract?
6. **The spreadsheet:** which columns, which categories, recurring rows or actual payments, and whether costs are tracked per room or per property.
7. **Language and device** for each role (Owner, Local operations, Cleaning & inspection).
