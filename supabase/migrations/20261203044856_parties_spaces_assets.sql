-- Property OS M1: parties, property relationships, spaces and assets.
--
-- Contract §2 P0-A; ADR-0012 (proposed co-living amendment).
-- Every property-owned row carries (workspace_id, property_id) and uses
-- composite foreign keys, so a room in Property A cannot reference an asset
-- or parent in Property B, even inside the same workspace.

------------------------------------------------------------------------------
-- parties (workspace-scoped people and organisations)
------------------------------------------------------------------------------
create table public.parties (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id),
  kind text not null,
  -- Display label only. Contact details and other personal data are
  -- deliberately deferred (contract §2: contact PII deferred).
  display_name text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint parties_workspace_id_id_key unique (workspace_id, id),
  constraint parties_kind_check check (kind in ('person', 'organization')),
  constraint parties_display_name_check check (private.is_clean_text(display_name, 1, 120)),
  constraint parties_status_check check (status in ('active', 'archived')),
  constraint parties_version_check check (version >= 1)
);
comment on table public.parties is
  'People and organisations known to a workspace. A party is never automatically an application user.';
create index parties_workspace_idx on public.parties (workspace_id, status);

create trigger parties_prevent_scope_change
  before update on public.parties
  for each row execute function private.prevent_scope_change();

------------------------------------------------------------------------------
-- property_parties (dated relationship; never implies operational authority)
------------------------------------------------------------------------------
create table public.property_parties (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  party_id uuid not null,
  role text not null,
  effective_from date,
  effective_to date,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint property_parties_workspace_id_id_key unique (workspace_id, id),
  constraint property_parties_scope_id_key unique (workspace_id, property_id, id),
  constraint property_parties_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint property_parties_party_fkey foreign key (workspace_id, party_id)
    references public.parties (workspace_id, id),
  constraint property_parties_role_check check (role in (
    'landlord', 'owner_contact', 'agency', 'contractor', 'strata_manager', 'emergency_contact', 'other')),
  constraint property_parties_dates_check check (effective_to is null or effective_from is null or effective_to >= effective_from),
  constraint property_parties_status_check check (status in ('active', 'ended')),
  constraint property_parties_version_check check (version >= 1)
);
create unique index property_parties_active_role_key
  on public.property_parties (workspace_id, property_id, party_id, role) where status = 'active';
create index property_parties_party_idx on public.property_parties (workspace_id, party_id);

create trigger property_parties_prevent_scope_change
  before update on public.property_parties
  for each row execute function private.prevent_scope_change();

------------------------------------------------------------------------------
-- spaces (tree within one property)
------------------------------------------------------------------------------
create table public.spaces (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  parent_space_id uuid,
  label text not null,
  kind text not null,
  -- Descriptive classification only: not a permission and not a legal right.
  -- Rights come from tenancy_space_rights (M2).
  access_class text not null default 'unassigned',
  description text,
  status text not null default 'active',
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint spaces_workspace_id_id_key unique (workspace_id, id),
  constraint spaces_scope_id_key unique (workspace_id, property_id, id),
  constraint spaces_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  -- Same-property parent. MATCH SIMPLE: a null parent is a root space.
  constraint spaces_parent_fkey foreign key (workspace_id, property_id, parent_space_id)
    references public.spaces (workspace_id, property_id, id),
  constraint spaces_not_own_parent_check check (parent_space_id is null or parent_space_id <> id),
  constraint spaces_label_check check (private.is_clean_text(label, 1, 120)),
  constraint spaces_kind_check check (kind in (
    'building', 'floor', 'bedroom', 'bathroom', 'kitchen', 'living_room', 'common_area',
    'hallway', 'laundry', 'outdoor', 'storage', 'other')),
  constraint spaces_access_class_check check (access_class in ('private', 'shared', 'service', 'restricted', 'unassigned')),
  constraint spaces_description_check check (description is null or (char_length(description) between 1 and 2000 and description = btrim(description))),
  constraint spaces_status_check check (status in ('active', 'archived')),
  constraint spaces_sort_order_check check (sort_order between -100000 and 100000),
  constraint spaces_version_check check (version >= 1)
);
comment on column public.spaces.access_class is
  'Descriptive (private/shared/service/restricted/unassigned). Not a permission or a legal right.';

create index spaces_parent_idx on public.spaces (workspace_id, property_id, parent_space_id);
-- Sibling labels are unique among active spaces, case-insensitively.
create unique index spaces_active_sibling_label_key on public.spaces (
  property_id,
  coalesce(parent_space_id, '00000000-0000-0000-0000-000000000000'::uuid),
  lower(label)
) where status = 'active';

