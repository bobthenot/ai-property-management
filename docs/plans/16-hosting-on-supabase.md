# Plan 16: Hosting on Supabase (staging, production and the agent runtime)

**Audit finding:** H9 ("no production environment and no hosted agent runtime"), with M15 (no alerting). **Asked by:** Liam, 10 December 2026: "There's no production environment or hosted runtime, and main's migrations aren't on hosted Supabase yet. Put these on Supabase." **Risk:** high (hosted data, money, always-on agents). **Depends on:** plan 4 (agent identity) before any agent runs hosted. **Works with:** plan 15 (automatic lease reading), which runs on the runtime described here.

## Goal

1. Hosted staging runs exactly the schema on `main`.
2. A production Supabase project exists, set up the same way, ready for the first real landlord once the real-data gate is passed.
3. The agents stop depending on a laptop: every timer, the lease reader and (once live channels are released) the SMS webhook run on Supabase itself, scheduled by the database, with alerts when something stops.

## Where things stand (main `2aa6d7f`, 10 December 2026)

| Piece | State |
|---|---|
| Hosted staging `property-os-staging` (ref `taynlgpwgxxmmjjkzwhh`, Sydney) | Has the 7 M1 migrations and the 12 consolidation/Phase 2 migrations up to `20261205050000_pilot_controls` (applied by Sol, 5 December; last checked 7 December, and the dry run in §1 shows the real list). **14 migrations on main are not applied:** `20261207000000_property_locale` to `20261211060000_applicant_screening`. |
| Production | None. `src/lib/env.ts` refuses `APP_ENV=production`; paid model calls are allowed only in `local` and `staging` (`governed-llm.ts`); the DB classification gate allows synthetic or de-identified workspaces only. |
| Web app | Not deployed. Vercel needs a commercial-use team (staging.md blocker 1). Not part of this plan beyond the notes in §7. |
| Agent runtime | `scripts/sms-test-line.ts` on a founder's machine: one Node process with six `setInterval` timers (safety escalation, legal reminders, dispatch ticks and approved sends, paperwork, owner desk and owner-approved tenant texts, raw payload purge), the Telnyx webhook and the contractor job pages. The lease reader is `npm run lease:worker`, started by hand. |
| Agent credentials | The Supabase secret key (`service_role`), which reaches every workspace. Plan 4 replaces it; not built yet. |
| Live channels | Off in code (`LIVE_CHANNELS_RELEASED=false`). This plan does not change that. |

## 1. Apply main's migrations to hosted staging (now)

This is Liam's step: it needs his Supabase login on his Mac. The new script `scripts/hosted/apply-migrations.sh` wraps the procedure in `docs/platform/staging.md` §2 so it cannot be run against the wrong project or skip the checks:

1. refuses to run unless the checkout is clean and on `origin/main`;
2. runs `npm ci`, `npm run db:check-migrations` (released files unchanged, readiness version matches);
3. links the project only after you type its ref;
4. shows `supabase db push --dry-run` and stops unless you type `apply`;
5. pushes, then checks `migration list`, `db lint` and the public readiness probe, which must report the schema version on `main`.

