-- Property OS M0: workspaces and memberships (contract §2 P0-A, ADR-0013 D/G).
--
-- A workspace is an authorization boundary, not a property, household or
-- building. Membership is granted only by a named admin operation
-- (private.admin_grant_membership) or by an owner/admin command; never by
-- sign-up or user metadata. Membership is checked at query time, so
-- revocation takes effect on the next request.

------------------------------------------------------------------------------
-- workspaces
------------------------------------------------------------------------------
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null,
  status text not null default 'active',
  data_classification text not null default 'synthetic',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint workspaces_slug_key unique (slug),
  constraint workspaces_name_check check (private.is_clean_text(name, 1, 120)),
  constraint workspaces_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 63),
  constraint workspaces_status_check check (status in ('active', 'archived')),
  constraint workspaces_version_check check (version >= 1),
  -- Release gate (ADR-0013 G): a workspace can only be DECLARED synthetic or
  -- de-identified. This is a classification label; nothing inspects entered
  -- text for personal data. Keeping real tenant data out is an operational
  -- rule until the privacy and transfer gates are met (security-gates.md).
  -- Formerly: staging may hold synthetic or de-identified
  -- data only. Allowing real records needs a reviewed migration.
  constraint workspaces_data_classification_gate check (data_classification in ('synthetic', 'deidentified'))
);
comment on table public.workspaces is 'Authorization boundary. Not a property, household or building.';
comment on column public.workspaces.data_classification is
  'Declared classification (synthetic or deidentified). A label, not content inspection: real personal data is prohibited by operating rule until the privacy gates are met.';

create trigger workspaces_prevent_scope_change
  before update on public.workspaces
  for each row execute function private.prevent_scope_change();

------------------------------------------------------------------------------
-- workspace_memberships
------------------------------------------------------------------------------
create table public.workspace_memberships (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id),
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null,
  status text not null default 'active',
  -- Shown to co-members in activity and settings. auth.users is never a
  -- public directory, so emails are not exposed through memberships.
  display_name text not null,
  invited_at timestamptz not null default now(),
  invited_by uuid,
  joined_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint workspace_memberships_workspace_user_key unique (workspace_id, user_id),
  constraint workspace_memberships_workspace_id_id_key unique (workspace_id, id),
  constraint workspace_memberships_role_check check (role in ('owner', 'admin', 'editor', 'viewer')),
  constraint workspace_memberships_status_check check (status in ('invited', 'active', 'revoked')),
  constraint workspace_memberships_display_name_check check (private.is_clean_text(display_name, 1, 80)),
  constraint workspace_memberships_revoked_check check ((status = 'revoked') = (revoked_at is not null)),
  constraint workspace_memberships_joined_check check (status <> 'active' or joined_at is not null),
  constraint workspace_memberships_version_check check (version >= 1)
);
comment on table public.workspace_memberships is
  'Application membership. Distinct from Supabase organisation or Vercel team access.';

create index workspace_memberships_user_id_idx on public.workspace_memberships (user_id) where status = 'active';

create trigger workspace_memberships_prevent_scope_change
  before update on public.workspace_memberships
  for each row execute function private.prevent_scope_change();

-- user_id is part of the membership's identity.
create function private.memberships_prevent_user_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'user_id', 'table', tg_table_name));
  end if;
  return new;
end;
$$;
revoke all on function private.memberships_prevent_user_change() from public, anon, authenticated, service_role;

create trigger workspace_memberships_prevent_user_change
  before update on public.workspace_memberships
  for each row execute function private.memberships_prevent_user_change();

------------------------------------------------------------------------------
-- Last-active-owner invariant (review item B). One enforcement point for
-- every path: member commands, named admin operations, direct SQL by the
-- database owner, and the cascade when an auth user is deleted. A workspace
-- that has an active owner always keeps at least one.
--
-- Concurrency: the trigger locks the workspace row before counting, so two
-- transactions that each remove a different owner are serialised; the
-- second re-counts committed state (fresh snapshot per statement in this
-- volatile function) and is refused.
--
-- Recovery (docs/platform/staging.md "Owner recovery"): grant a replacement
-- owner first with the admin CLI, then revoke or demote the old one. There
-- is deliberately no bypass switch.
------------------------------------------------------------------------------
create function private.memberships_keep_an_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_losing_owner boolean;
  v_remaining integer;
