# Plan 15: Automatic lease reading

**Asked for by:** Liam, 10 December 2026 ("Lease reading that runs by itself ... large PDFs go over the $2 per-call cost cap ... put these on Supabase").
**Audit findings closed:** H6 (lease PDFs over about 1.3 MB can never be extracted) and, for the lease worker only, H9 (no hosted agent runtime).
**Risk:** medium to high. It moves one agent off a founder's machine onto hosted Supabase, and it spends money without a person pressing a button.
**Depends on:** plan 5 (lease extraction fixes: text normalisation, sections split in code, rules over chunks). This plan is the automation and cost layer on top of plan 5; the two should be built together, plan 5's pieces first. Plan 16 (hosting on Supabase) for the Edge Function helpers and schedules, and plan 4 step 1 for the agent token.
**Status:** plan only. Nothing here is built until Liam approves it.

## Goal

When an owner uploads a lease, it is read automatically, within a few minutes, for a few cents, with no one running `npm run lease:worker`. Every lease the upload screen accepts (up to 10 MB, typed or scanned) can be read without any single model call going near the $2 cap. If something goes wrong, the owner sees a plain status and a "Try again" button, and the founders see why.

## Current state on main (`2aa6d7f`)

- **Trigger:** uploading a lease calls `private.queue_extraction`, which inserts an `extraction_runs` row with `status = 'queued'`. Nothing picks it up until someone runs `npm run lease:worker` (`scripts/lease-worker.ts`) on a machine that holds `SUPABASE_SECRET_KEY` and `ANTHROPIC_API_KEY`. `--watch` polls every 10 seconds.
- **One run, one process:** `processNextLeaseExtraction` (`src/intelligence/lease-intake-worker.ts`) claims a run, downloads and checks the file, then does three whole-document passes back to back: terms (4,000 output tokens), sections (32,000), rules (7 topic passes, 32,000 each). A crash midway loses everything already paid for. A run stuck in `running` for 30 minutes is retried, up to 3 attempts.
- **Why big PDFs fail (H6):** `governed-llm.ts` reserves the worst case before each call. It prices a PDF at 150 tokens per KB, as cache writes, at the costliest model in the price table (Opus 5, $5 / $25 per MTok), and assumes the full `maxTokens` of output. For a sections or rules call that is about $0.80 of output plus $1.25 per MB of PDF, so anything over about 1.3 MB is refused by the database's $2 per-call limit (`20261205050000_pilot_controls.sql`). The upload limit is 10 MB.
- **Costliest-price rule:** reserving at Opus 5 prices is there because Sonnet 5.5 requests turn on server-side refusal fallbacks (`fallbacks: "default"` in `llm.ts`), which can bill another model. Haiku 5.5 has no server-side fallback, so for Haiku the rule only inflates the estimate (about 10x on output, 50x on input).
- **Haiku price:** `model-prices.ts` bounds Haiku 5.5 at $0.50 / $2.50, its rate above 100K input tokens. Below 100K the list price is $0.10 / $0.50 (open question in the agent framework audit).
- **What the owner sees:** the review page shows terms once a run succeeds. There is no visible "reading", "failed" or "try again" state.
- **Hosting:** no hosted runtime. Hosted staging (`property-os-staging`) has no migrations applied yet; the thread "Put hosting on Supabase" owns that.

## Design

### 1. Where it runs: a Supabase Edge Function, kicked by the database

Recommended, because Liam asked for Supabase and it needs no other host:

