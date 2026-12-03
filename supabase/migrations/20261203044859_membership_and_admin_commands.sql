-- Property OS M0: membership commands and named admin operations.
--
-- Contract §2 (workspace_memberships), §3; ADR-0013 C/D.
--   * Owners and admins may change roles and revoke memberships through
--     commands. Nobody can change their own membership; admins cannot touch
--     owners or grant the owner role; the last active owner cannot be removed.
--   * Creating workspaces and adding members are named admin operations,
--     callable only with the server-side secret key (service_role) from the
--     admin CLI (scripts/admin.ts) or directly by the database owner. They
--     are never available to browser sessions or the web runtime.

------------------------------------------------------------------------------
-- Member-facing commands
------------------------------------------------------------------------------
create function private.cmd_change_membership_role(
  p_membership_id uuid,
  p_expected_version integer,
  p_role text,
  p_correlation_id uuid
)
returns public.workspace_memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_caller_role text;
  v_old public.workspace_memberships;
  v_new public.workspace_memberships;
  v_current integer;
  v_other_owners integer;
begin
  select * into v_old from public.workspace_memberships where id = p_membership_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'membership'));
  end if;
  v_caller_role := private.require_role(v_old.workspace_id, 'admin');
  perform private.require_expected_version(p_expected_version);

  if v_old.user_id = v_actor then
    perform private.raise_error(403, 'cannot_change_own_membership');
  end if;
  if p_role not in ('owner', 'admin', 'editor', 'viewer') or p_role is null then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'role'));
  end if;
  if v_old.status <> 'active' then
    perform private.raise_error(409, 'membership_not_active');
  end if;
  if v_caller_role <> 'owner' and (v_old.role = 'owner' or p_role = 'owner') then
    perform private.raise_error(403, 'owner_role_requires_owner');
  end if;

  -- Serialise ownership changes per workspace.
  perform 1 from public.workspaces where id = v_old.workspace_id for update;
  if v_old.role = 'owner' and p_role <> 'owner' then
    select count(*) into v_other_owners from public.workspace_memberships
     where workspace_id = v_old.workspace_id and role = 'owner' and status = 'active' and id <> v_old.id;
    if v_other_owners = 0 then
      perform private.raise_error(409, 'last_owner');
    end if;
  end if;

  update public.workspace_memberships
     set role = p_role, version = version + 1, updated_at = now(), updated_by = v_actor
   where id = p_membership_id and version = p_expected_version
  returning * into v_new;

  if v_new.id is null then
    select version into v_current from public.workspace_memberships where id = p_membership_id;
    perform private.raise_version_conflict('membership', p_membership_id, v_current);
  end if;

  perform private.record_change(v_new.workspace_id, null, 'user', v_actor,
    'membership.role_changed', 'membership', v_new.id, v_new.version, p_correlation_id,
    jsonb_build_object('from_role', v_old.role, 'to_role', v_new.role, 'member_user_id', v_new.user_id));
  return v_new;
end;
$$;

create function private.cmd_revoke_membership(
  p_membership_id uuid,
  p_expected_version integer,
  p_correlation_id uuid
)
returns public.workspace_memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_caller_role text;
  v_old public.workspace_memberships;
  v_new public.workspace_memberships;
  v_current integer;
  v_other_owners integer;
begin
  select * into v_old from public.workspace_memberships where id = p_membership_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'membership'));
  end if;
  v_caller_role := private.require_role(v_old.workspace_id, 'admin');
  perform private.require_expected_version(p_expected_version);

  if v_old.user_id = v_actor then
    perform private.raise_error(403, 'cannot_change_own_membership');
  end if;
  if v_old.status = 'revoked' then
    perform private.raise_error(409, 'membership_not_active');
  end if;
  if v_caller_role <> 'owner' and v_old.role = 'owner' then
    perform private.raise_error(403, 'owner_role_requires_owner');
  end if;

  perform 1 from public.workspaces where id = v_old.workspace_id for update;
  if v_old.role = 'owner' then
    select count(*) into v_other_owners from public.workspace_memberships
     where workspace_id = v_old.workspace_id and role = 'owner' and status = 'active' and id <> v_old.id;
    if v_other_owners = 0 then
      perform private.raise_error(409, 'last_owner');
    end if;
  end if;

  update public.workspace_memberships
     set status = 'revoked', revoked_at = now(), revoked_by = v_actor,
         version = version + 1, updated_at = now(), updated_by = v_actor
   where id = p_membership_id and version = p_expected_version
  returning * into v_new;

  if v_new.id is null then
    select version into v_current from public.workspace_memberships where id = p_membership_id;
    perform private.raise_version_conflict('membership', p_membership_id, v_current);
  end if;

  perform private.record_change(v_new.workspace_id, null, 'user', v_actor,
    'membership.revoked', 'membership', v_new.id, v_new.version, p_correlation_id,
    jsonb_build_object('role', v_new.role, 'member_user_id', v_new.user_id));
  return v_new;
