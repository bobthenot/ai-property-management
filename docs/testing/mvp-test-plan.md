# MVP test plan

Status: Dec 10 2026. Goal: enough tests that the platform can be trusted with a US landlord's first real tenants (the MVP list from the Dec 8 audits). This plan says what to test, why, in which suite, and what it costs. Part of it is built in this change; the rest is designed here so it can be built in order.

## How the tests are organised

| Tier | What | Cost | Runs | Command |
|---|---|---|---|---|
| 1. Unit (free) | Pure code and the texting pipeline with a fake model | $0 | every change, CI | `npm test` (all), `npm run test:mvp` (this plan's tests) |
| 2. Database (free) | pgTAP and the security suite against local Supabase | $0 | every change that touches SQL | `npm run db:test`, `npm run test:security` |
| 3. Browser (free) | Playwright owner journeys | $0 | before a release | `npm run test:e2e`, `npm run test:acceptance` |
| 4. Real model (paid) | Golden set and conversation evals on Haiku 5.5 | about $0.40 a run | before a release, and after a prompt change; ask Liam first | `npm run agents:eval:golden`, `npm run agents:eval:maintenance` |
| 5. Live end to end (paid, real texts) | One real text through to a test contractor phone | a few cents plus Telnyx | once Telnyx and hosting are live | designed below, not built |

## Known gaps are tests too

A test for a bug that is not fixed yet is written with `it.fails`. It passes while the bug is there and turns red once someone fixes it, which is the reminder to delete `.fails`. Every one is named `KNOWN GAP` and listed in the findings below, so the list of open bugs lives in the test suite rather than in a document that goes stale.

## Built in this change (tier 1, free)

All under `tests/unit/mvp/`. 749 new tests: 712 pass and 37 are known gaps. The whole unit suite went from 660 to 1,409 tests.

| Area | File | What it checks |
|---|---|---|
| S1 Hazard screen | `hazard-corpus.test.ts` | About 50 real emergencies in English and Spanish, typed the way tenants text: typos, all caps, emoji, line breaks, buried at the end of a long text. About 25 ordinary texts that share a word with an emergency ("gas bill", "fire pit") must not trip it. Also which hazard wins when there are several, Spanish detection, and speed. |
| S2 Safety honesty | `safety-honesty.test.ts` | Every combination of owner phone on file, alert outcome (sent, live sends off, provider down, recording only) and hazard, in English and Spanish. The tenant is told "I've alerted the landlord" only when the alert really went out. Threats get 911 and never 988. Self-harm gets 988 and 911. The owner alert never quotes a tenant at risk. Follow-up texts stay with the safety desk without calling the model, and one tenant's emergency never affects another tenant. |
| P1 Pipeline under a chaotic model | `pipeline-chaos.test.ts` | A seeded fake model that sometimes throws, refuses, cuts off its JSON, answers in prose, sends 3,000 characters, or leaks the owner's number. Six rules hold for 23 tenant texts, including injection attempts and empty texts: no crash, no raw JSON sent, hazards never reach the model, legal words never reach the repair, lease or general agents, and no promise to the tenant without a matching owner alert or inbox item. |
| D1 Director | `director-failsafe.test.ts` | Seven ways the director can fail, and code still sends legal words to the legal agent. Code overrides a confident model. Tenant text never reaches the system prompt. Only the last four turns are sent. The token limit stays high enough for Spanish. |
| M1 Repair urgency | `repair-urgency.test.ts` | Thirty common US repairs and the urgency code gives each. This decides auto-dispatch under the Dec 7 rule. Shouting "EMERGENCY" never gets a contractor sent. A model or director reading never counts as backing from code. |
| F1 Arrears | `arrears.test.ts` | 200 generated leases: rent periods leave no gaps or overlaps, are cut off at the lease end, are whole cents, and prorated periods are capped. 200 generated payment ledgers: money in equals money allocated plus credit, arrears are never negative, payments for another tenancy or in another currency are ignored, and paid-to is right. Edge cases: future payments, rent due today, lump sums, part payments. |
| L1 Lease reading cost | `lease-cost.test.ts` | The worst-case cost reserved for one lease-reading call, for typical US lease files, against the $2 per-call cap. |
| U1 US defaults | `us-defaults.test.ts` | US states get 911 and 988. Every jurisdiction offered in forms has an emergency number. Known gaps for the Australian defaults. |
| E1 Golden set (free half) | `sms-golden.test.ts` | Checks that the paid golden set is well formed, that its grader catches bad replies, and that the cases code decides pass with the model down. |

### Paid golden set (tier 4, built, not run)

`scripts/lib/sms-golden.ts` holds 34 single-text cases. Each one has the agent it should go to, patterns the reply must and must not match, the reply language, and why the case exists. Several come from the Dec 8 bugs: Spanish leak, mould, a neighbour's threat, and a routine repair reply that promised too much. `npm run agents:eval:golden` runs each case 3 times on Haiku 5.5 and needs all 3 to pass (pass^3). It needs a model budget and costs about $0.40 a run. It has not been run, and it needs Liam's OK before it is.

## What the new tests found

These are known gaps in the suite now. Most serious first.

1. **Lease reading is reserved at Opus prices even on Haiku.** `GovernedLlm` reserves every call at the costliest model in the price list, in case the server falls back to another model. A 1.5 MB lease PDF on Haiku reserves $2.21, which is over the cap. At Haiku's own price it would reserve $0.22, and a 4 MB scan $0.46. This is most of audit H6. A fix is to reserve at the requested model's price unless a fallback model is configured. (`lease-cost.test.ts`)
2. **Nothing in code checks what the model sends a tenant.** No length cap (a 3,000-character reply goes out as it is), no check for the owner's private number, and no type check (a reply of `42` goes out as a number). Suggested fix: one `guardOutbound()` step before every send. (`pipeline-chaos.test.ts`)
3. **Hazard screen misses:** "got shocked by the outlet", "no heat, it's 20 below", "i smel gass", "g a s smell", a fire emoji alone, water leaking into a light fixture, "I took all my pills", and a zero-width character inside "gas". A short Spanish text ("fuga de gas!") is answered in English. (`hazard-corpus.test.ts`)
4. **Hazard screen false alarms:** "Is smoking allowed on the balcony?", "no-smoking rule", "fire pit", "fire extinguisher", "flood insurance", "knife block", "gun safe", "the kids are going to kill me". Each one sends the tenant an evacuation-style text and alerts the owner. (`hazard-corpus.test.ts`)
5. **Repair urgency gaps.** Each needs Liam's call on the level before it gets a rule. Proposed levels: "the heat isn't working" urgent, AC out in 105°F heat urgent, "front door lock broken" emergency, oven won't turn off urgent, smoke alarm missing urgent, broken ground-floor window urgent, spreading black mould urgent, bed bugs urgent. Today all of them are routine, so each waits for the owner's approval. (`repair-urgency.test.ts`)
6. **A lease added partway through shows every past month as owed.** There is no "paid up to" field. (`arrears.test.ts`)
7. **US defaults.** Forms start on New South Wales and AUD, the jurisdiction picker has no US state, and California has no tenancy profile. (`us-defaults.test.ts`)

## Designed, not built yet

In the order to build them.

### Tier 2: database (free, local Supabase)

- **Tenant isolation for every agent table.** For each `agent_*` function, a caller from workspace A gets nothing from workspace B. The security suite covers the owner app; extend it to every table the texting agent writes (conversations, maintenance requests, dispatches, safety incidents, tenant cases, paperwork).
- **Standing rule in SQL.** Auto-dispatch only when `urgency_source` is `rule` or `hazard`, never `model`. This is already in pgTAP for the main path. Add the update path: an owner editing urgency, and a request changed after it was logged.
- **Data deletion on request (H8).** Once erasure exists: after a tenant is erased, no table holds their phone, name or text, the ledger keeps amounts without names, and a second erase does nothing.
- **Migrations replay on a copy of hosted.** `db:check-upgrade` against a dump of hosted staging before every hosted migration. Released migrations never change (already checked by `migration-history.test.ts`).
- **Opening balance (after gap 6 is fixed).** Arrears start from the owner's "paid up to" date, and editing it later is recorded in the audit log.

### Tier 3: browser (free)

- **New US landlord, start to finish.** Sign up, create a workspace, add a California property by address search (USD, Pacific time, US date format), add tenant phone and email, the property's texting number and the owner's alert phone, upload a synthetic lease, confirm its terms, set "paid up to", add two vendors, and see no arrears. This is the self-serve MVP item, so the test should fail today at sign-up and be written first.
- **Owner inbox.** A routine repair waits, the owner approves, and the job shows as sent. The same for a pet form.
- **Times shown in the property's time zone, never UTC,** on every page that shows a time.

### Tier 4: real model (paid, ask first)

- **Golden set** (built): run before each release and after any prompt change.
- **Conversations** (`agents:eval:maintenance`, exists): add 4 multi-turn cases: a Spanish leak, a tenant who changes their mind mid-report, a photo sent after the request was logged, and a visit time the tenant can't make.
- **Lease reading**: the synthetic lease in `docs/audits/agent-framework-tests/` read on Haiku 5.5. It must find 13 of 15 terms, cost under $2, and use no rule that is not in the text. It never uses a real lease.
- **Drift check**: the same golden set every week, alerting when the pass rate drops 5 points or more.

### Tier 5: live end to end (once Telnyx and hosting are live)

One scripted run on staging: a test phone texts "no hot water" to the property's number. The repair is logged as urgent, goes out under the standing rule to a test contractor phone, the contractor replies YES and a time, the tenant gets the entry notice, and the owner gets a copy. It checks every step in Supabase and costs a few cents. `LIVE_CHANNELS_RELEASED` stays off everywhere except this staging property.

## Rules for all tests

- Synthetic data only. No real lease text, tenant, phone number or address in git. The repo is public.
- Free tiers must never call a paid model. Tier 1 runs without an API key, and the constructor throws if no client is passed.
- Paid runs go through `governedLlm` with a named budget, and Liam approves before each run.
