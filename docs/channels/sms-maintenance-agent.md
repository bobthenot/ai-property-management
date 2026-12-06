# SMS maintenance sub-agent

The director hands repair texts to this agent. It collects what the landlord needs, then hands a `maintenanceProposalV1` to the platform. Code lives in `src/intelligence/maintenance/`.

## Who decides what

| Decision | Decided by |
| --- | --- |
| Which question to ask next, wording, language | Model |
| Field values (summary, category, room and asset ids, since, entry, pets, times) | Model suggests, code merges. An "unknown" never erases a known value. Ids must exist at the property. |
| When the request is complete | Code: problem known, a place (recorded id, or the tenant's words if it isn't recorded), and entry permission for private rooms. If entry is refused, visit times are needed too. Shared spaces don't need entry permission, and an emergency is logged as soon as the problem and place are known. |
| Urgency (routine, urgent, emergency) | Code rules table (no water, no power, door won't lock, sewage, ceiling coming down = emergency; no hot water, no heating, leak, toilet, fridge not cooling = urgent). The model can raise it, never lower it. A hazard-screen hit during an open repair makes it emergency. |
| "Logged", "added to your request", status answers | Fixed texts in code (English and Spanish), with a short ref. The model can't claim a request is logged, and never states a visit date. |
| Troubleshooting | The model may suggest one check from the fixed `SAFE_CHECKS` list only. |
| Photos | Code. MMS images are downloaded when the text arrives, shown to the model (JPEG, PNG, GIF, WebP) so it can judge what's wrong and how urgent, and stored privately. They become opaque evidence refs on the proposal; the media URL never goes in it. |

## After the request is logged

The tenant is asked nothing more. Their "logged" text says the visit time will follow, and an offer to a maintenance person is prepared for the owner's approval ([maintenance-dispatch.md](maintenance-dispatch.md)); nothing goes to them until it is approved. Once a time is booked the tenant gets it as notice of entry, and "when are they coming?" gets that time. If the tenant says the time doesn't work, the owner is told to rearrange it.

The request stays with the conversation for 14 days (24 hours while still collecting). "Any update?" gets a fixed status answer. New details revise the same request: same `correlationId`, a new `idempotencyKey` per revision (`sms-maint:<requestId>:v<n>`). A different problem starts a new request.

## Not in Sol's proposal contract

`maintenanceProposalV1` has no fields for entry permission, pets, visit times or urgency, so they stay on the intake record (`MaintenanceIntake`), keyed by `requestId`, which is also the proposal's `correlationId`. Personal-crisis signals (self harm, violence) are never copied onto a repair.

## Testing

- `npm test` runs the unit tests (`tests/unit/sms/maintenance.test.ts`) with a fake model.
- `npm run agents:eval:maintenance` runs 12 conversations against the real model on the Madrid co-living fixture. A second model plays the tenant from a fact sheet, so the agent's questions get realistic answers. Code checks the final request (room and asset ids, category, urgency, entry, photo) and every reply (plain text, length, no promised dates or costs, no test-line wording). Transcripts go to `eval-results/`. Paid: needs `ANTHROPIC_API_KEY`, `APP_ENV=local`, `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in `.env.sms`, and a model budget authorised in the database (`npm run admin -- model-budget … --local`).
- `npm run agents:try` to chat with it yourself; start a line with `/photo ` to attach a photo.
