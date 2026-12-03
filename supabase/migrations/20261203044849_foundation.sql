-- Property OS M0 foundation: schemas, roles, privilege hygiene and shared helpers.
--
-- Contract: docs/infrastructure-contract.md §2–3, ADR-0013 E.
--   * `public` holds deliberately exposed, RLS-protected read tables and
--     SECURITY INVOKER command wrappers.
--   * `private` is not exposed through the Data API. It holds SECURITY DEFINER
--     command implementations, RLS helpers, domain events, the outbox and
--     idempotency records.
--   * Nothing is granted implicitly: default privileges are revoked and every
--     grant in later migrations is explicit.
--
-- Recovery: additive. Rolling back means dropping the `private` schema and
-- the two roles before any application data exists; after data exists, use a
-- forward-fix migration.

------------------------------------------------------------------------------
-- Schemas
------------------------------------------------------------------------------
create schema if not exists private;
comment on schema private is
  'Property OS internal schema. Never add it to the Data API exposed schemas.';

revoke all on schema private from public;
revoke all on schema private from anon;
-- `authenticated` needs USAGE so that RLS policies can call membership helpers
-- and SECURITY INVOKER wrappers can call command implementations. It receives
-- no privileges on tables in this schema.
grant usage on schema private to authenticated;
grant usage on schema private to service_role;

------------------------------------------------------------------------------
-- Roles
------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'property_os_command_owner') then
    -- Owns SECURITY DEFINER command functions. Cannot log in, does not bypass
    -- RLS, and receives only the table privileges commands need.
    create role property_os_command_owner nologin noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'property_os_worker') then
    -- Reserved for a future outbox drain worker (contract §5). No login and no
    -- member today; it may only call the outbox claim/complete/fail commands.
    create role property_os_worker nologin noinherit nobypassrls;
  end if;
end
$$;

-- The migration role must be able to SET ROLE to transfer function ownership.
grant property_os_command_owner to postgres;
grant property_os_worker to postgres;
grant usage on schema public to property_os_command_owner;
grant usage on schema private to property_os_command_owner;
grant usage on schema private to property_os_worker;

------------------------------------------------------------------------------
-- Default privilege hygiene (never assume new objects are private)
------------------------------------------------------------------------------
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema private revoke all on tables from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema private revoke all on sequences from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema private revoke all on functions from public, anon, authenticated, service_role;

------------------------------------------------------------------------------
-- Error helper
--
-- Errors use SQLSTATE `PTnnn`, which PostgREST maps to HTTP status nnn. The
-- message is a stable machine code; the detail is a JSON object with no
-- sensitive text. The Next.js API maps the same codes (src/modules/governance).
------------------------------------------------------------------------------
create function private.raise_error(p_status integer, p_code text, p_detail jsonb default '{}'::jsonb)
returns void
language plpgsql
volatile  -- never let the planner pre-evaluate a raising call
set search_path = ''
as $$
begin
  if p_status not in (400, 401, 403, 404, 409, 422) then
    raise exception 'raise_error: unsupported status %', p_status;
  end if;
  raise exception using
    errcode = 'PT' || p_status::text,
    message = p_code,
    detail = coalesce(p_detail, '{}'::jsonb)::text;
end;
$$;

------------------------------------------------------------------------------
-- Request identity
--
-- Mirrors auth.uid(): the `sub` claim of the verified JWT that PostgREST
-- places in `request.jwt.claims`. Kept in `private` so command functions do
-- not need privileges on the Supabase-managed `auth` schema. The actor of
-- every command comes from here, never from an argument.
------------------------------------------------------------------------------
create function private.request_user_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(
    coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
    ),
    ''
  )::uuid
$$;

create function private.request_role()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  )
$$;

create function private.require_user()
returns uuid
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_user uuid := private.request_user_id();
begin
  if v_user is null or private.request_role() <> 'authenticated' then
    perform private.raise_error(401, 'unauthenticated');
  end if;
  return v_user;
end;
$$;

------------------------------------------------------------------------------
-- Role ranking: viewer < editor < admin < owner
------------------------------------------------------------------------------
create function private.role_rank(p_role text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'viewer' then 1
    when 'editor' then 2
    when 'admin' then 3
    when 'owner' then 4
    else 0
  end
$$;

------------------------------------------------------------------------------
-- Text validation helper: trimmed, bounded, no control characters.
------------------------------------------------------------------------------
create function private.is_clean_text(p_value text, p_min integer, p_max integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_value is not null
     and p_value = btrim(p_value)
     and char_length(p_value) between p_min and p_max
     and p_value !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]'
$$;

------------------------------------------------------------------------------
-- IANA time zone check (used by triggers and commands).
------------------------------------------------------------------------------
create function private.is_iana_timezone(p_tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_tz is not null
     and (p_tz = 'UTC' or p_tz ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+)+$')
     and exists (select 1 from pg_catalog.pg_timezone_names t where t.name = p_tz)
$$;

------------------------------------------------------------------------------
-- Generic trigger: scope and provenance columns are immutable.
------------------------------------------------------------------------------
create function private.prevent_scope_change()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_col text;
begin
  foreach v_col in array array['id', 'workspace_id', 'property_id', 'created_at', 'created_by'] loop
    if (v_old ? v_col) and (v_old -> v_col) is distinct from (v_new -> v_col) then
      perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', v_col, 'table', tg_table_name));
    end if;
  end loop;
  return new;
end;
$$;

------------------------------------------------------------------------------
-- Generic trigger: append-only tables reject UPDATE, DELETE and TRUNCATE.
------------------------------------------------------------------------------
create function private.reject_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = 'PT409',
    message = 'append_only',
    detail = jsonb_build_object('table', tg_table_schema || '.' || tg_table_name, 'operation', tg_op)::text;
end;
$$;

------------------------------------------------------------------------------
-- Function privileges: nothing in this migration is callable by API roles
-- except what RLS policies and commands need.
------------------------------------------------------------------------------
revoke all on function private.raise_error(integer, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.request_user_id() from public, anon, authenticated, service_role;
revoke all on function private.request_role() from public, anon, authenticated, service_role;
revoke all on function private.require_user() from public, anon, authenticated, service_role;
revoke all on function private.role_rank(text) from public, anon, authenticated, service_role;
revoke all on function private.is_clean_text(text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function private.is_iana_timezone(text) from public, anon, authenticated, service_role;
revoke all on function private.prevent_scope_change() from public, anon, authenticated, service_role;
revoke all on function private.reject_mutation() from public, anon, authenticated, service_role;

grant execute on function private.raise_error(integer, text, jsonb) to property_os_command_owner;
grant execute on function private.request_user_id() to property_os_command_owner;
grant execute on function private.request_role() to property_os_command_owner;
grant execute on function private.require_user() to property_os_command_owner;
grant execute on function private.role_rank(text) to property_os_command_owner;
grant execute on function private.is_clean_text(text, integer, integer) to property_os_command_owner;
grant execute on function private.is_iana_timezone(text) to property_os_command_owner;
grant execute on function private.prevent_scope_change() to property_os_command_owner;
grant execute on function private.reject_mutation() to property_os_command_owner;

------------------------------------------------------------------------------
-- Readiness probe (review item D). Lets the web runtime prove, with the
-- publishable key only, that PostgREST reaches this database and that the
-- deployed schema contract matches what the application expects. Touches
-- no table and returns no record data. Bump the version string in any
-- migration that changes the application's database contract, together with
-- EXPECTED_SCHEMA_VERSION in src/lib/readiness.ts.
------------------------------------------------------------------------------
create function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-03.m1')
$$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
