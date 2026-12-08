# Consolidated platform (integration/consolidated-platform)

**Status, 4 December 2026 (Sydney):** candidate for founder review. Not merged, not applied to hosted staging, not deployed. Synthetic data only. Live channels (SMS, email, contractor dispatch) are disabled in code.

This branch reconciles `main` (M0/M1, hosted PKCE auth, PR #4 SMS channel and the general, safety, legal and maintenance intelligence) with the four stacked implementation PRs, in dependency order:

| Order | PR | Branch (head consolidated) | What it brings |
|---|---|---|---|
| 1 | #16 | `claude/project-thread-babq0y` @ `d159174` | Agent records and commands in Supabase (channels, conversations, messages, consent, safety, legal, maintenance intake, tenancies, lease versions, lease rules) |
| 2 | #18 | `claude/project-thread-72szqm` @ `def2371` | M3 documents, private storage, evidence, fact proposals, verified facts, review, lease sections, extraction worker |
| 3 | #17 | `claude/project-thread-hqcwv9` @ `afc6e5c` | Maintenance contacts directory and lookup |
| 4 | #15 | `claude/project-thread-mh5129` @ `c79f067` | Maintenance agent fixes from real-model evaluations, photos, contractor dispatch by text or email (Resend behind an interface), visit booking from lease notice rules |
| 5 | main | `8083d3a` | Hosted PKCE auth (PR #9), which the stack did not have yet |

The stack was linear (each PR contains the one before), so the `#15` head merged with `main` contains every PR. Nothing on the founders' feature branches was changed.

## 1. Migrations and schema version

Schema contract version: **`2026-12-04.consolidated`** (`EXPECTED_SCHEMA_VERSION` in `src/lib/readiness.ts`).

| # | Migration | Released? | Reports |
|---|---|---|---|
| 1 | `20261203044849_foundation.sql` | **M1, hosted staging** | |
| 2 | `20261203044851_workspace_identity.sql` | **M1** | |
| 3 | `20261203044853_governance_events.sql` | **M1** | |
| 4 | `20261203044854_properties_and_authority.sql` | **M1** | |
| 5 | `20261203044856_parties_spaces_assets.sql` | **M1** | |
| 6 | `20261203044857_record_commands.sql` | **M1** | |
| 7 | `20261203044859_membership_and_admin_commands.sql` | **M1** (restored byte-for-byte) | `2026-12-03.m1` |
| 8 | `20261203220000_agent_records.sql` | no | |
| 9 | `20261203220100_agent_commands.sql` | no | |
| 10 | `20261203230000_documents_and_facts.sql` | no | |
| 11 | `20261203233000_maintenance_contacts.sql` | no | |
| 12 | `20261204000000_maintenance_dispatch.sql` | no | `2026-12-04.m3-maintenance-dispatch` |
| 13 | `20261204010000_consolidated_platform.sql` | no (new) | `2026-12-04.consolidated` |

**What was wrong:** PR #16 edited the released `20261203044859` to delete `platform_readiness()` (the old rule said the probe must live only in the newest migration). Hosted staging already has that migration applied, so the branch history no longer matched the database. It is restored exactly; the SHA-256 of all seven released files matches `main`.

**New rule** (`scripts/lib/migration-rules.ts`, `npm run db:check-migrations`, unit tested in `tests/unit/migration-history.test.ts`):

1. Released migrations are listed with their SHA-256 in [`supabase/released-migrations.json`](../../supabase/released-migrations.json). Editing, renaming or deleting one fails. `.gitattributes` stops line-ending changes.
2. History is append-only: no new migration may sort before the newest released one.
3. Historical schema versions stay where they were. Any migration may (re)define `platform_readiness()`, but every definition declares a distinct version.
4. The newest migration must report exactly `EXPECTED_SCHEMA_VERSION`. A database that stopped part-way therefore reports an older version, and `/api/v1/ready` says `schema: mismatch`.
5. Each release's last migration reports that release's version (M1 → `2026-12-03.m1`).
6. On pull requests, CI also compares with the base branch (`npm run db:check-migrations -- --base <ref>`): every migration already on the base branch must be byte-identical, and the manifest may only gain releases. Editing a released file together with its recorded hash therefore fails too. (Recommended: CODEOWNERS on `supabase/migrations/` and the manifest.)

**Runtime proof** (`npm run db:check-upgrade`, in CI): fresh install reports the expected version; a database stopped before the newest migration reports the previous version; a database reset to exactly the released M1 state reports `2026-12-03.m1`, is loaded with a populated synthetic workspace through the released M1 commands ([fixture](../../tests/fixtures/db/m1-populated-workspace.sql): 3 members, a property, nested spaces, assets, a contractor party and link, two authority versions, an edited space, 15 audit events, domain events and outbox rows), and is then upgraded with `supabase migration up`. After the upgrade, every fixture row hashes the same, the probe reports `2026-12-04.consolidated`, and `pg_dump` of `public` and `private` plus storage buckets and policies is identical to a fresh install. CI then runs pgTAP against the upgraded database.

**Releasing to staging later:** apply migrations 8–13 with `supabase db push` only after founder approval, then append them as a new release in `released-migrations.json` in the same PR. Never reset staging.

## 2. Canonical data: one authoritative implementation each

| Domain | Authoritative tables (migration) | Written by | Read by | Removed or rejected duplicate |
|---|---|---|---|---|
| Workspaces and membership | `workspaces`, `workspace_memberships` (M1) | admin ops (`admin_*`), member commands | RLS | `founder_test` classification withdrawn (see §3) |
| Properties, parties, spaces, assets | `properties`, `authority_versions`, `parties`, `property_parties`, `spaces`, `assets` (M1) | member commands; `admin_create_property` for setup | RLS; `agent_property_context` | none (maintenance contacts reuse `parties`) |
| Tenancies and lease versions | `tenancies`, `lease_versions` (#16) | `finalize_lease_document` only | RLS; `agent_current_lease` | `agent_record_lease_version` and `lease_versions.source_object_key` dropped; new lease versions must cite `source_document_id` |
| Documents and private storage | `documents`, `document_links`, bucket `property-documents` (#18) | `reserve_lease_document` → signed direct upload → `finalize_lease_document`; worker `agent_verify_document` | RLS; signed download URLs (ready only) | bucket `lease-documents` and the CLI upload path removed |
| Evidence, proposals, verified facts | `evidence`, `fact_proposals`, `fact_proposal_evidence`, `verified_facts`, `fact_review_events`, `extraction_runs`, `lease_sections` (#18) | worker (`agent_finish_lease_extraction`), `review_fact_proposal` | RLS; `agent_lease_terms`, `agent_lease_sections` | none. Deferred: `lease_rules` keep their evidence inline (§6) |
| Conversations, messages, consent | `channel_endpoints`, `channel_contacts`, `conversations`, `messages`, `message_parts`, `sms_consent_events`, `review_flags`, `private.message_raw_payloads`, `private.inbound_receipts` (#16) | `agent_*` commands | RLS (not raw payloads) | `channel_contacts.role = 'urgent_tradie'` withdrawn |
| Maintenance requests and proposals | `maintenance_requests`, `maintenance_proposals`, `maintenance_photos`, `maintenance_dispatches`, `maintenance_dispatch_events` (#16, #15) | `agent_*` commands | RLS | none |
| Safety incidents, legal cases | `safety_incidents` + `safety_incident_events`, `legal_cases` + `legal_case_events` (#16) | `agent_*` commands | RLS | none |
| Maintenance contacts | `maintenance_contacts`, `maintenance_contact_methods`, `maintenance_contact_services` on `parties` (#17) | `agent_save_maintenance_contact` | `agent_maintenance_contacts_for` | the safety desk's urgent tradie now comes from here (category `safety`, urgency `emergency`) |
| Audit, domain events, outbox | `audit_events`, `private.domain_events`, `private.outbox`, `private.event_consumers`, `private.command_idempotency` (M1) | `private.record_change` inside every command | RLS (`audit_events`, `activity_events`) | none |

Two things that look alike but are deliberately separate:

- **Maintenance photos** (bucket `maintenance-photos`) are media a tenant texted, written only by the agent runtime with workspace/property-bound keys. **Documents** are files a member uploads for review. Folding photos into `documents` (source kind `channel`) is an M5 decision, not done here.
- **Model access.** `src/intelligence/llm.ts` (`LlmClient`, `AnthropicLlm`) is the only code that calls a model today, and only from the agent runtime. `src/intelligence/gateway.ts` is the provider-neutral interface from M1, still unused. The other engineering thread owns the provider-neutral gateway: it should implement it behind the existing `LlmClient` seam (or replace that seam in one change), not add a second client. Lint now bars the web app from importing any model client (by alias or relative path).

The full table, column and command reference stays in [database.md](database.md), [../channels/agent-data.md](../channels/agent-data.md), [lease-intake.md](lease-intake.md), [../channels/maintenance-contacts.md](../channels/maintenance-contacts.md) and [../channels/maintenance-dispatch.md](../channels/maintenance-dispatch.md). Generated types: `src/lib/supabase/database.types.ts`.

## 3. What the consolidation migration changes (20261204010000)

1. **Synthetic-only boundary restored.** `workspaces.data_classification` is again `synthetic` or `deidentified`. The migration stops if a `founder_test` workspace exists instead of relabelling it. `agents:setup` always creates a synthetic workspace; `agents:import-local` (which imported real leases and real legal cases from `local-data/`) is removed.
2. **One lease file path.** See the table. `agent_current_lease` returns the lease version with its source document; `lease-storage.ts` reads only `ready` documents and re-checks the SHA-256. `npm run lease:extract` re-runs rule extraction on the stored document and refuses `LEASE_FILE`.
3. **One contractor directory.** Active `urgent_tradie` channel contacts are retired; the role check allows it only on retired rows. `URGENT_TRADIE_PHONE` is ignored with a warning.
4. **Direct upload binding.** `finalize_lease_document` also requires the current copy of the object to have `owner_id` = the reserving member and to have been written within one hour of the reservation. A new reservation closes the property's pending reservations older than one hour as `rejected / upload_expired`, recorded as a system action.
5. **Raw payload retention.** The SMS adapter stores the provider envelope with the redacted text. `private.message_raw_payloads` can no longer be updated or truncated, but rows older than at most 30 days can be purged by `agent_purge_raw_payloads` (agent runtime only; the test line purges at start and daily). Its foreign key is now workspace-bound.
6. **Evidence integrity.** `evidence` and `fact_proposal_evidence` also reject TRUNCATE.
7. **Readiness** reports `2026-12-04.consolidated`.

## 4. Lease upload: direct to private storage

The 10 MB multipart upload through the Next.js route is gone (Vercel route handlers accept about 4.5 MB). Now:

1. `POST /api/v1/workspaces/:wid/properties/:pid/documents/lease` (JSON: `originalName`, `mediaType`, `byteSize`, `sha256`, `tenancyLabel`) reserves the document at the server-chosen key `workspace/property/document/original`. The same finalised bytes return `200 { duplicate: true }`.
2. In the same call, the server asks Storage for a signed upload URL for exactly that key, **under the member's own session**. Storage checks the insert policy when it signs: the member who reserved it, still pending, within one hour, in their workspace. Viewers, other editors, outsiders and any other key are refused (tested). The token is bound to one path and cannot overwrite.
3. The browser PUTs the bytes to Supabase Storage. The app server never sees them (the browser test asserts that the app requests are under 1 KB and that exactly one PUT goes to the reserved key).
4. `POST .../documents/:docId/finalize` checks the object (size, uploader, window) and queues verification. Finalising twice is treated as success.
5. Retry: `POST .../documents/:docId/upload-url` issues a fresh URL while the reservation is open. A 409 from Storage means an earlier attempt already stored the bytes, so the client goes on to finalise. An expired reservation is closed by the next one, and the member just uploads again.
6. The worker re-reads the bytes and checks size, type and SHA-256 before anything is read by the model. **That is integrity checking, not malware scanning.** `scan_status` stays `not_scanned`.

Real document intake stays disabled: workspaces can only be synthetic or de-identified, and the Documents tab says so. Turning on real documents needs privacy review, a retention and deletion procedure, and malware scanning.

## 5. Security and governance review

An independent read-only audit checked the merged tree against the local database catalogs. Findings and outcomes:

| Area | Finding | Outcome |
|---|---|---|
| Agent secret key | `service_role` has BYPASSRLS. It has **no** table grants in `public`/`private` and reaches data only through the 42 `agent_*` and 4 `admin_*` RPCs. It can also read, write and delete every object in every bucket (storage bypass) and call the GoTrue admin API. `agent_*` commands derive scope from the row, but are not bound to the caller, so **one key reaches every workspace**, and `admin_grant_membership` lets it make anyone an owner anywhere. | **Release restriction**: the agent runtime runs only on a founder's machine against a local or synthetic database. Path to narrower identities in §6. |
| RLS and composite FKs | RLS on all 48 tables; members SELECT only; anon nothing. All scoped FKs carry `workspace_id`; the one exception (`message_raw_payloads`) is fixed. | OK |
| Workspace and property isolation | Member commands resolve the workspace from the row (`authorize_property`); URL ids are not trusted. | OK for members; agent binding deferred (§6) |
| Agent command authorization | No `agent_*`/`admin_*` function is executable by anon or authenticated (pgTAP 01, security tests). | OK |
| Direct table writes | No INSERT/UPDATE/DELETE grant to anon, authenticated or service_role; writes only via the NOLOGIN command owner. | OK |
| Storage | `property-documents`: member insert only to their own pending reservation; read only `ready` documents of their workspace; no update/delete. Other buckets: service key only. Direct upload adds uploader and window checks at finalise. | OK. Note: any member role, including viewer, can read ready documents (same as table RLS). |
| Independent review of the candidate | No blockers. Fixed from it: the urgent tradie is looked up when an alert is sent (availability depends on the hour); the manifest check also compares with the base branch; finalise reads only the current copy of an object; a lost upload response no longer reports failure; expired reservations are closed as a system action; the lint ban covers relative imports. | Fixed |
| Webhook replay and idempotency | Ed25519 signature with a ±300 s window; replays de-duplicated by `private.inbound_receipts`. The test line acknowledges before processing, and marks a message seen before recording it, so a crash in between loses it. Sends retried with a new key could repeat. | Real webhooks are disabled by the release gate. Fix before live (§6). |
| Concurrent conversation updates | Optimistic version check (409) plus an in-process queue per sender. Side effects can run before the conflicting save is detected. | Deferred: one runtime per endpoint until a per-conversation lock exists (§6). |
| Raw payload retention | Raw envelopes kept the unredacted text forever. | **Fixed**: redacted text, 30-day purge. |
| Evidence integrity | Evidence, review events and facts are append-only with content freezes; hashes come from the server. | OK; TRUNCATE guards added. |
| Sensitive data in logs | The test line logged director summaries, landlord notes, full maintenance proposals and allowed numbers; setup logged phone numbers. | **Fixed**: ids, labels and counts only. |
| External-action approval | Real Telnyx/Resend providers and contractor dispatch without owner approval were reachable when environment flags were set. The web app could not reach them. | **Fixed for this release**: `LIVE_CHANNELS_RELEASED = false` in `src/integrations/policy.ts`. The runtime refuses to start with live sends, provider keys or a real inbound webhook. Changing it takes a reviewed code change, not an environment variable. Lint bars the web app from importing agent code, providers or the secret-key client. |

## 6. Unresolved blockers and release restrictions

**Release restrictions (in force on this branch):**

- Synthetic or de-identified data only. `founder_test` is not approved for shared staging or anywhere else. No real tenant messages, real leases or personal information.
- No live channels: no Telnyx or Resend keys, no live sends, no real inbound webhook, no contractor dispatch, no payments. Enforced in code.
- The agent runtime (secret key) runs only on a founder's own machine against the local stack. Never in Vercel or any hosted runtime.
- Do not apply migrations 8–13 to hosted staging, merge, or promote a deployment before founder review.

**Blockers before any live channel or hosted agent runtime:**

1. **Narrower machine identity.** Mint short-lived JWTs with `role = agent_runtime` and claims for workspace and property; give a NOLOGIN `agent_runtime` role EXECUTE only on the `agent_*` wrappers; make `require_agent_operation()` return the bound scope and compare it with each row's scope; move `admin_*` to a separate admin identity used only by `scripts/admin.ts`; add storage policies for `agent_runtime` limited to its workspace prefix; use one identity per runtime (SMS line, lease worker).
2. **Owner approval for external actions.** *Done in Phase 2:* every dispatch goes through `outbound_actions` and needs an approval (editor or above, since 5 December) bound to the payload. Earlier text: contractor dispatch started as `sent` ("never ask, always send", PR #15). Before live: first status `awaiting_owner` unless the owner has recorded a pre-approval, checked in the database, and one gate shared by `policy.ts` and every provider. *Pre-approval added 8 December 2026:* the owner can grant a standing mandate per property (`dispatch_mandates`, migration `20261208010000`) so urgent and emergency jobs are approved by the runtime under it; the database checks the mandate against the request's stored urgency and records the granting owner. Routine jobs always wait.
3. **Reliable inbound.** Persist the webhook before acknowledging, drop the separate "seen" mark (rely on `agent_record_inbound`'s duplicate result), and make sends idempotent per outbound intent.
4. **Conversation concurrency** across runtimes: a per-conversation lock or leader lease per endpoint.
5. **Documents:** malware scanning, retention and deletion, and orphan-object cleanup for rejected or expired uploads, before real documents.

**Deferred improvements (bounded):** stored raw payloads still hold the provider's pre-signed media URLs for up to 30 days; bytes uploaded after a reservation's window (the signed token outlives it by about an hour) or for expired/rejected documents stay in the bucket, unreadable by members, until an orphan cleanup job exists; lease rules keep evidence inline rather than in `evidence` rows (move with the M6 extraction refinements); `agent_finish_lease_extraction` does not check which worker claimed the run; `maintenance_dispatch_events` FK omits `property_id` (safe today, rows are copied from the dispatch); `agent_record_inbound` does not check the `to` number against the endpoint.

## 7. Test evidence

See the pull request description for the run on the final commit (commands, counts and results). Summary of what runs:

| Check | Command |
|---|---|
| Lint, TypeScript | `npm run lint`, `npm run typecheck` |
| Unit and prototype | `npm test`, `npm run test:prototype` |
| Migration history (static) | `npm run db:check-migrations` |
| Fresh install, incomplete sequence, upgrade from released M1 with populated workspace | `npm run db:check-upgrade` |
| pgTAP (fresh and upgraded) | `npm run db:test` |
| Database lint, generated types | `npm run db:lint`, `npm run db:types && git diff --exit-code` |
| Data API and Storage security, concurrency | `npm run test:security` |
| Production and preview builds | `npm run build`, `npm run build:preview` |
| Preview isolation (browser) | `npm run test:preview` |
| Two-founder collaboration, lease upload/extraction/review (browser) | `npm run test:e2e` |
| Fake-provider tenant and maintenance workflows | in `npm test` (`tests/unit/sms/`, `tests/unit/safety/`) and `tests/security/agent-records.test.ts` |
| Maintenance agent real-model evaluation | `npm run agents:eval:maintenance` (paid: needs `ANTHROPIC_API_KEY`, `APP_ENV=local`, the agent runtime's Supabase keys and an authorised model budget; not run in the consolidation environment) |

## 8. For the separate feature branches

Your branch was not changed. To build on the consolidated tree:

1. `git fetch origin && git merge origin/integration/consolidated-platform` (or rebase onto it once it is merged to `main`).
2. **Migrations:** never edit a file listed in `supabase/released-migrations.json`, or any migration already on `main`. Add a new migration with a timestamp after `20261204010000`, and end it with `create or replace function public.platform_readiness()` returning a **new** version string; update `EXPECTED_SCHEMA_VERSION` in `src/lib/readiness.ts` to match. `npm run db:check-migrations` tells you if you got it wrong.
3. If your branch carries its own copy of migrations 8–12 with edits, drop the edits and move them into a new forward migration.
4. Regenerate types: `npm run db:types`.
5. **Occupancy (other thread):** extend `tenancies` and `lease_versions`; add `tenancy_participants`, `tenancy_space_rights` and `occupancy_assignments` per infrastructure-contract.md §2 P0-B. Do not create a second tenancy or lease table. Lease versions are created only by `finalize_lease_document`.
6. **Property portability and owner workflows:** use member commands and RLS reads; agent data is read-only to members today.
7. **Model gateway (other thread):** implement behind `LlmClient` (`src/intelligence/llm.ts`) or replace that interface in one change; do not add a parallel client. Keep it out of the web runtime (lint enforces this).
8. **M5 cases:** link to `maintenance_requests`, `safety_incidents` and `legal_cases` rather than copying them.
9. **Agent code:** the urgent tradie comes from maintenance contacts; leases come from `agent_current_lease` and `loadLeaseFromStorage`; do not reintroduce `lease-documents`, `LEASE_FILE` or `urgent_tradie` contacts.
10. Anything that talks to a real provider must go through `assertLiveChannelsAllowed()`.

## 9. Run it locally

Requires Node.js 22 and Docker. Synthetic data only.

```sh
git checkout integration/consolidated-platform
npm ci
npm run db:start          # local Supabase: all 13 migrations + empty T35 learning property
npm run local:bootstrap   # .env.local + synthetic founder accounts
npm run build && npm start
```

Sign in at http://localhost:3000 as `founder-a@example.test` (or `founder-b@example.test`); the one-time code is in the local mail viewer at http://127.0.0.1:54324. To try lease intake: open a property, Documents, upload a **made-up** lease (.txt, .md or .pdf), then run the worker in another terminal with a model key, or use the fake model through the tests:

```sh
npm run lease:worker      # needs SUPABASE_SECRET_KEY (from `npx supabase status`) and ANTHROPIC_API_KEY in .env.sms
```

Agents (dry run, fake providers): `npm run agents:setup` (synthetic workspace), add maintenance contacts with `npm run contacts:maintenance`, then `npm run agents:try`. `npm run sms:test-line` refuses to start with live settings in this build.

If you already have a local database from the PR branches, run `npm run db:reset` (the consolidation migration stops on a `founder_test` workspace by design). Your existing `~/Desktop/ai-pm-onboarding` copy is unaffected until you pull.
