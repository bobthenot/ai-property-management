# Property OS — Connected platform infrastructure contract

**Status:** Proposed engineering baseline for founder review • 2 December 2026

**Reviewed repository:** `bobthenot/ai-property-management`, main `b7fdf5a944a906b75097671cd307cef49f76b5ee`. PR #7 merged; PRs #3–6 open. Supabase `property-os-staging`, `taynlgpwgxxmmjjkzwhh`, Sydney (`ap-southeast-2`), PostgreSQL 17, healthy; public schema contains no application tables. Vercel has a personal Hobby workspace and no linked projects. No schema or deployment changes were made during this review.

## 1. Decisions and boundaries

- One TypeScript modular monolith, Next.js App Router, PostgreSQL/Supabase, hosted on Vercel. Preserve existing five domain modules (`records`, `oversight`, `cases`, `governance`, `money`) and shared `intelligence`, `integrations`, `workflows`, `ui`.
- One canonical relational database per environment, not per landlord. Each workspace is an authorization boundary, not a property, household or physical building. An application user is not automatically a landlord or tenant. Infrastructure administrators and application workspace members are distinct roles.
- Replace the proposed single rentable unit assumption in architecture.md §5 with multiple independently occupiable spaces per property. Record this as an explicit proposed amendment to ADR-0009/0011; update §5 and diagrams after founder acceptance. Do not ratify unrelated proposed ADRs by editing them.
- Sydney staging is synthetic/de-identified only. T35 is a Madrid learning property (EUR, Europe/Madrid), not a Spanish operational launch. No Spanish real personal records, automated charges, external messages, legal rules or actual dispatch. NSW remains the commercial market. Real-data rollout requires privacy/transfer review, authorization and production security gates.
- Do not introduce Prisma or another parallel schema owner; SQL migrations are canonical. Use generated Supabase TS types, Zod input schemas and small domain services. Pin tested dependencies/CLI and commit lockfile. Keep prototype/digital-property intact.
- No automatic activation of agents. Reads and typed proposals only; no direct provider-to-database writes or model access to credentials. LiveKit is future transport, not a second platform.

## 2. Physical database layout

Use `public` for deliberately exposed, RLS-protected application read tables; use unexposed `private` for internal privileged helpers, inbound dedup, outbox/jobs and operational secrets references. Confirm actual Data API exposed-schema settings and explicitly revoke default grants; never assume newly created tables are private. Managed `auth` and `storage` schemas remain Supabase-managed. `auth.users` is identity source, never a public directory. No real PII in fixtures, event payloads, URLs or logs.

Every workspace-owned row has `workspace_id NOT NULL`, UUID `id` (unless a join table uses a composite PK), and `UNIQUE(workspace_id,id)`; every property-owned row also has `property_id NOT NULL` and `UNIQUE(workspace_id,property_id,id)`. Composite foreign keys enforce both scope dimensions on references to property-owned rows. Workspace-level references use `(workspace_id,id)`. Workspace is root exception, membership joins `auth.users`. Add FK indexes, scoped lookup indexes, checks, UTC timestamptz timestamps and actor references. Mutable aggregates use integer `version` starting at 1. Local contractual dates are SQL `date` or date ranges, not UTC-midnight conversions. Monetary values use integer minor units + ISO currency, never floats. Scope fields and created_by are immutable through normal commands.

### P0-A — Identity and digital property (implement first)