begin
  v_losing_owner := old.role = 'owner' and old.status = 'active'
    and (tg_op = 'DELETE' or new.role <> 'owner' or new.status <> 'active');
  if not v_losing_owner then
    return coalesce(new, old);
  end if;

  perform 1 from public.workspaces where id = old.workspace_id for update;

  select count(*) into v_remaining
  from public.workspace_memberships m
  where m.workspace_id = old.workspace_id
    and m.role = 'owner'
    and m.status = 'active'
    and m.id <> old.id;

  if v_remaining = 0 then
    perform private.raise_error(409, 'last_owner');
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function private.memberships_keep_an_owner() from public, anon, authenticated, service_role;
grant execute on function private.memberships_keep_an_owner() to property_os_command_owner;

create trigger workspace_memberships_keep_an_owner
  before update or delete on public.workspace_memberships
  for each row execute function private.memberships_keep_an_owner();

------------------------------------------------------------------------------
-- Membership helpers. SECURITY DEFINER so RLS policies can read memberships
-- without recursing into the memberships policy. They only ever answer about
-- the requesting user.
------------------------------------------------------------------------------
create function private.my_workspace_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(m.workspace_id), '{}'::uuid[])
  from public.workspace_memberships m
  join public.workspaces w on w.id = m.workspace_id
  where m.user_id = private.request_user_id()
    and m.status = 'active'
    and w.status = 'active'
$$;
comment on function private.my_workspace_ids() is
  'Active workspaces of the requesting user. Used by every RLS read policy.';

create function private.member_role(p_workspace_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.workspace_memberships m
  join public.workspaces w on w.id = m.workspace_id
  where m.workspace_id = p_workspace_id
    and m.user_id = private.request_user_id()
    and m.status = 'active'
    and w.status = 'active'
$$;

-- Raises 401 when unauthenticated, 404 when the caller is not an active
-- member (no existence leakage), 403 when the role is insufficient.
create function private.require_role(p_workspace_id uuid, p_min_role text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  perform private.require_user();
  v_role := private.member_role(p_workspace_id);
  if v_role is null then
    perform private.raise_error(404, 'not_found');
  end if;
  if private.role_rank(v_role) < private.role_rank(p_min_role) then
    perform private.raise_error(403, 'forbidden', jsonb_build_object('required_role', p_min_role));
  end if;
  return v_role;
end;
$$;

------------------------------------------------------------------------------
-- Grants and RLS
------------------------------------------------------------------------------
alter table public.workspaces enable row level security;
alter table public.workspace_memberships enable row level security;

revoke all on table public.workspaces from public, anon, authenticated, service_role;
revoke all on table public.workspace_memberships from public, anon, authenticated, service_role;

grant select on table public.workspaces to authenticated;
grant select on table public.workspace_memberships to authenticated;
grant select, insert, update on table public.workspaces to property_os_command_owner;
grant select, insert, update on table public.workspace_memberships to property_os_command_owner;

create policy workspaces_select_member on public.workspaces
  for select to authenticated
  using (id = any ((select private.my_workspace_ids())::uuid[]));

create policy workspace_memberships_select_member on public.workspace_memberships
  for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));

-- The command owner is reachable only through SECURITY DEFINER commands that
-- perform their own membership, role, scope and version checks.
create policy workspaces_command_owner on public.workspaces
  for all to property_os_command_owner using (true) with check (true);
create policy workspace_memberships_command_owner on public.workspace_memberships
  for all to property_os_command_owner using (true) with check (true);

-- Helper ownership and execute grants.
grant create on schema private to property_os_command_owner;
alter function private.my_workspace_ids() owner to property_os_command_owner;
alter function private.member_role(uuid) owner to property_os_command_owner;
alter function private.require_role(uuid, text) owner to property_os_command_owner;
revoke create on schema private from property_os_command_owner;

revoke all on function private.my_workspace_ids() from public, anon, authenticated, service_role;
revoke all on function private.member_role(uuid) from public, anon, authenticated, service_role;
revoke all on function private.require_role(uuid, text) from public, anon, authenticated, service_role;
-- RLS policy expressions are evaluated as the querying role.
grant execute on function private.my_workspace_ids() to authenticated;