-- Tree invariants under concurrency (review item C). Every change that can
-- affect the shape or liveness of a property's tree takes one
-- transaction-scoped advisory lock per property, then re-reads committed
-- state (each statement in this volatile function takes a fresh snapshot):
--   * a new or moved space (or a restored one) needs an active parent, and
--     the move must not create a cycle or exceed 12 levels;
--   * archiving a space requires no active child spaces and no active assets
--     (otherwise their location would read as "not recorded").
-- Asset placement takes the same lock (private.assets_check_space), so
-- archival and placement are serialised per property.
create function private.lock_space_tree(p_property_id uuid)
returns void
language sql
volatile
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('property_os.space_tree:' || p_property_id::text, 0))
$$;
revoke all on function private.lock_space_tree(uuid) from public, anon, authenticated, service_role;
grant execute on function private.lock_space_tree(uuid) to property_os_command_owner;

create function private.spaces_check_tree()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_parent_moved boolean := tg_op = 'INSERT' or new.parent_space_id is distinct from old.parent_space_id;
  v_activating boolean := new.status = 'active' and (tg_op = 'INSERT' or old.status <> 'active');
  v_archiving boolean := tg_op = 'UPDATE' and old.status = 'active' and new.status <> 'active';
  v_parent_status text;
  v_cycle boolean;
  v_depth integer;
  v_subtree_depth integer;
begin
  if not ((new.parent_space_id is not null and (v_parent_moved or v_activating)) or v_archiving) then
    return new;
  end if;

  perform private.lock_space_tree(new.property_id);

  if v_archiving then
    if exists (select 1 from public.spaces c where c.parent_space_id = new.id and c.status = 'active') then
      perform private.raise_error(409, 'space_has_active_children');
    end if;
    if exists (select 1 from public.assets a where a.space_id = new.id and a.status = 'active') then
      perform private.raise_error(409, 'space_has_active_assets');
    end if;
  end if;

  if new.parent_space_id is null or not (v_parent_moved or v_activating) then
    return new;
  end if;

  if new.status = 'active' then
    select s.status into v_parent_status from public.spaces s where s.id = new.parent_space_id;
    if v_parent_status is distinct from 'active' then
      perform private.raise_error(422, 'parent_archived', jsonb_build_object('field', 'parent_space_id'));
    end if;
  end if;

  if not v_parent_moved then
    return new;
  end if;

  with recursive ancestors (id, parent_space_id, depth) as (
    select s.id, s.parent_space_id, 1
    from public.spaces s
    where s.id = new.parent_space_id
    union all
    select s.id, s.parent_space_id, a.depth + 1
    from public.spaces s
    join ancestors a on s.id = a.parent_space_id
    where a.depth < 64
  )
  select coalesce(bool_or(a.id = new.id), false), coalesce(max(a.depth), 0)
    into v_cycle, v_depth
  from ancestors a;

  if v_cycle then
    perform private.raise_error(422, 'space_cycle', jsonb_build_object('field', 'parent_space_id'));
  end if;

  -- Depth of the subtree being moved (1 for a leaf).
  with recursive descendants (id, depth) as (
    select new.id, 1
    union all
    select s.id, d.depth + 1
    from public.spaces s
    join descendants d on s.parent_space_id = d.id
    where d.depth < 64
  )
  select max(d.depth) into v_subtree_depth from descendants d;

  if v_depth + coalesce(v_subtree_depth, 1) > 12 then
    perform private.raise_error(422, 'space_tree_too_deep', jsonb_build_object('max_depth', 12));
  end if;
  return new;
end;
$$;
revoke all on function private.spaces_check_tree() from public, anon, authenticated, service_role;
grant execute on function private.spaces_check_tree() to property_os_command_owner;

create trigger spaces_check_tree
  before insert or update of parent_space_id, status on public.spaces
  for each row execute function private.spaces_check_tree();
create trigger spaces_prevent_scope_change
  before update on public.spaces
  for each row execute function private.prevent_scope_change();

------------------------------------------------------------------------------
-- assets
------------------------------------------------------------------------------
create table public.assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  -- Null means "location not recorded", not "nowhere".
  space_id uuid,
  label text not null,
  category text not null,
  condition text not null default 'unknown',
  description text,
  manufacturer text,
  model text,
  installed_on date,
  warranty_expires_on date,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint assets_workspace_id_id_key unique (workspace_id, id),
  constraint assets_scope_id_key unique (workspace_id, property_id, id),
  constraint assets_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint assets_space_fkey foreign key (workspace_id, property_id, space_id)
    references public.spaces (workspace_id, property_id, id),
  constraint assets_label_check check (private.is_clean_text(label, 1, 120)),
  constraint assets_category_check check (category in (
    'appliance', 'furniture', 'fixture', 'plumbing', 'electrical', 'heating_cooling', 'safety', 'structure', 'other')),
  constraint assets_condition_check check (condition in ('unknown', 'good', 'fair', 'poor', 'not_working')),
  constraint assets_description_check check (description is null or (char_length(description) between 1 and 2000 and description = btrim(description))),
  constraint assets_manufacturer_check check (manufacturer is null or private.is_clean_text(manufacturer, 1, 120)),
  constraint assets_model_check check (model is null or private.is_clean_text(model, 1, 120)),
  constraint assets_status_check check (status in ('active', 'retired', 'archived')),
  constraint assets_version_check check (version >= 1)
);
create index assets_space_idx on public.assets (workspace_id, property_id, space_id);