| Table | Required domain columns beyond common scope/identity/time/version | Critical rules |
|---|---|---|
| workspaces | name, status | root UUID; no public signup creates memberships |
| workspace_memberships | workspace_id, user_id, role, status, joined_at | unique workspace/user; owner/editor/viewer; active membership checked at request time; admin-only invitation/revocation; founders are editors or owners by explicit assignment |
| properties | label, jurisdiction_code, timezone, currency, management_mode, status, learning_only | T35 seed label only, ES-MD, EUR, Europe/Madrid; non-NSW learning-only; no external action flag enabled |
| parties | kind (person/organization), display_label, status | workspace-scoped; no automatic auth account; contact PII deferred |
| property_parties | party_id, role, effective_from, effective_to | property ownership/authorized contacts; dated relationship; T35 landlord placeholder only if clearly fictional |
| spaces | parent_space_id nullable, label, kind, access_class, status, sort_order | tree within same property; cycle/self-parent prevention; bedroom/bathroom/kitchen/common/other; private/shared/service/unassigned; access_class is descriptive, not permission |
| assets | space_id nullable, label, category, condition, status | same-property FK; null location explicitly unknown; no guessed inventory |
| authority_versions | version_no, mode, effective_from, effective_to, evidence ref (added in P0-B), status | append-only versions; no active operational mandate for T35 |
| audit_events | actor_user_id nullable for explicit system actor, actor_kind, event_type, entity_type, entity_id, entity_version, correlation_id, occurred_at, safe_metadata | append-only to app users; no raw docs, contacts or transcripts; writes with command transaction |
| private.domain_events | event_type, schema_version, aggregate_type/id/version, correlation_id, causation_id, idempotency_key, minimal payload, occurred_at | unique dedupe scope; immutable records; event references only |
| private.outbox | event_id, consumer_key, status, available_at, attempts, lease_until, last_error_code | unique event/consumer; transactional with domain mutation, no external consumers enabled |

### P0-B — Occupancy, documents and verified facts

| Table | Required domain columns | Critical rules |
|---|---|---|
| tenancies | label, status, start_on, end_on | one agreement aggregate, may include multiple people/spaces; separate from property |
| tenancy_participants | tenancy_id, party_id, role, effective_from/to | one person can have sequential tenancies; no guessed membership |
| lease_versions | tenancy_id, version_no, effective_from/to, status, source_document_id | preserve signed/verified prior versions; rent terms verified only; no overlapping active versions for same tenancy |
| tenancy_space_rights | tenancy_id, space_id, right_kind (exclusive/shared), effective_from/to, source_evidence_id, review_status | explicit rights to private rooms and shared facilities; active verified exclusive rights cannot overlap across tenancies for same space; shared rights may overlap |
| occupancy_assignments | tenancy_participant_id, space_id, start_on, end_on, status | dates and tenancy/space consistency; assignment is not proof of fault; support joint occupancy; overlapping assignments handled according to agreed space capacity, not blanket one person per room |
| documents | original_name, media_type, byte_size, sha256, object_key, source_kind, ingestion_state, created_by | immutable bytes; unique property-scoped hash for finalized originals; private object key; upload lifecycle below |
| document_links | document_id plus explicit target columns (space/asset/tenancy/lease_version/party as appropriate), link_kind | exactly one target or property root; same scope composite FK; one document may support many objects |
| evidence | document_id, locator_kind, page_number or text offset, excerpt, source_hash, extraction_version | immutable provenance tied to original bytes; no fabricated excerpt or OCR confidence = verified |
| fact_proposals | field_key, subject columns, value_json, value_type, effective_from/to, status, proposed_by/actor_kind, extraction_run_id optional, expected_current_fact_id | subject is property root or exactly one explicit FK (space/asset/lease_version/tenancy/party); typed field registry and DB checks; draft is not fact |
| fact_proposal_evidence | proposal_id, evidence_id | at least one evidence row before confirmation; same property scope |
| verified_facts | proposal_id, subject identity, field_key, typed value snapshot, effective_from/to, verified_by, verified_at, supersedes_id, status | create immutable verified revision, no in-place value edits; restrict lifecycle changes to controlled command; prevent conflicting overlapping effective periods per subject+field; unrelated rooms never supersede each other |
| fact_review_events | proposal_id, decision, actor_user_id, reason, prior_fact_id, verified_fact_id, occurred_at | append-only, transactional with verification; stale review returns conflict |

For property-root subject use explicit subject_kind and subject_id generated/derived from the validated FK (or property_id for root). For property-associated parties require property_parties relation or relevant tenancy participant. Avoid unconstrained polymorphic IDs. Document/fact FKs that create ordering dependencies can be added in later migration. Unknown data remains null/unrecorded, not zero or invented. Field registry includes entity kinds, value type, units, validation, sensitivity and review requirement; keep initially versioned in code plus checked SQL command rules, not arbitrary customer JSON schema.

### P1-A — Maintenance and expenses (after secure records)

