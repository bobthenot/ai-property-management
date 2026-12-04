-- Consolidation guarantees (20261204010000_consolidated_platform.sql).
begin;
\ir _helpers.psql

select plan(14);

-- Readiness reports the consolidated schema version.
select isnt(public.platform_readiness() ->> 'schema_version', '2026-12-03.m1', 'readiness reports a post-consolidation schema (the exact version is checked by db:check-migrations)');

-- 1. Synthetic-only boundary: founder_test is refused.
select throws_ok(
  $$ insert into public.workspaces (name, slug, data_classification) values ('No', 'no-founder-test', 'founder_test') $$,
  '23514', null, 'a founder_test workspace cannot be created');
select throws_ok(
  $$ select public.admin_create_workspace('No', 'no-founder-test-2', 'founder_test') $$,
  null, null, 'the admin operation cannot create a founder_test workspace either');

-- 2. One lease file path.
select hasnt_function('public', 'agent_record_lease_version', 'the CLI lease-version writer is gone');
select hasnt_column('public', 'lease_versions', 'source_object_key', 'lease versions keep no object key of their own');
select is((select count(*)::int from storage.buckets where id = 'lease-documents'), 0, 'the lease-documents bucket is gone');
select ok((select convalidated = false from pg_constraint where conname = 'lease_versions_source_document_required'),
  'new lease versions must cite a document (NOT VALID only for legacy local rows)');

-- 3. One contractor directory.
select ok(not exists (select 1 from public.channel_contacts where role = 'urgent_tradie' and status = 'active'),
  'no active urgent_tradie channel contact exists');
select ok(pg_get_constraintdef((select oid from pg_constraint where conname = 'channel_contacts_role_check')) like '%retired%',
  'urgent_tradie survives only on retired rows');

-- 6. Raw payloads: no updates or truncation; purge is agent-only and bounded.
select ok(exists (select 1 from pg_trigger where tgname = 'message_raw_payloads_no_update'), 'raw payloads cannot be updated');
select ok(not has_function_privilege('authenticated', 'public.agent_purge_raw_payloads(integer)', 'execute'), 'members cannot purge raw payloads');
select tests.authenticate_as_service_role();
select throws_ok($$ select public.agent_purge_raw_payloads(365) $$, 'PT422', null, 'retention cannot be extended past 30 days');
reset role;

-- 7. Evidence cannot be truncated.
select throws_ok($$ truncate public.evidence cascade $$, null, null, 'evidence cannot be truncated');
select ok(exists (select 1 from pg_constraint where conname = 'message_raw_payloads_message_scope_fkey'),
  'raw payloads point at their message within the same workspace');

select * from finish();
rollback;
