# Safety sub-agent (SMS)

Code: `src/intelligence/safety/`. Tests: `tests/unit/safety/safety.test.ts`. No model is used anywhere in this path, so it works when every model provider is down.

## Flow

1. **Code screen** (`screen.ts`) runs on every inbound text before any model. Wide on purpose: a missed emergency is worse than a false alarm. The only thing filtered out is a smoke alarm chirping for its battery with no sign of fire.
2. **Director** is the second net: any hazard it reports goes to the safety desk too.
3. **Safety desk** (`desk.ts`, workflow W6) opens one incident per tenant and:
   - replies with the fixed text for the hazard kind (`replies.ts`), using the property's emergency number and, for self-harm, the country's crisis line (`numbers.ts`; both fail closed);
   - alerts the owner at once; alert failures never stop the tenant's reply;
   - keeps the tenant's follow-up texts for 20 minutes after their last text (fixed follow-up reply, forwarded to the owner); a new hazard gets its own reply; "false alarm" / "all good now" closes it.

## Kinds, most serious first

self_harm, violence, violence_or_self_harm (director only), fire_or_smoke, gas, carbon_monoxide, electrical, flooding, no_heat_in_cold, other_danger.

## Escalation (Liam, 2026-12-03: owner chooses per property)

- **Default, alert-only:** re-alert the owner at 10 minutes, bring in the backup contact at 20, then repeat both every 15 minutes (8 rounds) until someone acknowledges.
- **Opt-in auto-dispatch:** an owner can name hazards (gas, carbon_monoxide, electrical, flooding, no_heat_in_cold only) for which their nominated urgent tradesperson is sent after N minutes unacknowledged. Never for violence, self-harm, fire or unknown danger. Requires a tradesperson contact.

## Privacy

- Self-harm alerts to the owner never quote the tenant.
- Tradesperson messages carry only the hazard and the property.

## Not done yet

- Alerts are recorded, not sent. They go through the shared owner notifier (legal thread) once it lands.
- How an owner acknowledges (reply OK by text) needs the inbound owner path.
- Incidents are stored in Supabase (`safety_incidents`, append-only `safety_incident_events`); they move to the shared case store with the rest of the pipeline.
- Crisis lines and reply wording need review before real tenants (Checkpoint C; counsel question 6 in nsw-rules.md).