| Table | Required domain columns | Critical rules |
|---|---|---|
| cases | case_kind, title, priority, operational_status, reported_at, resolution_evidence_id nullable | operational state independent of financial state; safety flags deterministic; no live response promise |
| case_spaces / case_assets | case_id, space_id / asset_id | many-to-many, same property |
| case_impacts | case_id, tenancy_participant_id, affected_space_id, impact_kind, assessed_at, evidence/ref, status | snapshot affected occupants as of incident, not liability; include unknown impact state |
| work_orders | case_id, scope, status, planned_at, completed_at, verification_evidence_id | internal records only; no dispatch; completion confirmed separately |
| expenses | case_id, amount_minor, currency, incurred_on, payee_party_id nullable, source_evidence_id, status | expense not charge; actual vs estimate separate |
| responsibility_assessments | case_id, candidate_party_id nullable, status, rationale, reviewed_by/at | unknown/disputed/not_supported/supported_for_review; no inferred fault from occupancy; no automatic financial effect |
| responsibility_evidence | assessment_id, evidence_id | same property; provenance |
| charge_proposals | expense_id, assessment_id, candidate_party_id, amount_minor, currency, justification_ref, status | draft-only in learning environment; never posts tenant ledger; controlled review later, allocation bounds transactionally checked |

Defer actual rent charges, payment allocations, legal obligations, notices, executor and generalized deployment intelligence tables until respective milestones. Preserve existing ADR action/approval semantics. No payment provider or live executor implementation now.

## 3. Authorization and command design

- Supabase Auth: invite-only, separate founder accounts; confirm verified identity server-side using official SSR patterns, no trusting browser session objects. For synthetic staging only, verified email OTP is a proposed temporary exception to passkey ADR; validate invite/account email, rate-limit, configure redirect allowlist, require infrastructure-account MFA. Passkeys/step-up remain a pre-real-data/consequential-action gate. No open self-registration to a workspace; memberships assigned through named admin/bootstrap operation, not user metadata.
- RLS enabled on every exposed table, plus private tables as defense in depth. `anon` receives no property grants. `authenticated` reads only rows with active membership, appropriate role and property scope; no blanket grants to authenticated. Members may not change membership or authority by raw API. No tenant auth in this release.
- Preserve architecture's API-only consequential writes: user JWT propagated to request-scoped Supabase client; browser gets publishable key only. Revoke generic table INSERT/UPDATE/DELETE from authenticated for canonical records. Each allowed write is a narrowly scoped transactional database command invoked by Next.js API/server service. Exposed `public` RPC wrappers are SECURITY INVOKER, calling specific `private` helpers only when elevated access is necessary. Private helpers must have pinned empty search_path, fully qualified objects, explicit grants and `auth.uid()` active membership/role/scope checks, no arbitrary SQL or caller-supplied actor. Revoke PUBLIC execute; grant only required roles; use dedicated least-privilege no-login function owner where feasible, no blanket service role. Every directly callable RPC enforces the same invariants; assume callers bypass Next.js and invoke RPC directly. Never use SECURITY DEFINER just to silence an RLS error. Test both direct Data API and wrapper paths. If this design cannot be proved in local spike, stop and review alternatives before remote migration.
- Read services use request user token; no service-role key in normal web runtime. Admin/worker credentials separate, server-only, narrowly scoped where possible. Worker claims via dedicated command, not unrestricted access. Revoke removed members immediately at policy level; no long-lived membership claims. Private views must use security_invoker when exposed. No client caching shared across users.
- All edits take expected_version or expected_current_fact_id. Compare and update atomically, increment, write audit and event/outbox in same transaction. HTTP 409 for stale state with current version; no last writer wins. Database uniqueness/constraints enforce race safety, not frontend checks.
- Initial sync: refetch on save, navigation, focus and a short polling interval (e.g. 10s when visible). Poll safe list/detail projections with version stamps. Add realtime later if needed; authorize private channels or RLS-protected safe change notices, never broadcast raw docs or personal rows. Realtime is a hint; database remains truth. No shared localStorage as canonical state.

## 4. Storage and ingestion

Bucket `property-documents`, private, no public listing; object path `workspace_uuid/property_uuid/document_uuid/original` (not user filename). Metadata in DB. For synthetic staging initial max 10 MB, reviewed allowlist PDF/text/JPEG/PNG, MIME sniffing, no HTML/SVG active content, attachments served as download. Direct signed upload or user-scoped storage policy must bind exact pending record, workspace/property and uploader; short expiry, no overwrite. No generic unrestricted upload or arbitrary key signing.

