# Database: schema, authorization and migrations

Source of truth: `supabase/migrations/` (13 migrations, `20261203044849`–`20261204010000`; schema contract version `2026-12-04.consolidated`; the first seven are released to hosted staging and immutable, see [consolidation.md](consolidation.md)). `20261203220000`/`20261203220100` add the agent records and agent commands, described in [../channels/agent-data.md](../channels/agent-data.md); `20261203233000` adds the maintenance contacts directory, described in [../channels/maintenance-contacts.md](../channels/maintenance-contacts.md); the newest adds maintenance photos and dispatch, described in [../channels/maintenance-dispatch.md](../channels/maintenance-dispatch.md). This page describes them. If it disagrees with the SQL, the SQL is right and this page is a bug.

**Phase 2** adds six forward-only migrations (`20261205000000`–`20261205050000`, schema `2026-12-05.pilot-controls`): tenancy lifecycle, records and finance, operations and approvals, review fixes, room rights plus the model budget, and pilot controls (editors approve, budget ceiling, payment date bounds). They are listed in [phase-2.md](phase-2.md) §3.

## Schemas

| Schema | Exposed by the Data API | Contents |
|---|---|---|
| `public` | Yes (the only exposed schema) | RLS-protected tables readable by members; `activity_events` view (security_invoker); SECURITY INVOKER command wrappers |
| `private` | No | SECURITY DEFINER command implementations, RLS helpers, `domain_events`, `outbox`, `event_consumers`, `command_idempotency` |
| `auth`, `storage` | Supabase-managed | `auth.users` is the identity source. It is never used as a directory: members see each other's `display_name` only |

## Tables (M0/M1)

| Table | Scope | Mutable? | Notes |
|---|---|---|---|
| `workspaces` | root | via admin operation | declared `data_classification` limited to `synthetic`/`deidentified` (a label, not content inspection) |
| `workspace_memberships` | workspace | via commands | `owner`/`admin`/`editor`/`viewer`; `invited`/`active`/`revoked`; unique per workspace and user |
| `properties` | workspace | versioned | jurisdiction (ISO 3166-2) and currency fixed after creation; IANA time zone checked; `usage_mode` must be `learning_only` and `external_actions_enabled` must be false (release gates) |
| `authority_versions` | property | append-only | version 1 is created with each property: `learning_only`, unverified, `permitted_actions` must be empty (release gate). The current version is the one no other version supersedes |
| `parties` | workspace | versioned | display name and kind only; no contact details |
| `property_parties` | property | versioned | dated role (landlord, agency, contractor…); never grants authority |
| `spaces` | property | versioned | tree within one property; cycle and 12-level depth checks; sibling labels unique among active spaces; an active space needs an active parent; a space with active children or active assets cannot be archived; `access_class` is descriptive only |
| `assets` | property | versioned | optional `space_id` in the same property (null means not recorded); an active asset can only be in an active space |
| `audit_events` | workspace (+property) | append-only | references and enumerations only (`safe_metadata` ≤ 4 KB); readable by members |
| `private.domain_events` | workspace (+property) | append-only | envelope v1; unique `(workspace_id, event_type, idempotency_key)` |
| `private.outbox` | — | worker-managed | one row per event and enabled consumer; SKIP LOCKED leasing; dead-letter after max attempts |
| `private.event_consumers` | — | migration-managed | `internal.event_log` (enabled, no effects); `integrations.channels` (disabled; cannot be enabled while it has external effects) |
| `private.command_idempotency` | workspace+actor | — | replay of create commands; a different request under the same key is rejected |

### Conventions

- UUID `id`. Every workspace-owned row has `UNIQUE (workspace_id, id)`; every property-owned row also has `UNIQUE (workspace_id, property_id, id)`. References use **composite foreign keys**, so cross-workspace and cross-property references are impossible even for the database owner (pgTAP `04_integrity`).
- `id`, `workspace_id`, `property_id`, `created_at` and `created_by` are immutable (trigger). Mutable aggregates carry `version` (starts at 1, +1 per change), `updated_at` and `updated_by`.
- Timestamps are `timestamptz` (UTC). Local contractual dates are `date`. Money (from M5) is integer minor units plus ISO currency.
- Free text is trimmed, length-bounded and free of control characters (check constraints). Unknown values stay null.
- No hard deletes: records are archived or retired, and history lives in the audit trail.

## Authorization model

