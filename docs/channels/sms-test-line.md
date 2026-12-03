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
     - **lease** (`CLAUDE_MODEL`): lease and account questions ("are we allowed to...?", rent, deposits, payments). The director also names the topic (pets, guests, rent and payments, and so on), and the agent sees only the lease rules for that topic, never the whole lease. Its reply must name the rule ids it rests on, and code checks them; with no rules for the topic, or no valid rule id, it says it will check with the landlord. Balances and payment history need the ledger, which doesn't exist yet, so for now those also go to the landlord;
     - **general** (`CLAUDE_MODEL`): greetings, thanks and everything else. It never makes up lease, rent or account facts.
- The property comes from Supabase: the test line's number (`SMS_FROM_NUMBER`) is a registered channel endpoint, and the endpoint belongs to one property. Property context v1, the alert contacts and the safety policy are read from there at start-up ([agent-data.md](agent-data.md)).
- `SHOW_ROUTE=true` adds the agent that answered, such as `[maintenance]`, to each reply, for testing from a phone.
- **It only ever texts numbers on `SMS_ALLOWED_NUMBERS`.** Live sends are off unless `SMS_LIVE_SENDS=true`.
- Everything is stored in Supabase and survives restarts: messages and their delivery status, SMS consent, review flags, each conversation's state, safety incidents, legal cases, maintenance requests and proposals, and the lease with its rules. See [agent-data.md](agent-data.md).

## Setup

1. In Telnyx: buy a local number, create a messaging profile, attach the number to it. Copy the API key and the webhook public key (Portal, Keys & Credentials, Public Key).
2. **US carriers block texts from unregistered local numbers.** The number needs 10DLC registration (a brand and a campaign) before replies reach a US phone. For a one-person test, a sole proprietor brand is the quickest route. Approval can take days, so start it first.
3. Create a `.env.sms` file with the SMS settings listed at the bottom of `.env.example`. Keep them out of `.env` and `.env.local`, which the web app loads. Put your own phone in `SMS_ALLOWED_NUMBERS` in `+1...` form and set `SMS_LIVE_SENDS=true`. Add `SUPABASE_URL` and `SUPABASE_SECRET_KEY` for the Supabase project (local: `npm run db:start`, then `npx supabase status`).
4. `npm install`, then `npm run agents:setup` once (registers the number, the property and the alert contacts in Supabase). **Live channels are not released in this build:** the test line refuses to start with Telnyx or Resend keys or live sends (see [../platform/consolidation.md](../platform/consolidation.md) §6).
5. `npm run sms:test-line`.
6. Expose the port, for example `cloudflared tunnel --url http://localhost:8787`, and set the messaging profile's inbound webhook URL to `<tunnel url>/webhooks/telnyx/sms`.
7. Text the number. `GET /health` shows whether the provider is live.

## Try the agents without sending texts

`npm run agents:try` opens a terminal chat with the agents. Nothing goes to Telnyx. For each message it prints the hazard screen result, the director's decision, which agent answered, the reply, and any maintenance proposal. `npm run agents:try -- "the fridge is broken"` runs a single message. It reads the property and lease rules from Supabase (`.env.sms`) and needs Claude credentials; it writes nothing back. Run it from the repo folder, not your home folder.

## Lease rules

The lease is read once, not on every question. `npm run lease:extract` reads the property's lease and saves every rule in it, sorted by topic, in Supabase (`lease_rule_sets`, `lease_rules`). The lease is a synthetic document uploaded in the web app's Documents tab and verified by `npm run lease:worker` (which also extracts the rules); `lease:extract` re-runs the rule passes on that stored document. Each rule has its clause, its effect (allowed, not allowed, needs consent, required, or info), one plain sentence, and the page and verbatim text it came from. The text comes from the API's citations, so a rule the model can't point to in the lease is dropped. Every rule starts as "proposed". The lease is read in seven passes, one per small group of topics (the catch-all "other" pass lists at most 40 rules and skips legal boilerplate), so a long lease doesn't run out of room (it's cached, so the extra passes cost little). When the agent looks up a topic it also gets up to 10 rules filed elsewhere that mention it, such as a repairs rule about pet damage.

The rules follow `leaseRulesV1` ([lease-rules.ts](../../src/integrations/contracts/lease-rules.ts)), stored against the M2 lease version they came from; the lease agent's topic lookup stands in for `get_lease_clause(topic)` from [intelligence.md](../intelligence.md). Rules belong to the property's live lease version in the database, so rules from another property or an outdated lease can't be loaded.

Check the rules before trusting them: `npm run lease:rules` lists them by topic with their page, `npm run lease:rules -- pets` shows one topic, and `npm run lease:rules -- verify R1 R4` or `-- reject R7` records your verdict in Supabase, with who and when (rejected rules are never used). The extraction warns if the model ran out of room before the end of the lease.

The lease and its rules are real personal data: they may be stored in Supabase (Liam, 2026-12-03) but never committed to git. The lease goes to the Claude API from your machine only. Run the extraction again whenever the lease changes.

## Checks

- `npm run typecheck` and `npm test` (no network, no keys needed; Telnyx and Claude are faked).
- Before relying on it, confirm the Telnyx webhook signature format and the `/v2/messages` request shape against the current Telnyx docs; both are written from memory of the v2 API and covered only by local tests.