Lifecycle: reserve pending document with authorized command -> upload to unique key -> finalize server-controlled verification (size, MIME, SHA-256, object identity) -> mark quarantined/ready only under applicable scan policy -> audit + outbox -> manual evidence review. Handle interrupted upload, concurrent duplicate finalize, orphan cleanup/retry, rejected/quarantined files; idempotent finalize; dedup per property; do not mark ready on upload alone. Storage and SQL are not atomic: use explicit lifecycle/reconciliation. Real-file malware scanning and tested retention/deletion required before real records. No automatic parsing in initial milestone; future extraction runs through job queue, untrusted contents never become instructions. Authorize original download each time, short-lived scoped signed URL or server response; never allow public bucket or arbitrary path.

## 5. Vercel topology and release workflow

| Environment | Git / app target | Database and storage | Release conditions |
|---|---|---|---|
| Local | feature branch, Next dev | local Supabase via CLI/Docker, synthetic seeds | independent founder development |
| PR preview | branch preview URL, protected | isolated disposable synthetic environment OR explicit fixture-only mode with no remote writes; no staging/production secrets | build + tests, no operational channels |
| Shared staging | separate Vercel project `property-os-staging`, main as its production branch | existing Sydney Supabase ref `taynlgpwgxxmmjjkzwhh` | reviewed release, explicit migration step, authenticated founders only |
| Customer production | separate future Vercel project `property-os-production` | separate future Supabase project, keys, buckets, provider accounts | not provisioned; privacy/legal/security/backup and operational gates |

Vercel's "Production" environment within the staging project means the stable staging URL, NOT customer production. Choose a shared commercial-use-compatible team with spending approval; currently only Hobby exists. No commercial deployment to Hobby. Configure framework Next.js, repo root `.`, pinned Node supported by selected dependencies, lockfile install and `npm run build`, server function region `syd1` (Sydney); global CDN for static assets only. Initial app routes use Node runtime and dynamic private data, `no-store`/private caching, no shared CDN cache for authenticated responses. Exact auth callback/site URL set after deployment; preview callbacks must be isolated. Custom domain later; use verified assigned Vercel hostname.

Do not run durable always-on workers, SMS dev server, long model jobs or polling loops inside Vercel request handlers. P0 no asynchronous external consumer required. Record events/outbox now. Later run bounded drain invocations or a separate long-lived worker in Sydney after queue spike and approval; claim leases with SKIP LOCKED, bounded retries, dedupe and dead-letter/unknown reconciliation. Never assume Vercel cron plan/frequency/runtime without verifying; no cron required for P0.

### Environment variables (names only)

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: environment-specific, safe publishable key; staging URL https://taynlgpwgxxmmjjkzwhh.supabase.co.
- `APP_ENV`, `APP_BASE_URL`: server-validated; `APP_ENV=staging` on stable founder environment. Server refuses wrong project ref or non-learning data mode where applicable.
- No service-role key in normal app; if a future admin/worker credential is required, configure separately as server-only secret, not NEXT_PUBLIC or shared preview env.
- No model keys, Telnyx credentials, live sends, payments or executor variables needed for P0. Server-side feature gates fail closed; UI flags are not authorization.
- Keep `.env.example` names only; ignore `.env.local`, `.vercel`, local SQLite/data, downloaded docs and local Supabase artifacts; allow example config explicitly. Use dashboards/secret manager; never paste secrets to agent chat or commit them. Scope CI credentials to reviewed deploy jobs only.

### Deployment procedure

1. Both founders approve schema/API contract and migration PR; protect main and restrict deployment permissions. Repository should become private before confidential work; never commit records even in private repo.
2. Pin CLI versions; run local reset + migrations + seed + generated types + SQL/RLS checks + lint/typecheck/unit/browser tests + production build. CI uses synthetic data and no hosted credentials.
3. Review migration SQL and dry-run against explicitly linked staging ref. Apply additive reviewed migrations in order (one authorized migration runner; never auto-apply per preview/build). Verify migration ledger, schema, grants, RLS, storage, seed; run advisors. No ad hoc dashboard DDL as source of truth. Use expand/contract for later changes; destructive changes need separate review and restore plan.
4. Import GitHub repo to approved Vercel team/project; set staging-specific stable env vars only. Preview deployments isolated/protected; don't connect live staging writes to arbitrary branches. Use pre-release smoke verification or deployment checks; do not expose property data until authorization tests pass. Stable staging deploy after migration compatibility checks; no migrations in build command.
5. Test anonymous access denied; two founders can log in separately, edit T35, see changes; outsider cannot access IDs/documents/RPC; stale edits produce conflict. Check logs for secrets/PII and errors. Rollback application to known compatible deployment; DB changes forward-fix/restore by approved plan, not blind reversal. Retain commit+schema version in release notes.

