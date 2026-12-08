# Plan 11: The move-out conversation in the SMS agent

**Ask (Liam, 8 December 2026):** "Move-out conversation: not started. Lease agent can answer move-out terms; no move-out workflow. This should also be in the SMS agent." **Risk:** medium to high: notice to end a tenancy and the deposit have legal weight, and dates matter. Live sends stay disabled.

## Built (8 December 2026)

- Code spots "I'm moving out" (not "how much notice do I need?"), asks for the date at most twice, reads it in code (`parseDay`: 30 March, 3/30 for US properties, end of April, in 3 weeks, Spanish dates), and works out the earliest date from the lease's verified notice rule (`moveOutNotice`). An earlier date is flagged as a request to leave early.
- Migration `20261211040000_move_outs.sql`: `move_outs`, `move_out_events`, `agent_open_move_out`, `agent_cancel_move_out`, `cmd_confirm_move_out_notice` (records the tenant's `tenancy_notices` row in the same step), `cmd_close_move_out`.
- The tenant is never told notice is accepted; the owner confirms it on **Tenant requests** once they have it in writing. "Never mind, I'm staying" cancels before confirmation and tells the owner.
- Not built: the 14-day checklist text, the final inspection booking, the forwarding address, the former-tenant role, and the deposit answers.

## Current state on main (`f04db58`)

- The director routes "moving out" questions to `lease`; the lease agent answers notice periods and move-out terms from the lease rules (for the 2434 Fulton lease, pp. 6 and 14).
- Owner side: `tenancy_notices` records a notice (`given_by` tenant or landlord, `given_on`, `ends_on`); `src/modules/records/tenancy/lifecycle.ts` ends a tenancy; bond records exist (`tenancy_bonds`). None of this is linked to the tenant's texts.
- Plan 7 (tenant paperwork, on its branch) lists "Early move-out" as a request type with a signed form.

## Design

### 1. Recognising a move-out

- The director already has the lease topic `move_out_and_notice`. A new code step after the lease answer: when the tenant says they **want** to leave ("I'm moving out", "giving notice", "need to break my lease", "me voy a mudar"), the conversation enters the move-out flow, owned by a small `src/intelligence/move-out/` module. Questions only ("how much notice do I need?") stay with the lease agent.

### 2. Notice from the tenant

1. The agent asks one thing: "Sorry to see you go. What date are you thinking of moving out?"
2. **Code works out the earliest valid date** from the lease's notice rule (days or weeks, from `lease_rules` topic `move_out_and_notice`, parsed like `entryNotice`) and the fixed term end. The model does not do date maths.
3. If the date is on or after the earliest valid date: "OK, the 30th works with your notice period. To make it official the landlord needs it in writing. I'll send you a form to sign." If it is earlier: "Your lease asks for 21 days' notice, so the earliest would be the 30th. Do you want to go with that, or ask the landlord about leaving sooner?" Asking sooner is a break-lease request (section 4).
4. **The text is not the notice.** The agent never says notice is accepted. Written notice is a plan 7 form (`move_out_notice` type: date, forwarding address, signature). If plan 7 is not built, the owner inbox item says "Tenant wants to leave on 30 March; ask them for written notice".
5. A `move_outs` row (status `intent`) and an owner inbox item of kind `move_out_notice` (plan 8) are created. When the tenant signs, the row moves to `notice_signed` and the item updates.
6. **The owner confirms** in the app with one button that records the `tenancy_notices` row (`given_by = 'tenant'`) through the existing command, and the tenant gets a fixed text: "The landlord has your notice. Your last day is 30 March." (Owner approval needs the one-time code from plan 14 (owner agent) for anything ending a tenancy.)

### 3. Notice from the landlord

When the owner records a landlord notice (and plan 9 sends the courtesy copy), a `move_outs` row is opened with `initiated_by = 'landlord'` and the same steps from section 5 run. The agent does not discuss the reasons for a landlord's notice; questions about it go to `legal` if they mention eviction or challenge it, else to the owner as a hand-off.

### 4. Leaving early (break lease)

- The lease agent answers what the lease says about breaking it (fee, rent until re-let) in plain words.
- If the tenant still wants to, the agent opens an owner inbox item (`move_out_notice`, flag `early`) and says only what plan 8 allows. The owner decides; the agent never agrees to waive a fee.

### 5. Before the move (owner-approved, automatic timing)

- **14 days before** the last day: one text with the owner's move-out checklist (template per property: keys, cleaning standard, meter readings, rubbish, forwarding address). The owner approves the checklist template once; each send is then automatic under that template (it carries no new promises). If the owner hasn't approved a template, nothing is sent and the owner is reminded.
- **Final inspection:** the agent asks for two or three times the tenant is free in the last 3 days and the owner picks one in the app. The visit text reuses the maintenance visit text and checks the entry-notice hours.
- **Forwarding address** is stored in a restricted column, readable by the owner only, and deleted with the tenancy's other personal data at retention end.

### 6. Deposit (bond) questions

- The agent explains only the process the lease and the jurisdiction rules table state (for example in NSW the bond is lodged with Fair Trading and claimed back through it; in Spain the *fianza* is returned by the landlord within the legal period). It never promises an amount or a date the owner hasn't set, and never says what will be deducted. Anything else goes to the owner as a hand-off.

### 7. Move-out day and after

- The owner marks keys returned and ends the tenancy with the existing command; `move_outs` moves to `completed`.
- The tenant's number keeps working for 30 days after the end date (deposit questions), then the contact's role changes from `tenant` to `former_tenant` and the director answers only with a fixed text pointing to the landlord.

## Schema and migration changes

Forward migration `20261211040000_move_outs.sql`:

- `move_outs` (tenancy, initiated_by, requested_date, earliest_valid_date, early boolean, status `intent` → `notice_signed` → `notice_confirmed` → `checklist_sent` → `inspection_booked` → `completed`, or `cancelled`; notice_id; inspection_at; forwarding_address restricted) and `move_out_events`.
- `channel_contacts.role`: add `former_tenant`.
- Commands: `agent_open_move_out`, `agent_update_move_out`, `cmd_confirm_move_out_notice` (records the `tenancy_notices` row in the same transaction).
- Plan 7 gets a `move_out_notice` request type (its migration is on its branch; this migration adds the type to its check if plan 7 is merged first).
- Readiness version bump.

## Tests

- Unit: earliest valid date for 21 days' notice, 1 month's notice, notice that must end on a rent day, and a fixed term ending later than the asked date.
- Unit: "how much notice do I need?" stays a lease answer; "I'm moving out on the 30th" opens the flow; "never mind, staying" cancels it and withdraws the inbox item.
- Unit: the agent's text never says "accepted" or "confirmed" before the owner confirms.
- Unit: checklist goes at 14 days only with an approved template; inspection text respects entry notice.
- pgTAP: forwarding address not readable by an agent role or another workspace.
- Eval: five move-out conversations (normal, too soon, break lease, deposit question, landlord notice reply).

## Open questions

1. Can a signed plan 7 form count as written notice in Liam's target markets? Counsel question; the owner decides per property until then.
2. 14 days for the checklist and 30 days of former-tenant access: OK?