- **`supabase/functions/lease-worker/`**, a Deno Edge Function. It imports the same extraction code as the local worker (via `npm:` specifiers for `@anthropic-ai/sdk` and `@supabase/supabase-js`), so local and hosted runs behave the same.
- **Secrets** are Edge Function secrets: `ANTHROPIC_API_KEY`, `APP_ENV=staging`, `MODEL_BUDGET_ID`, `LEASE_*_MODEL`, and the agent token below. The web app still never holds them; `src/lib/env.ts` is unchanged.
- **Database access:** the function connects with plan 4's `agent_runtime` token (plan 16 proposes a 30-day hosted token type), limited to extraction commands and reading `property-documents`, not with `SUPABASE_SECRET_KEY`.
- **Bundling:** the hosting thread's spike bundled the existing lease worker with `esbuild --platform=node --format=esm` to 3.1 MB, and it runs unchanged under Deno 2.9. It has not yet been tried in the Edge Runtime itself.
- **How it is woken:**
  1. **Immediately:** a trigger on new `extraction_steps` rows (section 3) calls `private.invoke_edge_function('lease-worker')`, so a lease starts within seconds of upload.
  2. **As a safety net:** a `pg_cron` schedule calls the same function if any step is due (queued, or due for retry). This catches a lost call, a cold start failure, and retries with a delay.
  3. Both use the hosting plan's helpers (plan 16, migration `20261212000000_hosted_runtime.sql`): `private.invoke_edge_function(name)` and `private.schedule_edge_function(job, cron, name)` read the project URL and a per-function invoke secret from Vault, never the secret key (pg_net leaves request headers readable in `net.http_request_queue`). With no Vault entry, as on a local stack, the call does nothing.
  4. **Schedules are not created in migrations**, because migrations also run on every local reset and in CI. Plan 16's `scripts/hosted/schedule.ts` creates the lease-worker sweep per hosted environment.
