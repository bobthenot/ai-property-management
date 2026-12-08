-- Structural security invariants (contract §2–3, §8). These fail loudly if a
-- future migration adds a table without RLS, grants writes to API roles, or
-- adds a SECURITY DEFINER function outside the reviewed pattern.
begin;
\ir _helpers.psql

select plan(21);

-- Every table in public and private has RLS enabled.
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'private') and c.relkind = 'r' and not c.relrowsecurity $$,
  'RLS is enabled on every table in public and private');

-- anon has no privilege on any table or view we own.
select is_empty(
  $$ select table_schema || '.' || table_name || ':' || privilege_type
     from information_schema.role_table_grants
     where table_schema in ('public', 'private') and grantee in ('anon', 'PUBLIC') $$,
  'anon and PUBLIC have no table privileges');

-- authenticated can only SELECT, and only in public.
select is_empty(
  $$ select table_schema || '.' || table_name || ':' || privilege_type
     from information_schema.role_table_grants
     where table_schema in ('public', 'private') and grantee = 'authenticated'
       and (privilege_type <> 'SELECT' or table_schema <> 'public') $$,
  'authenticated has SELECT only, and nothing in private');

-- service_role has no blanket table access.
select is_empty(
  $$ select table_schema || '.' || table_name || ':' || privilege_type
     from information_schema.role_table_grants
     where table_schema in ('public', 'private') and grantee = 'service_role' $$,
  'service_role has no table privileges');

-- Column-level grants do not sneak writes back in.
select is_empty(
  $$ select table_name || '.' || column_name || ':' || privilege_type
     from information_schema.column_privileges
     where table_schema in ('public', 'private')
       and grantee in ('anon', 'authenticated', 'service_role')
       and privilege_type <> 'SELECT' $$,
  'no column-level write grants to API roles');

-- SECURITY DEFINER only in private, owned by the command owner, with an
-- empty search_path.
select is_empty(
  $$ select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where p.prosecdef and n.nspname in ('public', 'private')
       and (n.nspname <> 'private'
         or pg_get_userbyid(p.proowner) <> 'property_os_command_owner'
         or not coalesce(p.proconfig @> array['search_path=""'], false)) $$,
  'SECURITY DEFINER functions live in private, are owned by the command owner and pin search_path');

select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and (p.prosecdef or not coalesce(p.proconfig @> array['search_path=""'], false)) $$,
  'every public function is SECURITY INVOKER with a pinned search_path');

select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'EXECUTE')
       and p.oid <> 'public.platform_readiness()'::regprocedure
       -- Applicants are not signed in: these token-gated functions are the
       -- only other way in (20261210060000_applicant_screening.sql).
       and not (n.nspname = 'public' and p.oid::regprocedure::text in (
         'applicant_vacancy(text)', 'applicant_start(text,text,text,text,text,text)', 'applicant_view(text)',
         'applicant_save_answers(text,jsonb)', 'applicant_add_person(text,text,text)',
         'applicant_reserve_document(text,text,text,text,integer,text)', 'applicant_finalize_document(text,uuid)',
         'applicant_consent(text,text,text)', 'applicant_submit(text)', 'applicant_withdraw(text)',
         'applicant_request_accommodation(text,text)')) $$,
  'anon cannot execute any public or private function except the readiness probe and the applicant functions');

select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.proname like 'admin\_%'
       and has_function_privilege('authenticated', p.oid, 'EXECUTE') $$,
  'authenticated cannot execute admin operations');

select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'private'
       and p.proname in ('record_change', 'idempotency_begin', 'idempotency_finish', 'claim_outbox',
                         'complete_outbox', 'fail_outbox', 'member_role', 'require_role', 'raise_error')
       and (has_function_privilege('authenticated', p.oid, 'EXECUTE')
         or has_function_privilege('service_role', p.oid, 'EXECUTE')) $$,
  'internal helpers (audit, events, outbox, role checks) are not callable by API roles');

select is(
  (select array_agg(p.proname order by p.proname)::text[] from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and has_function_privilege('property_os_worker', p.oid, 'EXECUTE')
      and p.proname like '%outbox%'),
  array['claim_outbox', 'complete_outbox', 'fail_outbox']::text[],
  'the reserved worker role can only claim, complete and fail outbox rows');

-- Roles
select ok(
  (select not rolcanlogin and not rolbypassrls and not rolsuper and not rolcreaterole and not rolcreatedb
     from pg_roles where rolname = 'property_os_command_owner'),
  'command owner cannot log in, bypass RLS or create objects globally');
select ok(
  not has_schema_privilege('property_os_command_owner', 'private', 'CREATE'),
  'command owner has no CREATE on private after migrations');
select ok(
  not has_schema_privilege('authenticated', 'private', 'CREATE')
  and not has_schema_privilege('anon', 'private', 'USAGE'),
  'anon has no usage on private; authenticated cannot create there');

-- Views
select ok(
  (select coalesce(c.reloptions @> array['security_invoker=true'], false)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'activity_events'),
  'activity_events is security_invoker');

-- Release gates exist as constraints.
select has_check('public', 'properties', 'properties have check constraints');
select ok(
  (select count(*) = 4 from pg_constraint where conname in (
     'properties_release_gate_usage', 'properties_release_gate_external_actions',
     'authority_versions_release_gate', 'workspaces_data_classification_gate')),
  'release-gate constraints are present');
select ok(
  (select count(*) = 1 from pg_constraint where conname = 'event_consumers_external_gate'),
  'consumers with external effects cannot be enabled');

-- Append-only triggers
select ok(
  (select count(*) = 3 from pg_trigger where tgname in (
     'audit_events_append_only', 'domain_events_append_only', 'authority_versions_append_only')),
  'append-only triggers exist on audit events, domain events and authority versions');

-- The readiness probe is harmless: invoker rights, no table access, constant output.
select ok(
  (select not p.prosecdef and p.provolatile = 's' and pg_get_functiondef(p.oid) !~* '\m(from|join)\M'
     from pg_proc p where p.oid = 'public.platform_readiness()'::regprocedure),
  'platform_readiness is SECURITY INVOKER and reads no table');
select is((public.platform_readiness() ->> 'status'), 'ok', 'platform_readiness answers ok');

select * from finish();
rollback;
