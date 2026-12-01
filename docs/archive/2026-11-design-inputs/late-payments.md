# Late Payments Agent — Architecture

Nov 30, 2026 · @Liam

The Collections Agent turns a missed rent payment into a paid balance or a payment plan, using only lawful, counsel-approved steps. Its decisions (due dates, fees, thresholds) come from rules code and the jurisdiction rules table; the language model only writes messages and reads replies. Anything that points toward eviction becomes a notice packet for the Compliance Agent and a person. This doc expands section 5 of [AI Property Management Agents: Design](https://claude.ai/artifact/QGfQ8ctVuLbetFkJnRTK2H) and keeps its handoffs and approval matrix.

## Scope and assumptions

**In scope:** spotting late, partial and returned (NSF) payments from the ledger; reminders on the legal schedule; late fees within the lease and state caps; payment plans from an approved menu; rental assistance referrals; dispute and hardship handling; preparing the notice packet when the legal threshold is reached; move-out balance handoff to a person.

**Out of scope:** collecting rent (the processor and PMS do that); serving, filing or threatening any notice or eviction; contacting anyone other than the leaseholders; deposit deductions (Compliance); referral to an outside collector (a person decides).

**Assumptions, all pluggable:**

- **Customer:** individual landlords with 1 to 10 properties who either self-manage or use a property management (PM) company. The **approver** is the owner, or their PM company if the owner delegates to one. There is no staff queue and no on-call rota: approvals reach the approver as a text or email with one-tap actions.
- **PM company mode:** if the owner's PM company already chases rent, the owner picks one of two settings: the agent runs collections with the PM company as approver, or it stays off and only reports the delinquency status to the owner.
- **General purpose, no pilot:** every legal number (grace period, fee cap, notice period, quiet hours, partial-payment rules) comes from the jurisdiction rules table, keyed by property address. A property in a jurisdiction the table does not cover yet gets plain reminders only: no fees and no notice path until its rules are added.
- **With or without PMS software:** with a PMS, one adapter per product; without one, the platform's built-in rent ledger (see No-PMS mode under Integrations). The ledger, wherever it lives, is the source of truth.
- **Rent processor separate:** the agent sees payments through ledger events, a processor webhook or a bank feed, and only ever sends a pay link.
- **Lean build:** the eleven components below are logical parts of one service, not separate deployments. The orchestration layer, approval inbox, audit log, messaging gateway and rules table are shared platform pieces.

## Components

The agent is eleven components: seven deterministic services that decide, and three model-backed ones that write and read words, all behind one guardrail that every outbound message must pass. Money, dates and legal thresholds never depend on the model.

> *Diagram: Collections Agent components · inputs left, outputs right. See the [original doc](https://claude.ai/artifact/8zJWgNJz8DPdDorSXY8bhf).*

Events and replies flow down into the Case Manager; every message to a tenant leaves only through the Outbound Guardrail.

| # | Component | Kind | What it does |
| --- | --- | --- | --- |
| 1 | Ledger Watcher | Rules code | Subscribes to PMS and processor events (charge posted, payment posted, NSF, reversal) and runs a nightly full reconciliation to catch missed events. Emits `balance_changed`. |
| 2 | Case Manager | Rules code | Owns the delinquency case and its state machine (see States). The only component that changes case state. |
| 3 | Policy Engine | Rules code | Answers "may we do X now?" from lease terms plus the jurisdiction rules table: grace period, fee cap and timing, notice threshold, quiet hours, contact frequency cap, partial-payment rules, active moratoria. Returns the answer with the rule version it used. |
| 4 | Cadence Scheduler | Rules code | Puts the next touch (reminder, plan installment nudge, follow-up) on a timer and submits it to the platform's shared outbound scheduler, which applies one quiet-hours window and one frequency cap per tenant across all agents. Reminders are tier 3 (capped); receipts and replies to a tenant's own message are tier 1 (never dropped). |
| 5 | Fee Engine | Rules code | Computes the late fee the lease and law allow, once per period, and posts it to the PMS through the adapter. Never compounds fees and never charges a fee on a fee. |
| 6 | Plan Engine | Rules code | Builds payment plan options from the owner's approved menu (for example 2, 3 or 4 installments), checks a tenant's counter-proposal against the menu, and tracks installments. |
| 7 | Message Composer | Model | Fills counsel-approved templates with case facts in the tenant's language and channel. May adjust tone and answer the tenant's question; may not change amounts, dates or legal wording. |
| 8 | Reply Interpreter | Model | Reads every tenant reply on a collections thread and returns a structured signal: promise to pay, plan request, hardship, dispute, already paid, accommodation request, legal or discrimination issue, cease contact, other. |
| 9 | Plan Explainer | Model | Explains plan options in plain words and answers follow-up questions, using only the numbers the Plan Engine produced. |
| 10 | Outbound Guardrail | Rules + model check | Every message passes it before sending: consent and opt-out, quiet hours, frequency cap, recipient is a leaseholder, amounts match the ledger, required disclosures present, blocked phrases (threats, false urgency, eviction language, mentions of third parties). A fail blocks the send. |
| 11 | Notice Packet Builder | Rules code | When the Policy Engine says the legal threshold is reached, assembles lease, ledger, touch log, plan history and the counsel-approved notice draft, and hands the packet to Compliance. |

**Shared platform pieces it uses:** the orchestration layer (event bus, enforces the approval matrix), the approval queue, the append-only audit log, the messaging gateway (SMS, email, mail, portal, under the same assistant identity as the Tenant Concierge), the jurisdiction rules table, and the rental assistance directory.

## Data model

The agent owns one record, the **delinquency case**, plus the records hanging off it; everything financial is read from the PMS ledger and never copied as truth. One case covers one lease for one rent period chain: it opens when a balance passes the grace period and closes when the balance is zero or a person closes it.

| Entity | Owner | Key fields |
| --- | --- | --- |
| DelinquencyCase | Collections | case\_id, lease\_id, unit\_id, property\_id, jurisdiction\_id, state, opened\_at, balance\_snapshot, oldest\_unpaid\_due\_date, days\_late, hold\_reasons\[\], next\_action\_at, approver\_id, rule\_version |
| LedgerSnapshot | PMS (read only) | lease\_id, as\_of, open\_charges\[\] (charge\_id, type, amount, due\_date), payments\[\] (amount, posted\_at, status, source), balance |
| Touch | Collections | touch\_id, case\_id, kind (reminder, plan offer, plan nudge, receipt, hold acknowledgement), channel, template\_id + version, language, rendered\_text, guardrail\_result, status (queued, sent, delivered, failed, blocked), sent\_at |
| TenantSignal | Collections | signal\_id, case\_id, source\_message\_id, type (promise, plan request, hardship, dispute, already paid, accommodation, legal, cease contact, other), confidence, extracted facts (promised date and amount, claimed payment reference), handled\_by |
| PaymentPlan | Collections | plan\_id, case\_id, menu\_option\_id or "custom", installments\[\] (due\_date, amount, status), fee\_treatment, approved\_by, signed\_at, status (offered, active, completed, broken, cancelled) |
| FeeAssessment | Collections, posted to PMS | fee\_id, case\_id, period, basis (flat or percent), amount, cap\_applied, rule\_version, pms\_charge\_id, status (computed, posted, waived, reversed), waived\_by |
| Hold | Collections | hold\_id, case\_id, reason (dispute, assistance pending, accommodation, legal issue, bankruptcy, military service, deceased, cease contact, retaliation flag, moratorium), opened\_by, review\_due\_at, released\_by |
| AssistanceReferral | Collections | referral\_id, case\_id, program\_id, sent\_at, tenant\_reported\_status, expected\_funds\_date |
| NoticePacket | Collections → Compliance | packet\_id, case\_id, threshold\_rule, amount\_demandable (rent only where law requires), lease, ledger extract, touch log, plan history, holds history, draft notice (template + version), status (drafted, with Compliance, approved, rejected, served by person) |
| ApprovalRequest | Shared | request\_id, kind, payload, reason, requested\_by, decided\_by, decision, decided\_at |
| AuditEvent | Shared, append only | event\_id, actor (agent component or person), action, inputs hash, rule\_version, model output, approval\_id |

**Shared records it reads:** tenant contact preferences and consents (TCPA, opt-outs, language, quiet-hours time zone), lease terms (due day, grace days, fee clause), the property's owner settings (plan menu, fee waiver policy, notice readiness day), and the retaliation flags Compliance keeps.

**Data rules:** amounts in integer cents; every rendered amount is re-read from the ledger right before send; no protected-class data is stored on the case; tenant financial hardship details are kept only as long as needed and are visible to the case's approver only.

## Workflows

Ten workflows cover the agent's job; the first three run on a timer every day, the rest start from a ledger event or a tenant reply. Each step names the component that does it. "Day N" means N days after the grace period ends, and every day count comes from the rules table and lease.

> *Diagram: W2 reminder cadence · 3 checks before every send. See the [original doc](https://claude.ai/artifact/8zJWgNJz8DPdDorSXY8bhf).*

The reminder loop (W2) is where most volume runs: a reminder only goes out if the balance is still owed, the rules allow contact now, and the guardrail passes.

### W1. Detect and open a case (daily, plus on every ledger event)

1. Ledger Watcher receives `balance_changed`, or the nightly reconciliation finds a lease with an unpaid rent charge.
2. Policy Engine checks: is the grace period over? Is any moratorium active for this property? Is the balance above the owner's minimum (for example, ignore under $5)?
3. If yes and no open case exists, Case Manager opens a DelinquencyCase in **Late** and writes an AuditEvent.
4. Case Manager checks existing holds: a bankruptcy, military-service or deceased flag on the tenant record puts the case straight into **On hold**.
5. Cadence Scheduler books the Day 1 reminder.

### W2. Reminder cadence

1. Timer fires for the next touch (default Day 1, Day 3, Day 5, per the overall design; configurable per owner within the rules table's frequency cap).
2. **Pre-send check:** Ledger Watcher re-reads the live balance. If paid, cancel and close the case. If a hold opened, cancel.
3. Policy Engine confirms the channel is allowed (consent, opt-out, quiet hours in the tenant's time zone, frequency cap).
4. Message Composer fills the approved reminder template: balance broken down by charge, pay link, how to ask for a plan or help, and how to reach a person.
5. Outbound Guardrail checks the draft. Pass: send through the messaging gateway. Fail: fall back to the plain template with no model text; if that also fails, block and alert the approver.
6. Touch record updated with delivery status. A failed delivery tries the next channel in the tenant's preference order.
7. After the last scheduled reminder with no response, the case moves to **Unresponsive** and the approver gets a nudge (they may want to call).

### W3. Late fee assessment

1. On the fee date in the lease (never earlier than the rules table allows), Fee Engine computes the fee: lease clause, capped by the state limit, one fee per period.
2. If the owner has "waive first late fee" or the case is on hold, skip and log why.
3. Within the auto-post limit set at launch (proposed: lease-standard fees only), post the charge to the PMS through the adapter. Anything else goes to the approval queue.
4. The next reminder shows the fee as its own line with the lease clause it comes from.

### W4. Tenant reply handling

1. Every inbound message passes the Tenant Concierge first (safety, legal and accommodation screens); a payment-related reply to a message tagged with this case's id then comes straight to the case, and the Concierge does not answer it (payment topics on other threads arrive as a "balance inquiry or dispute flag" record with ledger item, tenant statement, dispute yes/no and hardship yes/no; dispute = yes opens a W6 hold at once, hardship = yes starts W7).
2. Reply Interpreter returns a TenantSignal with type, confidence and extracted facts.
3. Case Manager routes by type:
   - **Promise to pay** with a date within the owner's limit (proposed 7 days): move to **Promised**, pause reminders, schedule a check the day after.
   - **Plan request:** run W5.
   - **Already paid or dispute:** run W6.
   - **Hardship:** run W7.
   - **Accommodation request, legal threat, discrimination or harassment complaint:** hold, send the acknowledgement-only template, escalate to Compliance and the approver.
   - **Cease contact or opt-out:** stop that channel at once; if the tenant asks for no contact at all, hold and give the case to the approver.
   - **Low confidence (proposed under 0.8) or other:** send a neutral holding reply and queue for a person.
4. Every routing decision writes an AuditEvent with the signal and the rule that applied.

### W5. Payment plan

1. Plan Engine builds the options the owner's menu allows for this balance (for example, 2 to 4 installments, first one within 7 days, fees frozen while on plan).
2. Plan Explainer presents them in plain words. The tenant picks one or counter-proposes.
3. A menu option goes out for e-signature at once. A counter-proposal outside the menu goes to the approval queue with the Plan Engine's comparison.
4. Signed plan moves the case to **On plan**. Reminders stop; Cadence Scheduler sends an installment nudge 2 days before each due date.
5. Each installment is checked on its date plus the grace the plan allows. Paid: continue. Missed: one recovery message; still missed after the plan's cure window: **Plan broken**, approver notified, normal cadence resumes.
6. Last installment paid and balance zero: **Resolved**.

### W6. Dispute or "I already paid"

1. Open a Hold (reason: dispute). Reminders and fees stop for this case at once.
2. If the tenant gave a payment reference, Ledger Watcher searches the processor and PMS for it, including pending and unapplied payments.
3. Found: ask the approver to confirm it (one tap), apply it, then send the tenant a confirmation. Not found or a charge dispute: create a review task with the ledger extract and the tenant's words.
4. The tenant gets an acknowledgement with a review date (proposed 3 business days).
5. Only a person releases the hold, with an outcome: charge corrected, charge upheld (with explanation sent), or payment applied.

### W7. Hardship and rental assistance

1. Send the hardship template: plan options plus local rental assistance programs from the assistance directory, matched by property location.
2. If the tenant says they applied for assistance, record an AssistanceReferral and open a Hold (reason: assistance pending) until the expected funds date or the rules table's required pause, whichever is longer.
3. The approver is told; many programs need the landlord to fill in a form, and the agent pre-fills it for them.
4. Funds posted: re-check balance and resume or resolve. Application denied: offer a plan before any threshold step.

### W8. Partial payment and NSF

1. **Partial payment:** Policy Engine checks the rules table's partial-payment flag. In jurisdictions where accepting a partial payment after a notice affects that notice, the case is flagged and a person decides whether to accept; the agent never sends wording about refusing payment.
2. Reminders continue for the remaining balance, with the payment acknowledged.
3. **Returned payment (NSF):** the case reopens or the balance updates; the NSF fee follows the lease and state cap through the Fee Engine; the tenant gets the NSF template with a pay link. A second NSF within the owner's window raises an approver task about certified funds; the agent never changes payment methods itself.

### W9. Legal threshold reached

1. Each day Policy Engine checks the case against the jurisdiction's notice threshold and the owner's notice readiness day (never earlier than the law allows).
2. Pre-conditions, all required: no open hold; at least one plan was offered; an assistance referral was sent; the retaliation check from Compliance is clear; the balance is re-read and still owed.
3. Notice Packet Builder assembles the packet: lease, ledger extract, touch log, plan history, holds history, amount demandable under local rules (some places allow rent only, not fees), and the counsel-approved notice draft.
4. Handoff record created for the Compliance Agent; case moves to **Notice review**. The agent stops all collection messages that mention the notice; regular payment reminders continue only if the approver allows.
5. Compliance and a person decide; Compliance re-runs the pre-conditions itself before its own gates. Served: case moves to **Notice served** and the agent only answers payment questions and confirms payments. During the notice waiting period, any payment or new dispute is sent to Compliance at once, never batched, because it pauses the Compliance case for a person. Rejected: back to **Late** with the person's note.

### W10. Move-out with a balance

1. When a lease ends with an unpaid balance, Case Manager moves the case to **Closed, balance owed** after the deposit statement from Compliance is final.
2. The agent sends one final statement with the balance after the deposit is applied.
3. A person decides between a final plan, write-off, or an outside collector. The agent never contacts a former tenant after that decision unless the person asks.

## States and escalation

A case lives in one of eleven states, and only the Case Manager moves it, on a rule or a person's decision. **On hold** can be entered from any open state and always freezes reminders and fees; only a person leaves it.

> *Diagram: Delinquency case states · main transitions. See the [original doc](https://claude.ai/artifact/8zJWgNJz8DPdDorSXY8bhf).*

Most cases should leave by the top row (paid, promise kept, plan completed); the amber path is the only route toward a notice, and a person gates it.

| State | Meaning | Agent does | Leaves when |
| --- | --- | --- | --- |
| Late | Grace period over, balance owed | Reminders on cadence, fee on the fee date | Paid, promise, plan, hold, unresponsive, threshold |
| Promised | Tenant named a pay date within the limit | Waits; checks the day after | Paid (Resolved) or missed (back to Late) |
| Plan offered | Options sent, not signed | One follow-up after 2 days | Signed (On plan), declined or 5 days pass (Late) |
| On plan | Signed plan running | Installment nudges, checks each date | Completed (Resolved) or missed past cure window (Plan broken) |
| Plan broken | Installment missed and not cured | Tells approver, resumes cadence | Approver re-plans, or threshold path |
| Unresponsive | All reminders sent, no reply | Approver nudged; no automatic messages beyond a weekly balance statement | Reply, payment, or threshold path |
| On hold | Dispute, assistance pending, accommodation, legal issue, bankruptcy, military service, deceased, cease contact, retaliation flag, moratorium | Acknowledgement only; no reminders or fees | A person releases it with an outcome |
| Notice review | Packet with Compliance and a person | Nothing about the notice; payment questions answered | Approved and served (Notice served) or rejected (Late) |
| Notice served | A person served the notice | Confirms payments, answers balance questions | Paid in full, or the case moves to the attorney (agent stops) |
| Resolved | Balance zero | Sends a receipt and thank-you | Final |
| Closed, balance owed | Moved out owing money | One final statement | Final; person decides next step |

### Escalation levels

| Level | Who | Triggered by | How it reaches them |
| --- | --- | --- | --- |
| L0 Automatic | Agent | Normal cadence, menu plans, standard fees, promises | n/a |
| L1 Approver | The owner, or their PM company | Low-confidence reply, custom plan, fee waiver request, unresponsive case, plan broken, payment reference not found, second NSF | Text or email with one-tap actions; re-nudged daily |
| L2 Compliance review, then approver | Compliance Agent checks first, then the approver decides | Notice packet, accommodation request, legal threat, discrimination or harassment complaint, retaliation flag, partial payment after notice, bankruptcy or military-service flag | Tenant gets an automatic acknowledgement within 1 hour; approver nudged daily |
| L3 Attorney | The owner's own attorney, engaged by the owner | Notice served and unpaid, tenant represented by counsel, any agency contact | The agent stops; the case packet is exported for the attorney |

A one-person landlord has no backup, so an unanswered item is re-nudged daily and the case stays frozen; delay never turns into an automatic action. Owners can add a second approver (a partner, family member or their PM company) if they want cover.

## Integrations and handoffs

Every outside system sits behind an adapter interface, so choosing a PMS, processor or pilot city means writing or configuring one adapter, not changing the agent.

### External systems

| System | Adapter interface | Options | Access |
| --- | --- | --- | --- |
| PMS ledger and leases | `getLedger(lease)`, `listOpenBalances(property)`, `getLease(lease)`, `postCharge(lease, fee)`, `reverseCharge(charge)`, events: charge, payment, NSF, lease end | Small-landlord tools (for example TurboTenant, Avail, RentRedi, Baselane) or Buildium and AppFolio for PM companies, through an API where offered or CSV import; or none (built-in ledger) | Read; write limited to fee charges and reversals |
| Rent processor | `findPayment(reference)`, `payLink(lease, amount)`, events: payment posted, returned | The PMS's built-in payments, or Stripe, Zego, Rentec and similar | Read only, plus pay link |
| Messaging gateway | `send(channel, recipient, body, template_ref)`, delivery receipts, inbound replies | Twilio (SMS, voice), SendGrid or Postmark (email), Lob (mail), tenant portal | Through the shared gateway only |
| E-signature | `sendForSignature(plan)`, signed event | The PMS's e-sign, DocuSign, Dropbox Sign | Plan agreements only |
| Jurisdiction rules table | `get_rules(property_id, as_of) from Compliance, keys latefee.grace_days, latefee.max, notice.pay_or_quit.days, notice.demandable_charges, payment.partial_accept_effect, messaging.quiet_hours, messaging.frequency_cap, eviction.moratoria; get_retaliation_status(tenant_id) returns clear or flagged with a reason` | Team-kept table reviewed by counsel; legal data services can help seed it | Read only; changes need Compliance and a person |
| Rental assistance directory | `programs(location)` | 211 data, local and state programs, kept by staff | Read only |

### No-PMS mode

Self-managing owners often have no software, so the platform keeps a minimal rent ledger itself and the agent works the same way on top of it.

1. **Setup:** per lease, the owner enters tenants, contact details and texting consent, rent, due day, grace days, late fee clause and deposit. An uploaded lease can pre-fill this; the owner confirms every field.
2. **Charges:** the platform posts rent on the due day; the Fee Engine posts fees to the same ledger.
3. **Payments arrive three ways:** a processor webhook when the tenant uses the platform's pay link; a bank-feed match (for example through Plaid) on amount and payer; or the owner marks a payment received (cash, check, Zelle) by replying to a text. Each entry records its source and who made it.
4. **Manual ledgers get one extra check:** when payments can only be marked by hand, the Day 1 reminder waits for the owner to confirm "not received" with one tap the evening before. No reminder goes out from an unconfirmed manual ledger.
5. **Export:** the ledger and case history export as CSV and PDF, for a PM company the owner hires later or for their attorney.

### Handoffs with other agents

Handoffs are records with an owner and a status, as the overall design requires. The first two rows are from the overall design; the rest are proposed additions that keep the siblings consistent.

| From | To | Handoff record | When |
| --- | --- | --- | --- |
| Tenant Concierge | Collections | Balance inquiry or dispute flag | Tenant asks about a charge or payment anywhere |
| Collections | Compliance | Notice packet | Legal threshold reached (W9) |
| Collections | Compliance | Escalation case (proposed) | Accommodation request, legal threat, complaint on a collections thread |
| Compliance | Collections | Retaliation flag and rules-table version (proposed) | Tenant recently complained or contacted an agency; rules change |
| Compliance | Collections | Final deposit statement (agreed; also goes to Accounting) | Move-out, after a person approves deductions |
| Collections | Accounting | Delinquency summary per property (proposed) | Month-end, for owner reports |
| Collections | Tenant Concierge | Case status (proposed) | Every state change, so the Concierge can answer "where do I stand?" |
| Applicant Screener | Collections (read) | New tenant record and lease | Lease signed (already shared with Concierge and Accounting) |

## Prompts and tools

The model gets three narrow jobs and a short tool list; it has no tool that waives, serves, threatens or contacts a third party, so a bad prompt cannot do those things. All numbers it shows come from tool results, and the Outbound Guardrail re-checks them against the ledger.

### Model roles

| Role | Input | Output | Notes |
| --- | --- | --- | --- |
| Message Composer | Template (counsel-approved, versioned), case facts, tenant language, channel, last 5 messages | Final message text plus the list of facts it used | Template legal wording is locked; the model fills slots and may add a short, factual answer to the tenant's question |
| Reply Interpreter | Tenant message, case state, last 5 messages | JSON: `type`, `confidence`, `promised_date`, `promised_amount`, `payment_reference`, `mentions_accommodation`, `mentions_legal`, `quote` | Over-flags on purpose: any hint of accommodation, legal action or discrimination sets the flag |
| Plan Explainer | Plan Engine options, tenant question | Plain-words explanation | Can't propose an option the Plan Engine did not produce |

### Message Composer system prompt (outline)

```
You write payment reminders for {landlord_or_pm_name}. You are an AI assistant and say so if asked.
Facts: use only the values in CASE_FACTS. Never compute, round or estimate an amount or date.
Template: keep every LOCKED block word for word. Fill SLOT blocks only.
Tone: factual, polite, brief. Assume the tenant may simply have forgotten or may be struggling.
Always include: the balance by charge, the pay link, how to set up a payment plan, how to reach a person,
  and the assistance line if HARDSHIP_KNOWN.
Never: threaten, imply legal action, mention eviction, court, credit reporting or collectors; create urgency
  beyond the stated due date; mention or contact anyone but the leaseholders; comment on the tenant's
  character, circumstances or any personal trait; promise a waiver or plan not in CASE_FACTS.
If the tenant raised a dispute, accommodation, legal question, or complaint: do not answer it.
  Return NEEDS_HUMAN.
Write in {language}. Return JSON: {"text": ..., "facts_used": [...], "needs_human": bool}.
```

### Tools available to the model

| Tool | What it does | Gate |
| --- | --- | --- |
| `get_case(case_id)` | Case state, holds, plan, touches | None |
| `get_balance(lease_id)` | Live balance by charge from the PMS | None |
| `get_policy(case_id, action)` | Whether an action is allowed now, and why | None |
| `list_plan_options(case_id)` | Menu options from the Plan Engine | None |
| `list_assistance_programs(case_id)` | Programs for the property's location | None |
| `draft_message(case_id, template_id, slots)` | Creates a draft Touch | Must pass the Outbound Guardrail before it can be sent |
| `offer_plan(case_id, option_id)` | Sends a menu plan for e-signature | Menu options only |
| `request_custom_plan(case_id, proposal)` | Queues a non-menu plan | Approval queue |
| `request_fee_waiver(case_id, fee_id, reason)` | Queues a waiver | Approval queue |
| `open_hold(case_id, reason, note)` | Freezes the case | None; only a person releases |
| `escalate(case_id, level, reason)` | Creates an L1 or L2 task | None |
| `record_signal(case_id, signal)` | Saves a TenantSignal | None |

**Rules-code only (never exposed to the model):** posting or reversing fees, changing case state, building the notice packet, handing off to Compliance, sending any message, and reading the rules table directly.

## Human approval points

A person approves anything that forgives money, departs from the approved menu, or moves toward a notice; the orchestration layer enforces this, so the agent cannot skip a gate. Rows marked "Never" match the overall approval matrix and stay with a person permanently.

| Decision | Approver | At launch | Can it become automatic later? |
| --- | --- | --- | --- |
| Reminders on the set schedule | None | Automatic | Already is |
| Lease-standard late fee within the state cap | None | Automatic, logged | Already is |
| Any non-standard fee, or a fee where the rules table is ambiguous | Approver | Person approves | No |
| Menu payment plan | None | Automatic | Already is |
| Payment plan outside the menu | Approver | Person approves | Possibly, within a narrow band, after clean audit months |
| Fee waiver or balance forgiveness | Approver (the owner, if the PM company's waiver limit is exceeded) | Person approves | Never (policy exception) |
| Release of any hold | Approver, after Compliance review for L2 holds | Person approves | Never |
| Accept a partial payment after a notice, where the rules table flags it | Approver, after Compliance review | Person decides | Never |
| Notice packet to a served notice (pay-or-quit, notice to cure) | Compliance Agent review, then a person | Person approves | Never |
| Referral to an outside collector or write-off after move-out | Owner (or PM company, if delegated) | Person decides | Never |
| New or changed message template | Platform's legal review per state; owners can't edit legal wording | Person approves | Never |
| Owner settings (plan menu, waiver policy, cadence) | Owner, or their PM company | Person sets | n/a |

Every approval reaches the approver as a text or email with a one-tap link. The card shows the case facts, the agent's recommendation with its reason, the rule version used, and three buttons: approve, edit, reject. The decision and any edit are written to the audit log, and edits feed the template and prompt review.

## Error handling

The default on any doubt is to stop contacting the tenant and ask a person; a late reminder costs little, a wrong one can cost the tenancy or a lawsuit.

| Failure | How it's detected | Response |
| --- | --- | --- |
| Payment posted but ledger not synced yet | Pre-send balance re-read; processor lookup on "already paid" | Cancel the send; if a mismatch persists past one sync cycle, hold the case and raise L1 |
| PMS or processor unavailable | Adapter health check, timeouts | Pause all sends and fee posts for that PMS; retry with backoff; alert ops after 30 minutes; never send from a stale snapshot older than the last sync |
| Rules table missing or out of date for the property | Policy Engine returns no rule or an expired review date | Block fees, plans and threshold checks for that property; plain reminders without fee language only; alert Compliance |
| Duplicate event or retry | Idempotency key per touch (case, kind, scheduled date) and per fee (lease, period) | Second attempt is dropped and logged |
| Model output fails the guardrail | Outbound Guardrail | Send the plain template with no model text; two fails in a row on one case: block and raise L1 |
| Model returns invalid JSON or times out | Schema validation | Retry once; then plain template (Composer) or human queue (Interpreter) |
| Reply Interpreter unsure | Confidence under threshold, or two types tie | Neutral holding reply, queue for a person |
| Message undelivered, bounced or wrong number | Gateway delivery receipt; tenant says "wrong number" | Next channel in preference order; wrong number removes that contact and raises L1; never message a number not on the lease |
| Fee posted in error | Ledger reconciliation, tenant dispute, approver | Reverse through the adapter, send a correction, log the root cause |
| Tenant out of the agent's language set | Language preference not supported | Send in English with a note offering help, and raise L1 for translation |
| Clock or time-zone error | Quiet-hours check uses the property's time zone and the tenant's if known | Any send outside the window is blocked, not delayed silently, and logged |
| Approval waits too long | Response target passed | Re-nudge the approver daily; case stays frozen |

Every failure writes an AuditEvent, and a daily ops digest lists blocked sends, stuck approvals and adapter errors.

## Metrics

Success means late balances get paid and tenancies are kept, with zero compliance breaches; speed of collection comes second. Targets are left blank until the pilot gives a baseline, except the compliance ones, which are zero from day one.

### Headline target: 95% handled without the landlord

**Handled** means a delinquency case, or a tenant reply on one, closes with no landlord action: no approval, no tap, no call. Notices, disputes, accommodation and legal issues, and every tenancy decision stay human and make up the remaining 5%. **Target:** over 70% at launch, reaching 95% in about 6 months, measured monthly as handled cases / all cases. A purely informational message to the owner ("Plan broken, cadence resumed") does not count as an action.

Gates in this design that make 95% hard, and the change that would lift each:

| Gate | Why it costs automation | Proposed change |
| --- | --- | --- |
| Manual-ledger "not received" tap (No-PMS mode) | Every late case on a hand-marked ledger needs one owner tap | Make the pay link or a bank feed the default at setup; keep the tap only for owners who refuse both |
| Payment reference found, owner confirms | One tap per "I already paid" | Auto-apply on an exact bank-feed or processor match; ask only on a partial or fuzzy match |
| Custom payment plans | Every counter-proposal goes to the owner | Ship a wider default menu (2 to 4 installments) and let the owner set a band the agent may accept on its own |
| Fee waiver requests | Overall design says a person approves every waiver | Let the owner set a standing rule at setup (for example one waiver per 12 months on first request); needs Liam's call, since it loosens the overall approval matrix |
| Unresponsive, plan broken, second NSF | Currently "approver nudged" or a task | Make these informational by default; the agent continues its cadence and escalates only at the legal threshold |
| Low-confidence replies | Every unsure reply goes to a person | Track the rate weekly and retrain on reviewed samples; target under 3% of replies |

| Group | Metric | Definition | Target |
| --- | --- | --- | --- |
| Outcome | Cure rate | Cases resolved without a notice / cases opened, per month | Baseline in pilot |
| Outcome | Days to cure | Median days from case open to zero balance | Baseline in pilot |
| Outcome | Delinquency rate | Balance over 30 days late / monthly rent roll | Baseline in pilot |
| Outcome | Plan completion rate | Plans completed / plans signed | Baseline in pilot |
| Outcome | Notice rate | Notice packets / cases opened | Down over time |
| Outcome | Assistance funds secured | Dollars posted from assistance programs | Tracked |
| Compliance | Guardrail breaches sent | Messages sent that later fail review (quiet hours, wrong amount, third party, blocked phrase) | 0 |
| Compliance | Fees above cap or off-schedule | From monthly fee audit | 0 |
| Compliance | Holds broken | Any message or fee on a case on hold | 0 |
| Compliance | Notice packet rejection rate | Packets Compliance or the person sends back | Tracked, with reasons |
| Quality | Reply classification accuracy | Weekly sample of 50 replies reviewed by a person | Baseline in pilot |
| Quality | Approval edit rate | Approvals where the person edited the agent's draft | Falling over time |
| Quality | Tenant sentiment | Share of replies flagged as upset or complaint | Tracked |
| Efficiency | Owner touches per case | Approval and review tasks per case | Falling over time |
| Efficiency | Approval wait time | Median time from request to decision | Under the L1/L2 targets |
| Reliability | Blocked sends and adapter errors | Count per day, from the ops digest | Tracked |

The monthly review with Compliance also breaks cure rate, notice rate and plan approvals down by property and by language, to catch uneven treatment early. That cut is an audit check, not an input to any decision.

## Open questions

- [ ] Which states to seed in the rules table first? The design is general; the seeding order can follow where early users are.
- [ ] Out-of-the-box owner defaults: plan menu (proposed 2 or 3 installments, first within 7 days), waive the first late fee or not, promise-to-pay limit (proposed 7 days). Owners can change them within the legal caps.
- [ ] Who does the per-state legal review of reminder, hardship and notice templates? Small landlords won't have counsel, so the platform needs a legal partner.
- [ ] In no-PMS mode, does the platform offer its own pay link through a processor, or only bank-feed matching and manual marking?
- [ ] Which small-landlord PMS tools to support first, and which have usable APIs versus CSV export only?
- [ ] Should reminders keep going while a notice is in review, or stop entirely? This design stops them unless the approver allows.
- [ ] Pre-due courtesy reminders (for example 3 days before rent is due)? Left off by default; it may belong to the Tenant Concierge.
- [ ] Report on-time payments to credit bureaus (positive rent reporting) later? Out of scope here, but it changes the integrations.
