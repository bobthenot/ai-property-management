# SMS test line (milestone 1)

A Telnyx number that Liam texts from his own phone, and the agent replies. No real tenants. It proves the SMS adapter end to end: signed webhooks, consent and keywords, formatting, and sending through Telnyx.

## What it does

- Texts to the number arrive at `POST /webhooks/telnyx/sms`. Unsigned or stale webhooks are rejected.
- STOP, START and HELP are handled by the adapter. HELP says an AI assistant answers the number.
- Anything else goes through three steps ([test-line-responder.ts](../../src/intelligence/test-line-responder.ts)). The prompts read as they would in production, with no test-line wording, so the test shows real behaviour.
  1. **Hazard screen** (code, [safety-screen.ts](../../src/intelligence/safety-screen.ts)): gas, fire, flooding and similar go straight to the safety agent and never reach a model. The emergency number comes from the property's jurisdiction (112 for the Madrid fixture); an unknown jurisdiction refuses to start.
  2. **Director** ([director.ts](../../src/intelligence/director.ts)) on a small model (`DIRECTOR_MODEL`): picks exactly one sub-agent, checking safety, then legal, then maintenance, lease, general. It never writes a reply. Code overrides it: any hazard goes to safety, and legal words matched in code go to legal.
  3. **Sub-agents** ([agents.ts](../../src/intelligence/agents.ts)):
     - **safety**: a fixed script with the emergency number (code, no model);
     - **legal**: legal and accommodation topics get a fixed acknowledgement and a person follows up (code, no model);
     - **maintenance** (`CLAUDE_MODEL`): collects the details, matches the problem to the property's rooms and assets from Property context v1 (M1), and produces a `maintenanceProposalV1` once it knows enough;
     - **lease** (`CLAUDE_MODEL`): lease and account questions ("are we allowed to...?", rent, deposits, payments), answered only from the lease (`LEASE_FILE`, a PDF or text file kept in `local-data/` until M2 lease versions exist). Every answer must cite a passage of the lease (shown as evidence, with page numbers for PDFs); with no lease or no citation it says it will check with the landlord. Balances and payment history need the ledger, which doesn't exist yet, so for now those also go to the landlord;
     - **general** (`CLAUDE_MODEL`): greetings, thanks and everything else. It never makes up lease, rent or account facts.
- The property comes from a Property context v1 file (`PROPERTY_CONTEXT_FILE`, default: the co-living fixture modelled on T35). When the adapter identity and resolver exist, it will come from `GET /api/v1/workspaces/:wid/properties/:pid/context` instead.
- `SHOW_ROUTE=true` adds the agent that answered, such as `[maintenance]`, to each reply, for testing from a phone.
- **It only ever texts numbers on `SMS_ALLOWED_NUMBERS`.** Live sends are off unless `SMS_LIVE_SENDS=true`.
- Everything is kept in memory and lost on restart.

## Setup

1. In Telnyx: buy a local number, create a messaging profile, attach the number to it. Copy the API key and the webhook public key (Portal, Keys & Credentials, Public Key).
2. **US carriers block texts from unregistered local numbers.** The number needs 10DLC registration (a brand and a campaign) before replies reach a US phone. For a one-person test, a sole proprietor brand is the quickest route. Approval can take days, so start it first.
3. Create a `.env.sms` file with the SMS settings listed at the bottom of `.env.example`. Keep them out of `.env` and `.env.local`, which the web app loads. Put your own phone in `SMS_ALLOWED_NUMBERS` in `+1...` form and set `SMS_LIVE_SENDS=true`.
4. `npm install`, then `npm run sms:test-line`.
5. Expose the port, for example `cloudflared tunnel --url http://localhost:8787`, and set the messaging profile's inbound webhook URL to `<tunnel url>/webhooks/telnyx/sms`.
6. Text the number. `GET /health` shows whether the provider is live.

## Try the agents without sending texts

`npm run agents:try` opens a terminal chat with the agents. Nothing goes to Telnyx. For each message it prints the hazard screen result, the director's decision, which agent answered, the reply, and any maintenance proposal. `npm run agents:try -- "the fridge is broken"` runs a single message. It reads `.env.sms` if present and needs only Claude credentials. Run it from the repo folder, not your home folder.

To test lease questions against a real lease (for now, the 2434 Fulton lease), copy the file into `local-data/` (git ignores it), then set `LEASE_FILE=local-data/<file>.pdf` and optionally `LEASE_TITLE=2434 Fulton lease` in `.env.sms`. The lease is sent to the Claude API only from your machine and is never committed. Lease replies print the cited passages under "evidence".

## Checks

- `npm run typecheck` and `npm test` (no network, no keys needed; Telnyx and Claude are faked).
- Before relying on it, confirm the Telnyx webhook signature format and the `/v2/messages` request shape against the current Telnyx docs; both are written from memory of the v2 API and covered only by local tests.