It never uses `--include-seed` or `--include-all`. Sol should be told before it runs: hosted migrations need both founders' review under Sol's builder protocol (PR #21), and the 14 pending migrations include the dispatch mandate Sol approved on 8 December.

## 2. Environments

| | Staging (exists) | Production (new) |
|---|---|---|
| Supabase project | `property-os-staging`, Sydney | `property-os-production`, region by decision (below) |
| Plan | as now | Pro (no pausing, daily backups). PITR when the first real landlord's data arrives. |
| Data | synthetic only | synthetic until the real-data gate (TRI-001), then real |
| Agent runtime | Edge Functions + cron (§3), live channels off | same code, enabled per environment |
| Who can deploy | founders, from `main` | founders, from a tagged release of `main` |

**Region.** Staging is in Sydney. The only pilot (Sol's Triana, Spain) needs EU hosting for GDPR (TRI-001). A US landlord (the 2434 Fulton test lease) would be served fine from the EU or US. Recommendation: production in Frankfurt (`eu-central-1`) now; add a US project later only if latency or a US customer's contract requires it. A project's region cannot be changed after creation.

**Cost (Supabase pricing page, checked 10 December 2026).** Pro is $25 a month per organisation and includes $10 of compute, which covers one Micro instance; each further project adds its own compute (Micro $10, Small $15). PITR is $100 a month per 7 days of retention. Free projects pause after a week without activity and have no backups, so the production project must be on Pro. Creating it spends money, so it waits for Liam's yes, and the organisation is Sol's, so Sol creates it or invites Liam as owner.

Code changes for production (one PR, after the project exists):

- `src/lib/env.ts`: accept `APP_ENV=production` only with `SUPABASE_EXPECTED_PROJECT_REF` set to the production ref, and keep refusing secret keys in the web runtime.
- `governed-llm.ts`: allow paid calls in `production` with its own `MODEL_BUDGET_ID` and a lower default per-call cap.
- The DB classification gate stays synthetic-only on production until the real-data gate is approved; a later forward migration lifts it, per environment, never in a shared migration that also reaches staging by accident (it reads a per-project setting).
- `staging.md` becomes `hosting.md` with both projects; the release check list gains the cron and function checks from §5.

## 3. The agent runtime on Supabase

**Decision: Supabase Edge Functions, woken by `pg_cron` through `pg_net`.** No extra vendor, secrets stay in Supabase, the database already decides what is due, and it keeps Liam's rule that all data lives in Supabase. A long-running Node worker on Fly.io or Railway (plan 4's open question 3) stays the fallback if §6's spike fails.

### Functions

| Function | Wakes | Does | Replaces |
|---|---|---|---|
| `agent-tick` | cron, every minute | for each active SMS endpoint: safety escalation, dispatch tick, approved dispatch sends, paperwork tick, owner desk tick, owner-approved tenant texts; legal reminders every 5th run; payload purge once a day | the six `setInterval` timers in `sms-test-line.ts` |
| `lease-worker` | cron, every minute, and a `pg_net` call when an upload is finalised | claims one queued extraction (the existing `agent_*` claim command, so two runs never take the same lease) and processes one chunk of it within the time limit; plan 15 owns chunking and the cost cap | `npm run lease:worker` |
| `sms-webhook` | Telnyx | verifies the signature, stores the event, replies 200 at once and finishes the work with `EdgeRuntime.waitUntil` | the webhook in `sms-test-line.ts`; **stays closed** while `LIVE_CHANNELS_RELEASED=false` |
| `job-links` | contractor taps a link | the `/j/<token>` job page and the paperwork forms | the HTML routes in `sms-test-line.ts` |

`job-links` serves HTML. Supabase rewrites `text/html` responses to `text/plain` unless the project has a custom domain, so these pages move to the Next.js app instead (they already need the app's look). Until Vercel is available they stay on the local test line.

### How cron calls a function

- One forward migration (`20261212000000_hosted_runtime.sql`) enables `pg_cron` and `pg_net`, and adds `private.invoke_edge_function(name text)` and `private.schedule_edge_function(job text, cron text, name text)`. The helper reads the project URL and **a per-function invoke secret** from Supabase Vault. It never uses the secret key: Supabase's own guide warns that `pg_net` writes request headers to `net.http_request_queue`, readable by any database login while the request waits, so the header must carry a value that is only good for waking that one function.
- The schedules are created per environment by a script (`scripts/hosted/schedule.ts`), not in the migration, so a local reset does not start calling a hosted URL, and a staging schedule can be paused alone (`cron.alter_job(..., active := false)`).
- Each function checks the invoke secret in constant time, then does at most one round of work. Overlap is safe because every claim is a row lock in SQL; a run that finds the previous one still holding the lock exits.
- `net.http_post` defaults to a 5 second timeout, which only cuts the cron side's wait: the function keeps running. Functions answer 202 at once and do the work in `EdgeRuntime.waitUntil`.

### Limits that shape the design (Supabase docs, checked 10 December 2026)

- Wall clock 150 s on Free, 400 s on Pro; request idle timeout 150 s; **2 s of CPU per run**, not counting time spent waiting on the network. Model calls are waiting time, so they fit; PDF parsing is CPU, so the lease reader must parse a page range per run (plan 15).
- 256 MB memory. Bundles up to 20 MB when built with the CLI.
- No Web Workers or Node `vm`; ports 25 and 587 blocked (email goes through Resend's HTTPS API, already the case).

### Credentials

Edge Functions get the plan 4 `agent_runtime` token (short-lived, one workspace, a command allow-list per agent) and the publishable key. `SUPABASE_SECRET_KEY` is never set as a function secret. Supabase injects `SUPABASE_SERVICE_ROLE_KEY` into every function's environment by default; the shared start-up code refuses to run if it is present and used, and a test checks the bundles never read it. Model and Telnyx keys are function secrets set with `supabase secrets set` from the operator's shell.

Token refresh: until plan 4's token service exists, a founder mints a token for each function and stores it as a secret. Plan 4 caps tokens at 24 hours, which is too short for unattended running, so plan 4 needs one change: a hosted-runtime token type with a 30-day lifetime, revocable by rotating its signing key, and an alert 3 days before it expires.

### Code layout

- `supabase/functions/<name>/index.ts`: thin Deno handlers.
- `src/runtime/` (new): the per-tick work pulled out of `sms-test-line.ts` into plain functions that take a database client and a clock, so the local test line and the Edge Functions run the same code.
- `npm run functions:build`: esbuild bundles each handler with the existing Node code into one ES module (`--platform=node --format=esm`), which Deno runs with its `node:` built-ins.

## 4. Monitoring (M15)

- Each run writes one row to `private.runtime_heartbeats (function, started_at, finished_at, outcome, items)`, through an `agent_*` command. Ids and counts only, no message text.
- A `cron` job every 5 minutes checks the heartbeats. If `agent-tick` has not finished in 5 minutes, or the lease reader has failed 3 runs in a row, it puts an alert in the owner inbox (plan 14) for the founders' workspace and, once live channels are released, texts the founders.
- `/api/v1/ready` gains `runtime: ok | stale` from the newest heartbeat.

## 5. Tests

Unit and integration (run in CI, no hosted project):

1. Every timer in `sms-test-line.ts` has a matching step in `src/runtime/`; a test fails if a new `setInterval` appears in the script without one.
2. `agent-tick` runs every step against the local Supabase stack with a fake clock: safety re-alert after 10 minutes, contractor timeout moves to the next contact, approved actions sent exactly once across two overlapping runs.
3. Two `lease-worker` runs started together claim different leases or one exits; a run killed mid-chunk is retried, not lost.
4. The invoke secret: wrong, missing, or another function's secret returns 401 and does no work; comparison is constant time.
5. Bundles: build every function, load it under Deno, and check it never reads `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEY`.
6. CPU budget: each step's CPU time measured on the local stack with 50 synthetic properties stays under 1 s (half the limit).
7. `sms-webhook` stays closed (404) while `LIVE_CHANNELS_RELEASED=false`, whatever secrets are set.
8. Heartbeat check: a missing heartbeat raises exactly one alert, and recovery clears it.
9. pgTAP: `private.invoke_edge_function` and `schedule_edge_function` are not executable by `anon`, `authenticated` or `agent_runtime`; Vault secrets are not readable by them either.
10. Migration upgrade check (`db:check-upgrade`) passes with the new migration, from M1 and from staging's current version (`20261205050000`).

Hosted checks (after each deploy, added to the release list):

11. `cron.job` lists exactly the expected jobs for that environment; `cron.job_run_details` shows success for the last 10 minutes.
12. The heartbeat table shows every function ran within its interval.
13. Upload the synthetic lease on staging; it is read with no one starting a worker.
14. Turn `agent-tick`'s schedule off for 6 minutes; the stale-runtime alert arrives once.

## 6. Order of work

| Step | Who | Needs |
|---|---|---|
| 1. Apply the 14 pending migrations to staging with `scripts/hosted/apply-migrations.sh` | Liam on his Mac | Supabase login; tell Sol |
| 2. Spike: run `agent-tick` and `lease-worker` bundles under `supabase functions serve` against the local stack | Claude | none (bundles already load under Deno 2, see below) |
| 3. Plan 4 (agent identity), with the hosted-token change in §3 | Claude, then both founders review | hosted migration approval |
| 4. `src/runtime/` refactor, the runtime migration, the four functions, tests 1 to 10 | Claude | step 2 |
| 5. Deploy to staging: `supabase functions deploy`, secrets, schedules, tests 11 to 14 | Liam (or Claude with the Supabase connector) | steps 3 and 4 |
| 6. Create the production project; same migrations; functions deployed with schedules **paused** | Sol (org owner) or Liam | Liam's yes on cost and region |
| 7. Production code changes (§2) | Claude | step 6 |
| 8. Turn production on | both founders | real-data gate, live channels released, Vercel team |

**Spike result so far (10 December 2026):** esbuild bundles the lease worker (3.1 MB) and the agent runtime start-up (1.7 MB) from the existing Node code with no source changes, and both load and run under Deno 2.9 until they ask for Supabase settings. Not yet tried in Supabase's Edge Runtime itself, which is stricter than plain Deno.

## Open questions

1. Production region: Frankfurt (recommended), Sydney, or a US region?
2. Create the production project now, or when the first real landlord is ready? An empty Pro project costs about $25 a month.
3. Should a Supabase connector be added to this project, so Claude can deploy functions and set schedules on staging without Liam's Mac? It would not be used for migrations: the connector's migration tool can record its own version numbers, which would not match the files and would break the released-migrations check.