## 6. Application and repository contract

```
src/app/                    # App Router pages, route handlers, auth callback
src/modules/records/        # workspaces, property, spaces, assets, tenancy, docs/facts
src/modules/cases/          # maintenance and impact
src/modules/money/          # expenses and draft allocations
src/modules/governance/     # authorization, audit, proposal contracts
src/modules/oversight/      # later agency statement oversight
src/intelligence/          # provider-neutral gateway, read-only tools
src/integrations/           # Liam's adapters, fake providers
src/workflows/              # event schemas and job interfaces
src/lib/supabase/           # SSR/request clients and generated types
src/ui/                     # shared interface components
supabase/                   # CLI config, versioned migrations, synthetic seed, SQL tests
tests/                     # unit, integration, e2e, security, fixtures
.github/workflows/          # existing prototype CI retained; add application CI
```

Use `supabase/migrations` as single schema source (explicit amendment to existing `db/` proposal; no duplicate migration directories). Generate migrations using pinned CLI `migration new`; check CLI version/help (v3 defaults local and changed config format). Use existing root `src` conventions to integrate Liam, avoid `apps/web` monorepo unless founders approve. Preserve his separate branches and reconcile package/lockfile on future integration PR. No direct cross-module table access except reviewed database invariants and domain service calls.

Routes: `/login`, `/workspaces`, `/w/[workspaceId]/properties`, `/w/[workspaceId]/properties/[propertyId]` with tabs `spaces`, `assets`, `occupancy`, `documents`, `review`, `activity`, later `maintenance`, `finances`. Scope route IDs via membership; UI cannot grant authority. Inactive tabs labeled unavailable. Start portfolio, overview, rooms/assets, documents/review, activity. No fabricated occupancy figures.

### Versioned API contract for Liam (design now; activate sandbox integration later)

`GET /api/v1/workspaces/:wid/properties/:pid/context` scoped verified projection; `GET .../spaces/:sid`; `GET .../occupancy?asOf=...` authorized; `POST /api/v1/inbound-events` normalized provider envelope via named server identity (not anonymous or unrestricted service role); `POST .../maintenance-proposals` typed internal proposal; `GET .../cases/:cid`; `POST .../delivery-events` internal adapter event (does not resolve repair). First commit schemas and fake fixtures, not live endpoints without auth. Human commands: create/update property/space/asset, reserve/finalize document, propose/review fact with expected version. Responses: 401 unauthenticated, 403/404 unauthorized without existence leakage, 409 stale, 422 invalid; stable error codes, correlation ID, no sensitive text. Idempotency key for retried commands; scope, actor, endpoint and request hash prevent mismatched replay.

Provider envelope version 1: provider, providerAccountId, channel, providerMessageId, receivedAt, rawEvidenceRef, senderHandleRef, recipientHandleRef, signatureResult, correlationId. Validate signature server-side, persist inbound+outbox before ACK; quarantine unresolved identity; no PII in event payloads; store private evidence separately. Adapter cannot choose workspace from number alone. Domain event v1: id, type, schemaVersion, workspaceId, propertyId where applicable, aggregateType, aggregateId, aggregateVersion, occurredAt, actorKind/actorId, correlationId, causationId, idempotencyKey, minimal payload. Reuse architecture.md event names. Add `space.created`, `space.updated`, `asset.created`, `document.received`, `fact.verified`, `case.opened` etc. Event consumer dedup, replay, safe retries. No live tenant messages, telephony, dispatch, or external charges.

## 7. Migration and delivery milestones