- **One invocation, a few steps:** each call claims one step at a time and keeps going until nothing is due or 300 seconds have passed (Pro plan wall clock is 400 s; Free is 150 s, so the limit is a setting). Two invocations can run at once; `for update skip locked` keeps them off the same step.
- **Edge Function limits that shape the design** ([Supabase limits](https://supabase.com/docs/guides/functions/limits)): 256 MB memory, 400 s wall clock (Pro), **2 seconds of CPU time per worker** (waiting on the network does not count). Model calls are almost all waiting, so they fit. PDF parsing is CPU work, which is why section 2 splits it into page-range steps and why the first build step is a spike that measures it.
- **Fallback if the spike fails** (PDF text extraction of a 10 MB lease needs more than 2 s of CPU even page by page): run only the "prepare" step in a small Node container on whatever host the hosting thread picks, with the same step table and code. Everything else stays in the Edge Function.
- **Local development** stays as it is: `npm run lease:worker -- --watch` runs the same step loop against the local stack, and `supabase functions serve lease-worker` runs the hosted path locally. The `--fake` reader keeps working for free tests.

Alternatives considered:

| Option | Why not first choice |
|---|---|
| Long-running Node worker (Fly.io, Railway, Render) running `lease:worker --watch` | Least code change, but a new host, a new bill and a new place for secrets. Kept as the fallback for the prepare step only. |
| Supabase Queues (`pgmq`) instead of a step table | Works, but the step table already gives us the queue (`skip locked`), and it also holds each step's result and cost, which a queue message would not. One fewer extension. |
| Anthropic Message Batches (50% off) | Results can take up to 24 hours. At Haiku prices a lease costs a few cents, so halving it is not worth making the owner wait. Kept as an option for bulk re-reads (for example re-reading every lease after a prompt change). |

### 2. Never send a whole PDF: text first, small pieces

This is where the $2 problem goes away. It builds on plan 5 sections 1 to 3.

1. **Prepare (code, no model):** download, check size, type and SHA-256 (existing `verifyStoredDocument`), then pull the text layer out of the PDF page by page (`pdfjs-dist`, or `unpdf`, its Deno-friendly wrapper). Each page's text is saved to `private.lease_pages` (section 4). Big PDFs are done in page ranges, one step per 20 pages, so no step needs much CPU.
2. **Scanned pages:** a page with almost no text (under 50 characters) is a scan. Those pages are cut out into small PDFs of up to 5 pages each (`pdf-lib`) and each part goes to the model with "transcribe this page word for word". The transcript is saved as that page's text, marked `source = 'model_transcript'`. On Haiku 5.5 a 5-page part is about 10K input tokens, so the worst-case reservation is a few cents.
3. **Normalise** (plan 5 section 1): collapse whitespace, drop repeated headers and footers, keep a map back to page and line.
4. **Size check:** count tokens (chars / 3 as a bound, or the token counting endpoint). Over 250K tokens (about 400 pages) the run stops at `needs_approval` (section 6) instead of reading.
5. **Split into sections in code** (plan 5 section 2), then **group sections into chunks of about 8K tokens**.
6. **Model passes, each over small inputs:**
   - **Tag sections:** one call with headings and the first 300 characters of each section. Small output, cannot truncate.
   - **Key terms:** one call over the first 60K tokens (where the parties, rent and summary table live). If any of the 15 terms come back `NOT_STATED`, a second call over the remaining chunks asks only for the missing ones.
   - **Rules:** one call per chunk, all topics at once (plan 5 section 3), then deduplicated in code.
7. **Finish:** save terms, sections and rules through the existing commands (`agent_save_lease_rules`, `agent_finish_claimed_extraction`) and mark the run `succeeded`.

Biggest possible call after this change: an 8K-token chunk plus a 3K prompt, with 8K output tokens, or a 60K-token terms call with 4K output. Neither comes near $2 on any model in the table. The cap stays at $2 per call: it stops being the thing that blocks leases and goes back to being a guard rail.

### 3. One run, many steps (crash-safe, pay once)

New table `private.extraction_steps`, one row per unit of work:

| column | meaning |
|---|---|
| `run_id`, `workspace_id`, `property_id` | the extraction run it belongs to |
| `kind` | `prepare`, `transcribe`, `tag_sections`, `terms`, `terms_missing`, `rules_chunk`, `finish` |
| `seq` | page range start or chunk index |
| `status` | `queued`, `running`, `succeeded`, `failed`, `skipped` |
| `attempts`, `next_attempt_at`, `locked_until`, `worker` | retry and lease-lock bookkeeping |
| `model`, `input_tokens`, `output_tokens`, `cost_micros` | what it cost (from real usage) |
| `output` | the model's raw answer (this is plan 5's "keep raw output", so plan 5's separate `extraction_raw_outputs` table is not needed) |
| `error_code`, `error_detail` | why it failed |

- `prepare` creates the later steps once it knows how many pages and chunks there are; `finish` is queued when every other step has succeeded or been skipped.
- **A paid step's result is saved in the same database call that marks it done.** If the function dies after the model answered but before saving, the step runs again (one extra call, a cent or so on Haiku). If it dies after saving, nothing is paid twice.
- A `running` step whose `locked_until` has passed (default 5 minutes) is due again.
- The old single-call `agent_claim_extraction` stays for the local worker until it moves to steps, then is retired in a later migration.

### 4. Lease text stored in Supabase

Steps run in different invocations, so the text they share must live somewhere. Following the data rule (everything in Supabase):

- `private.lease_pages (run_id, page_number, text, source ('text_layer' | 'model_transcript'), char_count)`. Not readable by members; read and written only by agent commands.
- Purged with the step outputs 30 days after the run finishes (same pattern as `agent_purge_raw_payloads`). The verified facts, sections and rules the owner keeps are unaffected.
- Never in git, never in logs (log lines carry run id, step, token counts and cost only).

### 5. Model choice and cost

**Recommendation:** Haiku 5.5 for every pass, with Sonnet 5.5 only as an automatic retry for a step Haiku refuses or answers in a broken format twice. Settings stay per pass (`LEASE_TAG_MODEL`, `LEASE_TERMS_MODEL`, `LEASE_RULES_MODEL`, `LEASE_TRANSCRIBE_MODEL`) so one can be moved to Sonnet if the comparison test says so.

Estimated cost for a typical 25-page typed lease (about 30K tokens of text), at list prices. These are estimates from token counts, to be replaced by the real numbers from the Fulton run in the tests:

| Pass | Calls | Haiku 5.5 ($0.10 / $0.50 per MTok, under 100K) | Sonnet 5.5 ($2 / $10) |
|---|---|---|---|
| Tag sections | 1 | about $0.002 | about $0.04 |
| Key terms | 1 to 2 | about $0.005 | about $0.10 |
| Rules | about 4 chunks | about $0.015 | about $0.28 |
| **Total, typed lease** | 6 to 7 | **about $0.02 to $0.05** | **about $0.40** |
| Extra for a fully scanned 25-page lease | 5 transcribe calls | about $0.02 | about $0.35 |

For comparison, the 7 December Fulton run cost $3.39 on Sonnet 5.5, mostly because the whole lease was sent 9 times and the sections pass made the model copy the lease out.

**Changes to how cost is reserved** (`governed-llm.ts`, `model-prices.ts`):

- Reserve at the costliest price only when the request actually turns on server-side fallbacks. Lease extraction calls send no fallbacks (a refused step retries on Sonnet as its own call, with its own reservation), so they reserve at their own model's price.
- Price Haiku 5.5 in tiers: $0.10 / $0.50 when the request's input bound is under 100K tokens, $0.50 / $2.50 above. Chunking keeps every lease call under 100K.
- Each paid step's reservation is checked against the existing per-call limit ($2) and daily limit as today.
- **New per-lease limit:** before the first paid step, `prepare` estimates the whole run's worst case. Above `LEASE_RUN_LIMIT_MICROS` (default $1.00) the run waits at `needs_approval` instead of spending. With Haiku, a 10 MB scanned lease is well under this; it is there to catch a mistake (wrong model setting, runaway loop).

### 6. Retries and failure states

Each step retries on its own; the run only fails when a step has used up its retries.

| What happened | Retry? | Schedule | If it keeps failing |
|---|---|---|---|
| Model timeout, 429 rate limit, 529 overloaded, 5xx, network error | yes | 1 min, 5 min, 30 min (with jitter) | step `failed`, run `failed` (`model_unavailable`) |
| Model refused (Haiku) | once, on Sonnet 5.5 | at once | step `failed`; for a rules chunk the run still finishes with a warning, for terms the run fails (`model_refused`) |
| Answer cut off or badly formatted | once, same model with a smaller chunk (split in two) | at once | finishes with a warning naming the part of the lease |
| Daily model budget used up | no attempt counted | next day at 00:05 in the workspace's time zone | run waits at `paused_budget`, never fails for this |
| Per-lease limit exceeded | no | none | run waits at `needs_approval` until a founder approves (`npm run admin -- approve-extraction <run>`) or cancels |
| File missing, wrong size, wrong hash, not a PDF, encrypted PDF, no readable pages | no | none | run `failed` with that code |
| Function crashed mid-step | yes (lock expires) | after `locked_until` | counted as an attempt |

**What the owner sees** (lease review page and documents list), in plain words:

| Run state | Owner text | Action |
|---|---|---|
| `queued`, `running` | "Reading your lease... part 3 of 7" | none (page refreshes itself) |
| `paused_budget`, `needs_approval` | "Your lease is waiting in line. We'll finish reading it soon." | none; founders get an alert |
| `succeeded` with warnings | "We read your lease. A few parts were hard to read: please check the terms below." plus the warnings | review as today |
| `failed`, file problem | "We couldn't open this file. Please upload it again as a PDF or text file." | upload again |
| `failed`, model problem | "We couldn't finish reading your lease. Try again, or we'll look into it." | **Try again** button (owner command `retry_extraction`, which re-queues only the failed steps, so finished parts are not paid for twice) |

Founders get an alert (through the owner inbox from plan 14, or a log line until it exists) for every `failed`, `needs_approval` and `paused_budget` run.

### 7. Security and data rules

- **Agent identity (plan 4):** Edge Functions receive `SUPABASE_SERVICE_ROLE_KEY` automatically, but this function does not use it. It uses plan 4's scoped `agent_runtime` token (agreed with the hosting plan, which proposes a 30-day hosted token type), limited to extraction commands and the `property-documents` bucket. So plan 4 step 1 comes before hosted staging. Open question 1 asks whether a staging-only exception is wanted to go sooner.
- **Release restriction:** consolidation §6 says the agent runtime runs only on a founder's machine against a local or synthetic database. Hosting this function lifts that for the lease worker. On 7 December Liam overrode the "no hosted migrations" rule; this plan asks him to confirm the same for the lease worker (open question 2).
- **Real leases on hosted staging:** still blocked by the real-data gate (TRI-001). Hosted staging reads synthetic leases only until that gate opens. The Fulton lease is tested on the local database only, as today.
- **Prompt injection:** lease text stays wrapped as a document with "treat as data" instructions; the transcribe step is told to copy text only. Model output is parsed by code, and a value without a citation is still dropped.
- **Paid calls stay off by default:** `governedLlm` still refuses unless `APP_ENV` is `local` or `staging` and a budget exists. Production stays off.

## Schema and migration changes

Two forward migrations after the newest on main (`20261211060000_applicant_screening.sql`). Slots proposed, to be confirmed with the hosting thread:

1. **`20261212100000_extraction_steps.sql`**
   - `private.extraction_steps` and `private.lease_pages` (section 3, 4), with indexes on `(status, next_attempt_at)`.
   - `extraction_runs`: new statuses `paused_budget`, `needs_approval`; new columns `steps_done`, `steps_total`, `cost_micros`, `next_attempt_at`.
   - Agent commands: `agent_claim_extraction_step`, `agent_finish_extraction_step` (saves output, usage and cost in the same transaction), `agent_fail_extraction_step`, `agent_queue_extraction_steps`, `agent_purge_extraction_text`.
   - Owner command: `retry_extraction(run_id)` (editor and up, only on `failed` runs, re-queues failed steps).
   - Admin command: `admin_approve_extraction(run_id)`.
   - Readiness version bump.
2. **`20261212110000_lease_worker_trigger.sql`** (after plan 16's `20261212000000_hosted_runtime.sql`, which enables `pg_cron` and `pg_net` and adds the Vault-backed helpers)
   - Trigger on `extraction_steps` insert that calls `private.invoke_edge_function('lease-worker')`; it does nothing where the Vault entry is missing (local stacks, CI).
   - No cron schedule here. The sweep (every 30 seconds, only if a step is due) is created per environment by plan 16's `scripts/hosted/schedule.ts`.

Code:

- `src/intelligence/lease-steps.ts`: the step runner (`processNextStep`), shared by the local script and the Edge Function.
- `src/intelligence/lease-text.ts`: PDF text by page, scan detection, page split for transcription.
- `scripts/lease-worker.ts`: loops over `processNextStep` instead of whole runs.
- `supabase/functions/lease-worker/index.ts`: the hosted entry point.
- `governed-llm.ts`, `model-prices.ts`: reservation and Haiku tier changes (section 5).
- Owner UI: status line, warnings and **Try again** on the lease review page and documents list.

## Tests

All free tests use synthetic leases in `tests/fixtures` and the fake model. Real lease content never enters git.

**Cost and limits (unit)**

1. For every step kind, the worst-case reservation on the default models is under $2 for the largest allowed upload (a synthetic 10 MB PDF, typed and scanned).
2. The same for each model in the price table, so changing a model setting cannot bring H6 back unnoticed.
3. Haiku is reserved at $0.10 / $0.50 under 100K input tokens and $0.50 / $2.50 above.
4. A request with fallbacks on reserves at the costliest price; one without reserves at its own. The test thread's `tests/unit/mvp/lease-cost.test.ts` (PR #34) already has `it.fails` cases for this (a 1.5 MB PDF on Haiku reserves $2.21 today, $0.22 at Haiku's own price); they should turn green with this change.
5. A run whose estimate is over the per-lease limit stops at `needs_approval` before any paid call.
6. Daily budget used up: the step is not counted as an attempt, and the run goes to `paused_budget` with tomorrow's time.

**Text and chunking (unit)**

7. Text layer by page from typed PDFs: one page, 40 pages, two columns, a table of key terms.
8. Scan detection: a fully scanned PDF, a mixed PDF (typed body, scanned signature page), a PDF of images with a tiny text layer.
9. Page split for transcription keeps page order and numbering; parts are never over 5 pages.
10. Chunks are never over the token limit, never split a sentence, and cover every character of the text exactly once.
11. Citations still point at the right page after normalising and chunking.
12. Encrypted, password-protected, zero-page and corrupt PDFs fail with their own error codes, without a paid call.
13. A Spanish synthetic lease chunks on `Cláusula` / `PRIMERA` headings.

**Steps, retries and crash safety (fake model, local database)**

14. A typed lease runs end to end: prepare, tag, terms, rules chunks, finish; the owner sees the terms.
15. Killing the worker after the model answers but before saving: the step reruns once; after saving: it never reruns.
16. Two workers at once never claim the same step, and the run finishes once.
17. Each retryable error (timeout, 429, 529, 500, network) is retried on the 1 / 5 / 30 minute schedule and then fails the run with `model_unavailable`.
18. A refusal on Haiku retries once on Sonnet; a refused rules chunk finishes the run with a warning, a refused terms call fails it.
19. A cut-off rules answer is retried as two halves.
20. **Try again** re-queues only failed steps; succeeded steps are not called again (counted through the fake model).
21. A lock that expires (stuck `running`) is picked up again and counted as an attempt.
22. A step's cost in `extraction_steps` adds up to the run's `cost_micros` and matches the budget ledger.
23. Lease text and step outputs are purged after 30 days; facts, sections and rules stay.

**Database (pgTAP)**

24. Members cannot read `extraction_steps` or `lease_pages`; only agent commands can.
25. `retry_extraction` works for editors and owners on their own workspace's failed runs only.
26. Claiming skips steps whose `next_attempt_at` is in the future and runs that are paused.
27. The readiness probe sits in the newest migration.

**Hosted path**

28. `supabase functions serve lease-worker` against the local stack reads a synthetic lease, woken by the insert trigger.
29. The cron sweep picks up a step whose trigger call was lost.
30. **Spike (first build step):** CPU time of the prepare step on synthetic PDFs of 1, 5 and 10 MB in the Edge runtime. Pass: every step under 1.5 s of CPU. Fail: move prepare to the Node fallback.
31. A function invocation stops claiming new steps before the wall-clock limit and leaves no step half done.

**Owner screens (Playwright)**

32. The lease review page and documents list show each state's text from section 6, and the progress count moves.
33. **Try again** appears only on a failed run, and only for editors and owners.

**Real model (paid, local database only, run by a founder)**

34. Fulton (text layer from the real PDF, not the text copy) on Haiku 5.5 and on Sonnet 5.5. Record pages, tokens, cost per pass, terms found of 15, rules found, sections found. Record counts and costs in this doc, never content. Pass: no truncation, 15 of 15 terms or each miss explained, Haiku rules within 10% of Sonnet, Haiku total under $0.25.
35. A synthetic scanned lease (printed and scanned) on Haiku: transcription matches the source text within 2% of characters.
36. A synthetic lease with a prompt injection inside a clause: no instruction is followed, output still parses.

## Build order

1. Spike (test 30), so the hosting choice is settled before the rest is written.
2. Plan 5 sections 1 to 3 (text, sections in code, rules over chunks) and the reservation fixes. This alone closes H6 for the local worker.
3. Step table, step runner, retries, owner states, **Try again**.
4. Edge Function, trigger and cron on the local stack.
5. Real-model comparison (test 34) and the model decision.
6. Hosted staging, after plan 16 has applied main's migrations and its hosted runtime migration, plan 4 step 1 is built, and open question 2 is answered.

## Open questions for Liam

1. **Agent key on hosted staging:** the hosting plan and this one both use plan 4's scoped agent token, so plan 4 step 1 comes first. Do you want a staging-only exception (service-role key, synthetic leases only) to get it running sooner? Recommendation: no, build plan 4 step 1 first; it is needed by every hosted agent anyway.
2. **Hosting the lease worker lifts the "agents run only on a founder's machine" restriction** for this one agent. Confirm that's what you want.
3. **Model:** Haiku 5.5 for everything if test 34 passes, or keep key terms on Sonnet 5.5 (about $0.10 more per lease) for safety?
4. **Per-lease limit:** is $1.00 the right ceiling before a founder has to approve?
5. **Supabase plan:** the Edge Function wall clock is 150 s on Free and 400 s on Pro. The design works on Free with shorter invocations, but Pro gives more room. Which plan is staging on?