end;
$$;

------------------------------------------------------------------------------
-- Named admin operations (service_role or database owner only)
------------------------------------------------------------------------------
create function private.require_admin_operation()
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  if private.request_role() = 'service_role' then
    return;
  end if;
  -- Direct database sessions by the owner (migrations, seed, SQL tests) have
  -- no JWT claims at all.
  if private.request_role() = '' and session_user in ('postgres', 'supabase_admin') then
    return;
  end if;
  perform private.raise_error(403, 'admin_operation_required');
end;
$$;

create function private.admin_create_workspace(
  p_name text,
  p_slug text,
  p_data_classification text default 'synthetic'
)
returns public.workspaces
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.workspaces;
  v_state text; v_constraint text; v_column text;
begin
  perform private.require_admin_operation();
  begin
    insert into public.workspaces (name, slug, data_classification)
    values (p_name, p_slug, coalesce(p_data_classification, 'synthetic'))
    returning * into v_row;
  exception
    when check_violation or unique_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_row.id, null, 'admin_operation', null,
    'workspace.created', 'workspace', v_row.id, v_row.version, gen_random_uuid(),
    jsonb_build_object('data_classification', v_row.data_classification));
  return v_row;
end;
$$;

-- Adds a member, or reactivates a revoked one, with an explicit role.
create function private.admin_grant_membership(
  p_workspace_id uuid,
  p_user_id uuid,
  p_role text,
  p_display_name text
)
returns public.workspace_memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.workspace_memberships;
  v_existing public.workspace_memberships;
  v_state text; v_constraint text; v_column text;
begin
  perform private.require_admin_operation();
  if not exists (select 1 from public.workspaces where id = p_workspace_id and status = 'active') then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'workspace'));
  end if;

  select * into v_existing from public.workspace_memberships
   where workspace_id = p_workspace_id and user_id = p_user_id
   for update;

  begin
    if v_existing.id is null then
      insert into public.workspace_memberships (workspace_id, user_id, role, status, display_name, joined_at)
      values (p_workspace_id, p_user_id, p_role, 'active', p_display_name, now())
      returning * into v_row;
    else
      update public.workspace_memberships
         set role = p_role, status = 'active', display_name = p_display_name,
             joined_at = coalesce(joined_at, now()), revoked_at = null, revoked_by = null,
             version = version + 1, updated_at = now(), updated_by = null
       where id = v_existing.id
      returning * into v_row;
    end if;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  perform private.record_change(p_workspace_id, null, 'admin_operation', null,
    'membership.granted', 'membership', v_row.id, v_row.version, gen_random_uuid(),
    jsonb_build_object('role', v_row.role, 'member_user_id', v_row.user_id,
      'reactivated', v_existing.id is not null));
  return v_row;
end;
$$;

create function private.admin_revoke_membership(p_workspace_id uuid, p_user_id uuid)
returns public.workspace_memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.workspace_memberships;
begin
  perform private.require_admin_operation();
  update public.workspace_memberships
     set status = 'revoked', revoked_at = now(), revoked_by = null,
         version = version + 1, updated_at = now(), updated_by = null
   where workspace_id = p_workspace_id and user_id = p_user_id and status <> 'revoked'
  returning * into v_row;
  if v_row.id is null then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'membership'));
  end if;
  perform private.record_change(p_workspace_id, null, 'admin_operation', null,
    'membership.revoked', 'membership', v_row.id, v_row.version, gen_random_uuid(),
    jsonb_build_object('role', v_row.role, 'member_user_id', v_row.user_id));
  return v_row;
end;
$$;