create trigger assets_prevent_scope_change
  before update on public.assets
  for each row execute function private.prevent_scope_change();

-- An active asset may only be placed in (or moved to, or restored into) an
-- active space of the same property. Serialised with space archival through
-- the property's tree lock (see private.spaces_check_tree).
create function private.assets_check_space()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_space_status text;
begin
  if new.space_id is null or new.status <> 'active' then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.space_id is not distinct from old.space_id and old.status = 'active' then
    return new;
  end if;
  perform private.lock_space_tree(new.property_id);
  select s.status into v_space_status from public.spaces s where s.id = new.space_id;
  if v_space_status is distinct from 'active' then
    perform private.raise_error(422, 'space_archived', jsonb_build_object('field', 'space_id'));
  end if;
  return new;
end;
$$;
revoke all on function private.assets_check_space() from public, anon, authenticated, service_role;
grant execute on function private.assets_check_space() to property_os_command_owner;

create trigger assets_check_space
  before insert or update of space_id, status on public.assets
  for each row execute function private.assets_check_space();

------------------------------------------------------------------------------
-- Grants and RLS
------------------------------------------------------------------------------
alter table public.parties enable row level security;
alter table public.property_parties enable row level security;
alter table public.spaces enable row level security;
alter table public.assets enable row level security;

revoke all on table public.parties from public, anon, authenticated, service_role;
revoke all on table public.property_parties from public, anon, authenticated, service_role;
revoke all on table public.spaces from public, anon, authenticated, service_role;
revoke all on table public.assets from public, anon, authenticated, service_role;

grant select on table public.parties to authenticated;
grant select on table public.property_parties to authenticated;
grant select on table public.spaces to authenticated;
grant select on table public.assets to authenticated;
grant select, insert, update on table public.parties to property_os_command_owner;
grant select, insert, update on table public.property_parties to property_os_command_owner;
grant select, insert, update on table public.spaces to property_os_command_owner;
grant select, insert, update on table public.assets to property_os_command_owner;

create policy parties_select_member on public.parties
  for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy property_parties_select_member on public.property_parties
  for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy spaces_select_member on public.spaces
  for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy assets_select_member on public.assets
  for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));

create policy parties_command_owner on public.parties
  for all to property_os_command_owner using (true) with check (true);
create policy property_parties_command_owner on public.property_parties
  for all to property_os_command_owner using (true) with check (true);
create policy spaces_command_owner on public.spaces
  for all to property_os_command_owner using (true) with check (true);
create policy assets_command_owner on public.assets
  for all to property_os_command_owner using (true) with check (true);

------------------------------------------------------------------------------
-- Activity projection (security_invoker: RLS of the caller applies to every
-- joined table). Labels are read from the current entity, not stored in the
-- audit trail.
------------------------------------------------------------------------------
create view public.activity_events
with (security_invoker = true, security_barrier = true)
as
select
  a.seq,
  a.id,
  a.workspace_id,
  a.property_id,
  a.actor_kind,
  a.actor_user_id,
  m.display_name as actor_display_name,
  a.event_type,
  a.entity_type,
  a.entity_id,
  a.entity_version,
  coalesce(s.label, ast.label, p.label, pt.display_name, pp_party.display_name, mm.display_name, w.name) as entity_label,
  a.correlation_id,
  a.occurred_at,
  a.safe_metadata
from public.audit_events a
left join public.workspace_memberships m
  on m.workspace_id = a.workspace_id and m.user_id = a.actor_user_id
left join public.spaces s on a.entity_type = 'space' and s.id = a.entity_id
left join public.assets ast on a.entity_type = 'asset' and ast.id = a.entity_id
left join public.properties p on a.entity_type in ('property', 'authority_version') and p.id = coalesce(a.property_id, a.entity_id)
left join public.parties pt on a.entity_type = 'party' and pt.id = a.entity_id
left join public.property_parties pp on a.entity_type = 'property_party' and pp.id = a.entity_id
left join public.parties pp_party on pp_party.id = pp.party_id
left join public.workspace_memberships mm on a.entity_type = 'membership' and mm.id = a.entity_id
left join public.workspaces w on a.entity_type = 'workspace' and w.id = a.entity_id;

comment on view public.activity_events is
  'Activity feed projection over audit_events. security_invoker: callers see only their workspaces.';

revoke all on table public.activity_events from public, anon, authenticated, service_role;
grant select on table public.activity_events to authenticated;
