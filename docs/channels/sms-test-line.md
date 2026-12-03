# SMS test line (milestone 1)

A Telnyx number that Liam texts from his own phone, and the agent replies. No real tenants. It proves the SMS adapter end to end: signed webhooks, consent and keywords, formatting, and sending through Telnyx.

## What it does

- Texts to the number arrive at `POST /webhooks/telnyx/sms`. Unsigned or stale webhooks are rejected.
- STOP, START and HELP are handled by the adapter. HELP says an AI assistant answers the number.
- Anything else goes through three steps ([test-line-responder.ts](../../src/intelligence/test-line-responder.ts)):
  1. **Hazard check** (code): gas, fire, flooding and similar get a fixed safety script and never reach a model. It stands in for the shared safety screen (workflows.md W6) and is not that screen.
  2. **Router** ([router.ts](../../src/intelligence/router.ts)) on a small model (`ROUTER_MODEL`): sorts the text into maintenance, payment, lease question, complaint, legal or accommodation, move-out or renewal, or general. Legal and accommodation keywords are also matched in code, so they never depend on the model.
  3. **Specialist agent** ([agents.ts](../../src/intelligence/agents.ts)) on `CLAUDE_MODEL`: maintenance goes to the maintenance intake agent, which collects the details and returns a draft work order; legal and accommodation get a fixed acknowledgement and go to a person; everything else goes to the general agent for now. An open maintenance request keeps follow-ups like "the kitchen" with the maintenance agent.
- `SHOW_ROUTE=true` adds the agent that answered, such as `[maintenance]`, to each reply, for testing from a phone.
- **It only ever texts numbers on `SMS_ALLOWED_NUMBERS`.** Live sends are off unless `SMS_LIVE_SENDS=true`.
- Everything is kept in memory and lost on restart.

## Setup

1. In Telnyx: buy a local number, create a messaging profile, attach the number to it. Copy the API key and the webhook public key (Portal, Keys & Credentials, Public Key).
2. **US carriers block texts from unregistered local numbers.** The number needs 10DLC registration (a brand and a campaign) before replies reach a US phone. For a one-person test, a sole proprietor brand is the quickest route. Approval can take days, so start it first.
3. `cp .env.example .env` and fill it in. Put your own phone in `SMS_ALLOWED_NUMBERS` in `+1...` form and set `SMS_LIVE_SENDS=true`.
4. `npm install`, then `npm run sms:dev`.
5. Expose the port, for example `cloudflared tunnel --url http://localhost:8787`, and set the messaging profile's inbound webhook URL to `<tunnel url>/webhooks/telnyx/sms`.
6. Text the number. `GET /health` shows whether the provider is live.

## Checks

- `npm run typecheck` and `npm test` (no network, no keys needed; Telnyx and Claude are faked).
- Before relying on it, confirm the Telnyx webhook signature format and the `/v2/messages` request shape against the current Telnyx docs; both are written from memory of the v2 API and covered only by local tests.