grant create on schema private to property_os_command_owner;
alter function private.cmd_change_membership_role(uuid, integer, text, uuid) owner to property_os_command_owner;
alter function private.cmd_revoke_membership(uuid, integer, uuid) owner to property_os_command_owner;
alter function private.require_admin_operation() owner to property_os_command_owner;
alter function private.admin_create_workspace(text, text, text) owner to property_os_command_owner;
alter function private.admin_grant_membership(uuid, uuid, text, text) owner to property_os_command_owner;
alter function private.admin_revoke_membership(uuid, uuid) owner to property_os_command_owner;
revoke create on schema private from property_os_command_owner;

------------------------------------------------------------------------------
-- Public wrappers
------------------------------------------------------------------------------
create function public.change_membership_role(
  p_membership_id uuid,
  p_expected_version integer,
  p_role text,
  p_correlation_id uuid default null
)
returns public.workspace_memberships
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_change_membership_role(p_membership_id, p_expected_version, p_role, p_correlation_id)
$$;

create function public.revoke_membership(
  p_membership_id uuid,
  p_expected_version integer,
  p_correlation_id uuid default null
)
returns public.workspace_memberships
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_revoke_membership(p_membership_id, p_expected_version, p_correlation_id)
$$;

create function public.admin_create_workspace(p_name text, p_slug text, p_data_classification text default 'synthetic')
returns public.workspaces
language sql
security invoker
set search_path = ''
as $$
  select * from private.admin_create_workspace(p_name, p_slug, p_data_classification)
$$;

create function public.admin_grant_membership(p_workspace_id uuid, p_user_id uuid, p_role text, p_display_name text)
returns public.workspace_memberships
language sql
security invoker
set search_path = ''
as $$
  select * from private.admin_grant_membership(p_workspace_id, p_user_id, p_role, p_display_name)
$$;

create function public.admin_revoke_membership(p_workspace_id uuid, p_user_id uuid)
returns public.workspace_memberships
language sql
security invoker
set search_path = ''
as $$
  select * from private.admin_revoke_membership(p_workspace_id, p_user_id)
$$;

------------------------------------------------------------------------------
-- Execute privileges
------------------------------------------------------------------------------
revoke all on function private.cmd_change_membership_role(uuid, integer, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.cmd_revoke_membership(uuid, integer, uuid) from public, anon, authenticated, service_role;
revoke all on function private.require_admin_operation() from public, anon, authenticated, service_role;
revoke all on function private.admin_create_workspace(text, text, text) from public, anon, authenticated, service_role;
revoke all on function private.admin_grant_membership(uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function private.admin_revoke_membership(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.change_membership_role(uuid, integer, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.revoke_membership(uuid, integer, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_create_workspace(text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_grant_membership(uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_revoke_membership(uuid, uuid) from public, anon, authenticated, service_role;

grant execute on function private.cmd_change_membership_role(uuid, integer, text, uuid) to authenticated;
grant execute on function private.cmd_revoke_membership(uuid, integer, uuid) to authenticated;
grant execute on function public.change_membership_role(uuid, integer, text, uuid) to authenticated;
grant execute on function public.revoke_membership(uuid, integer, uuid) to authenticated;

grant execute on function private.admin_create_workspace(text, text, text) to service_role;
grant execute on function private.admin_grant_membership(uuid, uuid, text, text) to service_role;
grant execute on function private.admin_revoke_membership(uuid, uuid) to service_role;
grant execute on function public.admin_create_workspace(text, text, text) to service_role;
grant execute on function public.admin_grant_membership(uuid, uuid, text, text) to service_role;
grant execute on function public.admin_revoke_membership(uuid, uuid) to service_role;

------------------------------------------------------------------------------
-- Readiness probe (review item D). Defined in the LAST migration of the set
-- on purpose: if any migration before it is missing or failed, the probe
-- does not exist and /api/v1/ready reports schema "mismatch" instead of a
-- false "ready". Lets the web runtime prove, with the
-- publishable key only, that PostgREST reaches this database and that the
-- deployed schema contract matches what the application expects. Touches
-- no table and returns no record data. Bump the version string in any
-- migration that changes the application's database contract, together with
-- EXPECTED_SCHEMA_VERSION in src/lib/readiness.ts, and always (re)create the
-- function in the newest migration (create or replace).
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