| Role | Read | Records | Authority versions | Memberships |
|---|---|---|---|---|
| `viewer` | ✓ | — | — | — |
| `editor` | ✓ | ✓ | — | — |
| `admin` | ✓ | ✓ | ✓ | change roles and revoke, except owners; cannot grant `owner` |
| `owner` | ✓ | ✓ | ✓ | all, except changing their own membership; the last active owner cannot be removed |

- **Reads**: `authenticated` has `SELECT` on `public` tables only. Every policy is `workspace_id = any ((select private.my_workspace_ids())::uuid[])`, which is evaluated once per statement and checks *active* membership in an *active* workspace at query time. Revocation takes effect on the next request. `anon` and `service_role` have no table privileges.
- **Writes**: `authenticated` has no `INSERT`, `UPDATE` or `DELETE` anywhere. Each write is a `public.<command>` wrapper (SECURITY INVOKER, empty `search_path`) that calls `private.cmd_<command>`. That implementation is SECURITY DEFINER, owned by the no-login, no-BYPASSRLS role `property_os_command_owner`, and has an empty `search_path` and fully qualified names. Each implementation:
  1. takes the actor from the verified JWT (`private.request_user_id()`, which mirrors `auth.uid()`). No command accepts an actor argument.
  2. resolves the target's workspace from the database and checks membership and role. A non-member gets **404**, so existence never leaks. An insufficient role gets **403**.
  3. checks the expected version atomically (`UPDATE … WHERE id = $1 AND version = $2`). A stale version is **409** with `current_version`.
  4. writes the change, `audit_events`, `private.domain_events` and `private.outbox` in the same transaction (`private.record_change`).
- **Admin operations** (`admin_create_workspace`, `admin_grant_membership`, `admin_revoke_membership`) can be executed only by `service_role`, that is, with the secret key from `scripts/admin.ts`, or by the database owner directly. They audit as `admin_operation`.
- **Worker**: `property_os_worker` (no login, no members) may only call `claim_outbox`, `complete_outbox` and `fail_outbox`. No worker runs in M1.

## Aggregate invariants under concurrency

Per-record optimistic versions protect single records. Three invariants span records, and each has a single database-level enforcement point that serialises the conflicting operations:

| Invariant | Enforced by | Serialised with |
|---|---|---|
| A workspace that has an active owner always keeps at least one | trigger `workspace_memberships_keep_an_owner` (all paths: commands, admin operations, direct SQL, auth-user deletion) | row lock on the workspace |
| No cycles or over-deep trees; no active space under an archived parent; no active asset in an archived space; no archival of a space with active children or assets | triggers `spaces_check_tree` and `assets_check_space` | the existing per-property advisory lock (`private.lock_space_tree`) |
| No child write commits "after" its property's archival | `private.authorize_property` takes `FOR SHARE` on the property row (after authorisation) | the archival `UPDATE` of the property row |

`tests/security/concurrency.test.ts` runs each race with two real transactions in both orders and checks the committed state. Six of those scenarios failed before these fixes; the cycle and duplicate-label races were already safe.

### Owner recovery

There is no bypass switch for the owner invariant. To replace an owner who has left, lost access or been compromised, an infrastructure administrator first grants a replacement owner, then removes the old one, both with the admin CLI (see [staging.md](staging.md) "Owner recovery"). Deleting the last owner's auth account is refused until a replacement exists.

## Readiness probe

`public.platform_readiness()` is SECURITY INVOKER, reads no table and returns `{"status":"ok","schema_version":"…"}`. It is the only function `anon` may execute; `/api/v1/ready` calls it with the publishable key. Released migrations are never edited (`supabase/released-migrations.json` holds their SHA-256), so historical versions stay in historical migrations (`20261203044859` reports `2026-12-03.m1`). Each new migration re-creates the probe (`create or replace`) with a new, unique version, and the newest must report `EXPECTED_SCHEMA_VERSION` in `src/lib/readiness.ts`; a database that stopped part-way reports an older version and readiness says `schema: mismatch`. `npm run db:check-migrations` enforces this statically and `npm run db:check-upgrade` proves fresh install, an incomplete sequence and the upgrade from the released M1 state (CI runs both).

## Commands

