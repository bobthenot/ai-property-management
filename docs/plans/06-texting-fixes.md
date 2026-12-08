# Plan 6: Remaining texting fixes

**Ledger:** groundwork for TRI-018 (WhatsApp/SMS for residents through the communications agent). **Risk:** medium: it changes what tenants are told and when jobs go out, but live sends stay disabled by `LIVE_CHANNELS_RELEASED = false` (`src/integrations/policy.ts`).

Three fixes found in Liam's tests on 7 December:

1. The maintenance agent files **locks and doors** as `safety`; they belong under `structure`.
2. A **water or electrical** danger handled by the safety desk should **also open an emergency repair and dispatch it**.
3. For **emergencies**, after the job is sent, ask the tenant **one access question**.

## Current state on main

- `src/intelligence/maintenance/intake.ts` has `CATEGORIES = appliance, plumbing, electrical, heating_cooling, structure, pest, safety, other`. The model picks the category (`agent.ts` prompt); code can only refine it. The urgency rules table already raises "the front door won't lock" to emergency (`security_lock`).
- `src/intelligence/director.ts` sends danger (gas, fire, CO, flooding, sparking or exposed wires) to the safety sub-agent; the code hazard screen (`safety/screen.ts`) catches `flooding` and `electrical` before any model call.
- The safety desk (`safety/desk.ts`) alerts the owner and backup and escalates. It has its own per-property auto-dispatch to a nominated urgent tradesperson (`DISPATCHABLE` includes `electrical` and `flooding`), separate from the maintenance dispatcher. It does not open a maintenance request or case, so there is no repair to track.
- Dispatch (`maintenance/dispatch.ts`, PR #23): urgent and emergency jobs are approved at once when the owner has a standing mandate (`dispatch_mandates`, migration `20261208010000`), with a copy to the owner; routine jobs wait.
- Emergencies log **without** access details (PR #15), and add the emergency number. After the job is sent, the tenant gets the contractor's arrival window; nobody asks how the contractor gets in.

## Design

### 1. Locks and doors are structure

- Prompt (`agent.ts`): "Locks, keys, doors, windows, gates and walls are `structure`. Use `safety` only when the safety desk has opened an incident."
- Code guard in `intake.ts`: the model may not set `safety`. If it does, map to `structure` when the text matches lock, door, key, window or gate words (English and Spanish: *cerradura*, *puerta*, *llave*, *ventana*), else `other`. Only the safety path (fix 2) sets `safety` on a request.
- Urgency is unchanged: "the home can't be locked" stays an emergency through the `security_lock` rule; only the category changes.

### 2. Water and electrical safety cases also open a repair and dispatch

- When the safety desk opens (or joins) an incident whose kinds include `flooding` or `electrical`, the responder also creates a maintenance intake for the same sender: category `plumbing` or `electrical`, urgency `emergency`, summary from the hazard kind and the tenant's words, linked to the incident id.
- The intake is logged at once (emergencies need no access details), saved through `agent_save_maintenance_request`, and goes to the dispatcher like any emergency. Under an owner mandate it is sent straight away and the owner is copied; with no mandate it waits for approval and the owner's safety alert says a repair is waiting.
- **One dispatch, not two.** The safety desk's separate tradie auto-dispatch is retired for `flooding` and `electrical`; the maintenance dispatcher is the only path that contacts a contractor, so approvals, audit and the job page all apply. (Gas, CO and fire stay with the safety desk and emergency services; no repair is opened automatically, because the first job is the gas company or fire brigade.) The safety policy's `autoDispatch` setting is read as "this owner wants emergency repairs sent", and the migration below folds it into `dispatch_mandates`.
- The tenant's reply stays the safety desk's fixed safety text (turn off the water, keep away), followed by one short human line: "I've also sent a plumber." only once the dispatch is actually sent.
- Idempotent: a second hazard text in the same incident joins the existing request (`correlationId` = incident id) instead of opening another.

### 3. One access question after an emergency is sent

- When an emergency dispatch moves to `sent` (or confirmed), the tenant gets one text, in their language, in the human style: "Someone's on the way. Will anyone be there to let them in, or is there another way in?" (Spanish: "Ya va alguien de camino. ¿Habrá alguien para abrirle, o hay otra forma de entrar?")
- Asked once per job. If the tenant answers, the answer is saved on the intake (`accessDetails`), and the contractor gets it as a job update (`agent_update_dispatch`). No follow-up if there is no answer.
- Not asked when the tenant was told to leave (gas, fire, CO), or when the incident says nobody can stay at the property.
- The question waits until the job is sent, so the tenant is never asked before help is on the way.

## Schema and migration changes

Forward migration `2026120906xxxx_safety_repairs.sql`:

- `maintenance_requests`: add `safety_incident_id uuid` (nullable, FK with `workspace_id`) so a repair links to its incident.
- Fold any `property_agent_settings` safety auto-dispatch opt-in into a `dispatch_mandates` row for emergencies, recording the original owner as the granter; the desk's tradie dispatch is then removed in code.
- New command `agent_record_access_answer(p_request_id, p_text)` (agent runtime) that updates the intake and appends a dispatch event.
- Readiness version bump.

## Tests

- Unit: "my door won't lock" gives category `structure`, urgency `emergency`; "la cerradura está rota" gives `structure`; a model answer of `safety` on a leaking tap becomes `plumbing` or `other`, never `safety`.
- Unit: a flooding text opens one incident and one emergency request; a second flooding text joins both; a gas text opens no request.
- Unit: with a mandate the job is sent and the owner copied; without one it waits and the owner's alert says so; only one contractor contact either way.
- Unit: the access question goes out once, only after `sent`, never for gas or fire; the answer reaches the contractor.
- Eval: add four conversations to `npm run agents:eval:maintenance` (lock, flooding with mandate, electrical without mandate, emergency access answer). Run on Liam's machine (cloud sessions have no model key).
- Existing safety tests (`tests/unit/` safety desk) updated for the retired tradie path.

## Open questions

1. Should a lock that can't close be an emergency at night only, or always? Today it is always.
2. For electrical: does the owner want an electrician sent automatically even when the tenant only says "sparking socket" with no smoke? The plan sends it, under the mandate.
3. Does Sol agree to retiring the desk's separate tradie path in favour of the approval lifecycle?

## Overlap with Sol's PR #21 and Phase 2

- **Dispatch policy conflict.** Sol's Phase 2 rule is that a contractor is contacted only after the owner approves the exact message. Liam's rule (PR #23) lets urgent and emergency jobs go under a standing mandate. This plan uses the mandate path, so the conflict carries over; it does reduce it by removing the desk's second, separate dispatch.
- Sol's gap analysis says residents probably use WhatsApp (TRI-018). These fixes are channel-neutral (they live in the responder and dispatcher), so they carry over to WhatsApp unchanged.