| Increment | Migration / code focus | Acceptance |
|---|---|---|
| M0 | app shell, local CLI, CI, auth and root identity | fresh reset works; invite-only; anon denied; A/B membership isolation |
| M1 | properties, parties, spaces, assets, authority, audit, events/outbox | T35 empty fixture; one property; nested spaces, shared classification, no cycles/cross-scope; two users; 409 stale edits; audit+event atomic |
| M2 | tenancies, lease versions, rights, occupancy | synthetic exclusive bedroom + shared kitchen; historical tenancy records; overlap constraints; no invented inventory |
| M3 | docs, private storage lifecycle, evidence, fact proposals/reviews | private download, hash dedupe, failed finalize/orphan handling; cross-scope denial; evidence+version review; independent facts per room/lease |
| M4 | shared staging release | approved team + stable URL; two founder accounts; staging/preview isolation; CI and live synthetic smoke; no external sends |
| M5 | cases, impact, expenses, responsibility drafts; Liam fake adapter slice | shared kitchen impacts appropriate occupants, private bathroom only relevant occupants; repair can complete while liability unresolved; duplicate event safe; no live actions |
| M6 | extraction jobs, model gateway, structured field registry refinements | synthetic evaluation; source grounding, fail/retry, no automatic verification; no direct model DB writes |

M0/M1 should be the first small PR, not the whole system. Prioritize M3 before expanding finance; M2 may be staged alongside document work. Deploy a minimal secure M1 staging shell if it passes gates, then add M2/M3 incrementally. Do not make all future tables prerequisites for the first shared release. Discovery runs concurrently.

## 8. Required tests and evidence

- Local reset/migrate twice via clean databases; generated types match schema; explicit table grants + RLS checked; security advisors reviewed. SQL tests run as anon, authorized founder, outsider, viewer, revoked member; include direct RPC and forged actor/scope.
- Composite FK tests cross workspace AND cross property within same workspace; tree cycle; occupancy/right overlap, date/currency/minor-unit validation; stale version and concurrent fact review; transaction rollback means no orphan event/audit.
- Storage: forged object key, unauthorized upload/download, overwrite, duplicate, interrupted finalize, wrong MIME, large file, expired link. No original content in logs.
- Two browser contexts, same workspace and separate accounts: add room, see after refresh/poll; concurrent same-version edit rejects one; unrelated changes succeed. Outsider and unauthenticated denied, including URL ID guessing and direct API. Revoke membership and repeat.
- Vercel production build and local browser smoke; verify deployment target, region/env, no staging env in unrelated previews; authenticated pages not shared-cached; actual stable URL only after deployment. Report test commands and counts, failures, untested behavior, actual migration versions and commit SHA. No fabricated claims.
- T35 synthetic scenario: one property, fictional bedroom A/B, shared kitchen, private bathroom A, two fictional occupants with distinct tenancy rights. Shared kitchen case impacts both with unknown responsibility; private bathroom case impacts A only; repairing either does not automatically charge anyone. Fixtures illustrative, not actual T35 inventory.

## 9. Founder decisions still required

Approve co-living amendment to canonical architecture, temporary staging auth exception and roles, Vercel commercial team/spend, actual deployment release, privacy and international data transfer review before any real T35 records. Decide long-running worker after bounded queue spike. Preserve all current live-communications and NSW gates. Invite Liam separately to infrastructure as appropriate and to application workspace; never share credentials.

## 10. Claude Code execution instructions

Read this contract before the broader implementation prompt. Treat it as the proposed implementation baseline, not permission to ratify ADRs or activate real actions. Create or inspect `foundation/connected-platform`; work from latest main; record architecture amendment in proposed ADR/index; implement M0/M1 in a reviewable PR. Use local Supabase first, commit migration files and tests, and only then apply reviewed migrations to exact staging ref through one authorized runner. Stop and report contradictions rather than independently changing domain IDs, auth model, environment topology or event contracts. No duplicate database/project, paid plan, direct main commit, arbitrary preview access, or modifications to Liam's branches. If no shared Vercel team exists, produce verified local build and exact deployment blocker, not a Hobby commercial deployment. Report implementation/test/deployment separately.

## References checked (2 December 2026)

- Supabase SSR Auth: https://supabase.com/docs/guides/auth/server-side/creating-a-client
- Supabase security: https://supabase.com/docs/guides/security/product-security
- Supabase RLS: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase storage access control: https://supabase.com/docs/guides/storage/security/access-control
- Supabase changelog (CLI v3 local defaults/config changes): https://supabase.com/changelog.md
- Vercel environments: https://vercel.com/docs/deployments/environments
- Vercel regions: https://vercel.com/docs/regions
- Vercel environment variables: https://vercel.com/docs/environment-variables