| Wrapper | Min role | Versioned | Idempotency key | Event(s) |
|---|---|---|---|---|
| `create_property` | editor | — | ✓ | `property.created`, `authority.recorded` |
| `update_property` | editor | ✓ | — | `property.updated` / `property.archived` |
| `record_authority_version` | admin | ✓ (current `version_no`) | — | `authority.recorded` |
| `create_party` / `update_party` | editor | — / ✓ | ✓ / — | `party.created` / `party.updated` |
| `link_property_party` / `update_property_party` | editor | — / ✓ | ✓ / — | `property_party.linked` / `.updated` / `.ended` |
| `create_space` / `update_space` | editor | — / ✓ | ✓ / — | `space.created` / `space.updated` / `space.archived` |
| `create_asset` / `update_asset` | editor | — / ✓ | ✓ / — | `asset.created` / `asset.updated` / `asset.moved` / `asset.retired` |
| `change_membership_role` / `revoke_membership` | admin | ✓ | — | `membership.role_changed` / `membership.revoked` |

Update commands take **every** mutable field (full replacement). The HTTP API offers PATCH semantics by merging onto the current row, but only when the client's `expectedVersion` matches.

## Error contract

Commands raise SQLSTATE `PTnnn`, which PostgREST turns into HTTP `nnn`. The message is a stable code and the detail is JSON with allowlisted keys (`field`, `entity`, `current_version`, `required_role`, `max_depth`). The Next.js API maps the same codes (`src/modules/governance/errors.ts`) and adds a `correlationId`.

| Status | Codes |
|---|---|
| 401 | `unauthenticated` |
| 403 | `forbidden`, `cannot_change_own_membership`, `owner_role_requires_owner`, `admin_operation_required`, `cross_origin_request` (API) |
| 404 | `not_found` (also for resources in other workspaces) |
| 409 | `version_conflict`, `duplicate`, `space_has_active_children`, `space_has_active_assets`, `property_archived`, `last_owner`, `membership_not_active`, `request_in_progress`, `append_only` |
| 422 | `invalid_field`, `invalid_reference`, `required`, `invalid_timezone`, `space_cycle`, `space_tree_too_deep`, `parent_archived`, `space_archived`, `party_archived`, `expected_version_required`, `idempotency_key_reused`, `immutable_field`, `validation_failed` (API) |

## Release gates in the schema

These check constraints hold even for the database owner. Lifting any of them requires a reviewed migration and a decision record.

| Constraint | Meaning |
|---|---|
| `workspaces_data_classification_gate` | a workspace can only be *declared* `synthetic`, `deidentified` or `founder_test` (founders' own test messages and the founder-provided test lease; Liam, 2026-12-03, pending Sol for staging). The database does not and cannot inspect entered text for personal data; keeping real tenant information out is an operating rule (see [security-gates.md](security-gates.md)) |
| `properties_release_gate_usage` | every property is `learning_only` |
| `properties_release_gate_external_actions` | `external_actions_enabled` is always false |
| `authority_versions_release_gate` | no permitted actions in any authority version |
| `event_consumers_external_gate` | no outbox consumer with external effects can be enabled |

## Migrations: rules and recovery

- Additive only. Use expand/contract for changes. A destructive change needs separate review and a restore plan.
- Each migration includes its grants, RLS policies, ownership transfers and tests in the same pull request.
- **Pre-release consolidation rule.** A migration may be amended in place only while it has never been applied to any shared environment (staging or later production). As of 3 December 2026, none of the seven has been: hosted staging was independently verified as having no applied migrations and no application tables. The review fixes (owner invariant, tree and placement locking, readiness probe) were therefore folded into the original files, so staging receives one coherent baseline. Developers rebuild their local database with `npm run db:reset`.
- **From the first `supabase db push --remote` onwards, migrations are forward-only.** Never edit an applied migration; add a new one. `npx supabase migration list --remote` shows which versions are applied.
- Recovery for the M0/M1 set: before real data exists on staging, recovery is a forward-fix migration or, with both founders' approval, restoring the empty pre-migration snapshot. Rolling back the application does not roll back the database.

## Tests

`supabase/tests/database/` has 6 pgTAP files and 141 assertions:

- grants and definer hygiene;
- isolation as each role;
- the command contract, including idempotency, concurrency and atomicity;
- integrity: composite keys, tree rules, immutability and gates;
- memberships and the outbox;
- the last-owner invariant on every path.

`tests/security/data-api.test.ts` (17) repeats the critical checks through real PostgREST with real sessions, and `tests/security/concurrency.test.ts` (10) runs the races described above.
