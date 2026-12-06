# Triana: gap analysis (5 December 2026)

**Baseline:** `c10e79e` (`main` @ `6d72422`, plus the process docs).

**Sources:**
- Three read-only analyses: pilot readiness, operational workflows, and finance and operator experience.
- The founder's walkthrough.
- Founder-reported roles: the Owner; Local operations (arrivals, digital access, payment follow-ups); Cleaning & inspection (cleaning, inspections, maintenance verification, incidents, supplies); the maintenance contractor; tenants.

Nothing here is a requirement until the operator's evidence confirms it. Task IDs refer to the [integration ledger](../platform/integration-ledger.md).

## What the founder's answers change (5 December)

From [operator-discovery.md](operator-discovery.md):

1. **Messaging first for staff.** Local operations, Cleaning & inspection and the contractor work on their phones by WhatsApp or SMS. The platform should meet them there, through the communications agent (Liam's channel work), not ask them to use workspace screens. This also makes the staff-access problem (TRI-012) smaller: staff act through the agent, with narrow per-sender permissions, and only the Owner, Local operations and the founder need desktop accounts.
2. **Rent follow-up becomes an agent draft.** For an overdue room, the agent drafts a reminder; Local operations approves it; it goes out by the resident's channel. This needs a live channel (gated), WhatsApp Business access, and approval from the phone (TRI-018/019).
3. **Repair verification records what already happens.** The contractor's "done" message and photo land on the case, then Cleaning & inspection checks in person and confirms, with no extra steps. Observe the current practice before building (TRI-013).
4. **Supplies are a list, not an approval.** Cleaning & inspection sends a list; the Owner buys and records the cost (TRI-014, now lower risk).
5. **Language is Spanish or English per person.**
6. **dormakaba Mobile Access** is the product in use (TRI-017).

## Residents, automatic reminders and arrival (5 December, second round)

**Residents as participants (TRI-020).**
- **Exists:**
  - Liam's SMS assistant already takes maintenance reports with photos and answers questions from the uploaded lease (fake provider only).
  - The platform has each resident's agreement, payments and cases.
- **Missing:**
  - a resident view, as a mobile page with no app and a link sent by message, showing only their own agreement, payments, receipts, requests and house notices;
  - signing the agreement;
  - notifications.
- **Design constraints:**
  - A resident sees only their own records; this is new access, so it's high risk and needs an ADR and tests.
  - Signing needs a legally valid e-signature in Spain (eIDAS); choose a provider and get a professional check.
  - A "new housemate arriving" notice shares only what's needed (date, maybe the room), with consent for anything personal.
  - Every message goes out only once live channels are approved (TRI-018).

**Automatic late-rent reminders (TRI-021).** The founder wants no per-message approval. The safe form:
- **The Owner approves the policy once:**
  - templates in Spanish and English;
  - timing (for example the day after the due date, then after the agreement's grace period);
  - the channel;
  - stop conditions: payment recorded, a dispute flagged, a pause by Local operations.
- **The system then sends automatically within that policy,** and every send is audited.
- **A late charge is applied only as the signed agreement states it.** The grace period, late fee and amount are already lease terms the owner confirms. Whether a given charge is enforceable in Spain needs a professional check.
- **Two safeguards:**
  1. ADR-0004 currently allows only safety notices under a standing policy, so it needs amending.
  2. A reminder must never go to someone who has paid. **Payment records must be current before any automatic send** (for example, payments reconciled within the last day). While rent is recorded by hand (no bank import yet, TRI-006b), automation would risk false reminders, so it starts only once payment data is reliably fresh.

**Arrival with access set up (TRI-022).** When an agreement is activated with a start date, the resident receives arrival instructions and their dormakaba Mobile Access set-up before moving in, and access ends at move-out. How far this can be automated depends on which dormakaba system sits behind the Mobile Access app (resivo, exivo or evolo smart); see the staged plan in [dormakaba-access.md](dormakaba-access.md). Physical access stays a separately authorised, high-risk action with a manual fallback.

## The ten acceptance workflows today

| # | Workflow | Status | What prevents adoption | Next step |
|---|---|---|---|---|
| 1 | A lease is reviewed and tied to a room | **Works** (integrated, synthetic) | New properties default to AU-NSW/AUD; ES-MD is labelled "learning only" | Defaults follow the property (TRI-008) |
| 2 | Incoming rent is reconciled against the agreement | **Blocked for bank files; manual entry works** | Typed amounts now read Spanish decimals (TRI-006a). The bank-file reader can't be made safe for "any bank" (three reviews), so it will be rebuilt around the operator's actual export (TRI-006b). Import also works one room at a time, so a single export can't be split across ten rooms | Record rent by hand meanwhile; TRI-006b once the bank and a blanked export arrive; then TRI-015 |
| 3 | Unpaid rent becomes a follow-up task for Local operations | **Partial** | The overdue alert is computed on each view, with no assignee and no "done". No task concept exists. Today the follow-up is a WhatsApp message | TRI-011, then the agent draft through TRI-018/019 |
| 4 | A tenant reports a maintenance issue | **Works with a member entering it** (the SMS intake works only with the fake provider) | Residents probably use WhatsApp, and live channels are off | A member records it for now; the channel is decided with evidence |
| 5 | Cleaning & inspection verifies the issue and attaches a photo | **Missing** | No way to add a note to a case after opening it; members can't upload photos. Staff work by messaging, not screens | TRI-013, by messaging first |
| 6 | The contractor receives an approved, simulated assignment | **Works** (simulated, plain text) | The job link exists only in the SMS server | Enough for the pilot (TRI-016 later) |
| 7 | Repair completion is verified | **Partial** | Any editor can close a case with no confirmation | TRI-013 (a verification note is required before closing) |
| 8 | The resulting expense is recorded | **Works, with friction** | Expenses sit on a room's finance page, "paid" always means today, and three categories were refused by the database (fixed in TRI-007) | TRI-009 |
| 9 | Cleaning & inspection submits a supply list | **Missing** | No place for a supply list; today it is a message to the Owner, who buys occasionally | TRI-014: list from a message, the Owner marks items bought, the cost becomes an expense (no approval step) |
| 10 | The Owner reviews finances, issues and decisions in Spanish | **Missing** | No translations at all; money is en-AU, dates are ISO, wording is Australian (bond, lodgement). Spanish or English per person | TRI-008, then TRI-010 (per-person language) |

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
| TRI-006a | Typed amounts read Spanish decimals and refuse ambiguous input | medium | done (`625402f`, reviewed) |
| TRI-008 | One money and date formatting module that follows the property (es-ES/EUR for Triana) | low | ready |
| TRI-009 | A property-level expenses page with a paid date, usable on a phone | low | ready after TRI-007 |
| TRI-010 | Spanish for the Owner's screens (Overview, Finances, menu) | low | ready after TRI-008 |

## Depends on documents, integration details or founder decisions

| ID | Change | Waiting for |
|---|---|---|
| TRI-001 | Real-data gate: EU project, privacy basics, access, retention, restore | Founder decisions (inbox) and a professional GDPR check |
| TRI-011 | Assignable tasks (rent follow-up, inspection, verification, purchase request) | Approval of the design and the schema change (high risk) |
| TRI-012 | Staff access: messaging first through the agent, with per-sender permissions; desktop accounts only for the Owner, Local operations and the founder | An ADR and founder decision; adversarial review |
| TRI-013 | Case notes, photos and verified closure | TRI-011/012 design; who confirms repairs today |
| TRI-014 | Supply list from a message → the Owner marks items bought → expense (no approval) | TRI-011; the list format |
| TRI-015 | One bank export split across rooms | How residents reference transfers; Bizum and cash share |
| TRI-016 | The contractor job page in the web app for case assignments | Operator evidence; external-surface review |
| TRI-006b | Bank import rebuilt around the operator's actual export: a fixed format, anything else refused, every amount shown before saving | The bank name and a blanked export |
| TRI-017 | A dormakaba expected-access list, compared by hand (Mobile Access) | Whether Mobile Access has an admin API or export; the admin setup (no access changes) |
| TRI-018 | WhatsApp/SMS for residents and staff through the communications agent | The live-channel gate; WhatsApp Business provider; privacy; coordination with Liam |
| TRI-019 | Approve from the phone (reply to approve a drafted message or action) | TRI-018; design of a safe confirmation (the approval stays bound to the exact content) |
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
