-- =============================================================================
-- Phase 2: room-level rights (co-living), the durable model budget, and
-- tenancy names from the confirmed tenants. Forward-only.
--
-- 1. tenancy_space_rights: which spaces an agreement gives exclusive or
--    shared use of (Triana's rooms, private bathrooms, shared kitchen).
--    Optional: whole-property tenancies need none. Recorded by an owner;
--    never inferred from a document or from occupancy, and never used to
--    decide who pays. Exclusive rights to one space cannot overlap.
-- 2. Model budget: no paid model call without an authorised budget. The
--    agent runtime reserves an estimate before each call (row-locked, so
--    concurrent workers cannot overspend) and settles the actual cost.
--    Budgets are set only by an admin operation; none exists by default.
-- 3. Activation names a tenancy after its confirmed tenants when it still
--    carries the generic upload label.
-- =============================================================================

grant create on schema private to property_os_command_owner;

------------------------------------------------------------------------------
-- 1. tenancy_space_rights
------------------------------------------------------------------------------
create table public.tenancy_space_rights (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid not null,
  space_id uuid not null,
  kind text not null,
  effective_from date not null,
  effective_to date,
  status text not null default 'active',
  note text,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint tenancy_space_rights_workspace_id_id_key unique (workspace_id, id),
  constraint tenancy_space_rights_scope_id_key unique (workspace_id, property_id, id),
  constraint tenancy_space_rights_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint tenancy_space_rights_space_fkey foreign key (workspace_id, property_id, space_id)
    references public.spaces (workspace_id, property_id, id),
  constraint tenancy_space_rights_kind_check check (kind in ('exclusive', 'shared')),
  constraint tenancy_space_rights_status_check check (status in ('active', 'ended')),
  constraint tenancy_space_rights_dates_check check (effective_to is null or effective_to >= effective_from),
  constraint tenancy_space_rights_ended_check check ((status = 'ended') = (effective_to is not null)),
  constraint tenancy_space_rights_note_check check (note is null or private.is_clean_text(note, 1, 300)),
  constraint tenancy_space_rights_version_check check (version >= 1)
);
create unique index tenancy_space_rights_active_key on public.tenancy_space_rights (tenancy_id, space_id) where status = 'active';
create trigger tenancy_space_rights_prevent_scope_change before update on public.tenancy_space_rights
  for each row execute function private.prevent_scope_change();
create trigger tenancy_space_rights_touch before update on public.tenancy_space_rights
  for each row execute function private.touch_version();

do $$
begin
  execute 'alter table public.tenancy_space_rights enable row level security';
  execute 'revoke all on table public.tenancy_space_rights from public, anon, authenticated, service_role';
  execute 'grant select on table public.tenancy_space_rights to authenticated';
  execute 'grant select, insert, update on table public.tenancy_space_rights to property_os_command_owner';
  execute 'create policy tenancy_space_rights_select_member on public.tenancy_space_rights for select to authenticated using (workspace_id = any ((select private.my_workspace_ids())::uuid[]))';
  execute 'create policy tenancy_space_rights_command_owner on public.tenancy_space_rights for all to property_os_command_owner using (true) with check (true)';
end
$$;

create function private.cmd_record_space_right(
  p_tenancy_id uuid, p_space_id uuid, p_kind text, p_effective_from date, p_note text, p_correlation_id uuid)
returns public.tenancy_space_rights
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_tenancy public.tenancies;
  v_space public.spaces;
  v_from date;
  v_row public.tenancy_space_rights;
  v_state text; v_constraint text; v_column text;
begin
  v_tenancy := private.authorize_operative_tenancy(p_tenancy_id, 'editor');
  if v_tenancy.status <> 'active' then
    perform private.raise_error(409, 'tenancy_not_active', jsonb_build_object('state', v_tenancy.status));
  end if;
  select * into v_space from public.spaces where id = p_space_id and property_id = v_tenancy.property_id;
  if not found or v_space.status <> 'active' then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'space_id'));
  end if;
  v_from := coalesce(p_effective_from, v_tenancy.start_on, private.property_local_date(v_tenancy.property_id));
  -- One exclusive right per space at a time (serialised per property).
  perform pg_advisory_xact_lock(hashtextextended('space-rights:' || v_tenancy.property_id::text, 0));
  -- Exclusive use excludes any other agreement's right to the same space;
  -- shared use is refused where another agreement holds it exclusively.
  if exists (
       select 1 from public.tenancy_space_rights r join public.tenancies t on t.id = r.tenancy_id
        where r.space_id = p_space_id and r.status = 'active' and r.tenancy_id <> v_tenancy.id
          and t.status = 'active' and (p_kind = 'exclusive' or r.kind = 'exclusive')) then
    perform private.raise_error(409, 'space_exclusively_held');
  end if;
  begin
    insert into public.tenancy_space_rights (workspace_id, property_id, tenancy_id, space_id, kind, effective_from, note, created_by, updated_by)
    values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, p_space_id, p_kind, v_from, nullif(btrim(p_note), ''), v_actor, v_actor)
    returning * into v_row;
  exception when unique_violation then
    perform private.raise_error(409, 'duplicate', jsonb_build_object('field', 'space_id'));
  when check_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'occupancy.right_recorded', 'tenancy_space_right', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'space_id', p_space_id, 'kind', p_kind));
  return v_row;
end;
$$;

create function private.cmd_end_space_right(p_right_id uuid, p_expected_version integer, p_effective_to date, p_correlation_id uuid)
returns public.tenancy_space_rights
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.tenancy_space_rights;
begin
  select * into v_row from public.tenancy_space_rights where id = p_right_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'tenancy_space_right'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor');
  select * into v_row from public.tenancy_space_rights where id = p_right_id for update;
  if v_row.status <> 'active' then
    perform private.raise_error(409, 'right_not_active');
  end if;
  if p_expected_version is distinct from v_row.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy_space_right', 'current_version', v_row.version));
  end if;
  update public.tenancy_space_rights
     set status = 'ended', effective_to = greatest(effective_from, coalesce(p_effective_to, private.property_local_date(property_id))), updated_by = v_actor
   where id = v_row.id returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'occupancy.right_ended', 'tenancy_space_right', v_row.id, v_row.version, p_correlation_id, jsonb_build_object('tenancy_id', v_row.tenancy_id));
  return v_row;
end;
$$;

------------------------------------------------------------------------------
-- 2. Durable model budget
------------------------------------------------------------------------------
create table private.model_budgets (
  id text primary key,
  daily_limit_micros bigint not null,
  per_request_limit_micros bigint not null,
  authorized_by text not null,
  authorized_at timestamptz not null default now(),
  active boolean not null default true,
  note text,
  constraint model_budgets_id_check check (id ~ '^[a-z][a-z0-9_-]{1,39}$'),
  constraint model_budgets_limits_check check (daily_limit_micros > 0 and per_request_limit_micros > 0 and per_request_limit_micros <= daily_limit_micros),
  constraint model_budgets_by_check check (private.is_clean_text(authorized_by, 1, 120))
);
create table private.model_usage (
  id uuid primary key default gen_random_uuid(),
  budget_id text not null references private.model_budgets (id),
  day date not null,
  operation text not null,
  model text not null,
  reserved_micros bigint not null,
  settled_micros bigint,
  status text not null default 'reserved',
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  constraint model_usage_status_check check (status in ('reserved', 'settled', 'released')),
  constraint model_usage_amounts_check check (reserved_micros > 0 and (settled_micros is null or settled_micros >= 0)),
  constraint model_usage_settled_check check ((status = 'settled') = (settled_micros is not null)),
  constraint model_usage_operation_check check (operation ~ '^[A-Za-z][A-Za-z0-9_.:-]{0,79}$'),
  constraint model_usage_model_check check (private.is_clean_text(model, 1, 120))
);
create index model_usage_day_idx on private.model_usage (budget_id, day);
-- Every authorisation or change of a budget, append-only.
create table private.model_budget_changes (
  id bigint generated always as identity primary key,
  budget_id text not null,
  daily_limit_micros bigint not null,
  per_request_limit_micros bigint not null,
  active boolean not null,
  authorized_by text not null,
  note text,
  changed_at timestamptz not null default now()
);
do $$
declare
  t text;
begin
  foreach t in array array['model_budgets', 'model_usage', 'model_budget_changes'] loop
    execute format('alter table private.%I enable row level security', t);
    execute format('revoke all on table private.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, update on table private.%I to property_os_command_owner', t);
    execute format('create policy %I on private.%I for all to property_os_command_owner using (true) with check (true)', t || '_command_owner', t);
  end loop;
  execute 'revoke update, delete on table private.model_budget_changes from property_os_command_owner';
end
$$;

-- Reserves the worst-case cost of one call. Refused without an active
-- budget, above the per-request limit, or when today's settled + reserved
-- spend would pass the daily limit. The budget row is locked, so concurrent
-- reservations are serialised.
create function private.agent_reserve_model_budget(p_budget_id text, p_operation text, p_model text, p_estimate_micros bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_budget private.model_budgets;
  v_day date := (now() at time zone 'UTC')::date;
  v_spent bigint;
  v_id uuid;
begin
  perform private.require_agent_operation();
  select * into v_budget from private.model_budgets where id = p_budget_id and active for update;
  if not found then
    perform private.raise_error(403, 'budget_not_authorized');
  end if;
  if p_estimate_micros is null or p_estimate_micros <= 0 or p_estimate_micros > v_budget.per_request_limit_micros then
    perform private.raise_error(409, 'budget_request_too_large');
  end if;
  select coalesce(sum(case when status = 'settled' then settled_micros when status = 'reserved' then reserved_micros else 0 end), 0)
    into v_spent from private.model_usage where budget_id = v_budget.id and day = v_day;
  if v_spent + p_estimate_micros > v_budget.daily_limit_micros then
    perform private.raise_error(409, 'budget_exhausted');
  end if;
  insert into private.model_usage (budget_id, day, operation, model, reserved_micros)
  values (v_budget.id, v_day, p_operation, p_model, p_estimate_micros)
  returning id into v_id;
  return v_id;
end;
$$;

create function private.agent_settle_model_budget(p_reservation_id uuid, p_actual_micros bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_operation();
  if p_actual_micros is null then
    update private.model_usage set status = 'released', settled_at = now() where id = p_reservation_id and status = 'reserved';
  else
    update private.model_usage set status = 'settled', settled_micros = p_actual_micros, settled_at = now()
     where id = p_reservation_id and status = 'reserved';
  end if;
  if not found then
    perform private.raise_error(409, 'reservation_not_open');
  end if;
end;
$$;

-- Admin operation (scripts/admin.ts with the secret key): authorise or
-- withdraw a budget. Nothing creates one by default. Every change is logged
-- in private.model_budget_changes. Known limit: the agent runtime holds the
-- same key, so a separate admin credential is a release gate (phase-2.md).
create function private.admin_set_model_budget(p_budget_id text, p_daily_limit_micros bigint, p_per_request_limit_micros bigint,
  p_authorized_by text, p_active boolean, p_note text)
returns private.model_budgets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.model_budgets;
begin
  perform private.require_agent_operation();
  insert into private.model_budgets (id, daily_limit_micros, per_request_limit_micros, authorized_by, active, note)
  values (p_budget_id, p_daily_limit_micros, p_per_request_limit_micros, btrim(p_authorized_by), coalesce(p_active, true), nullif(btrim(p_note), ''))
  on conflict (id) do update set daily_limit_micros = excluded.daily_limit_micros, per_request_limit_micros = excluded.per_request_limit_micros,
    authorized_by = excluded.authorized_by, authorized_at = now(), active = excluded.active, note = excluded.note
  returning * into v_row;
  insert into private.model_budget_changes (budget_id, daily_limit_micros, per_request_limit_micros, active, authorized_by, note)
  values (v_row.id, v_row.daily_limit_micros, v_row.per_request_limit_micros, v_row.active, v_row.authorized_by, v_row.note);
  return v_row;
end;
$$;


------------------------------------------------------------------------------
-- 3. Tenancy names at activation
------------------------------------------------------------------------------

create or replace function private.cmd_activate_tenancy(
  p_lease_version_id uuid,
  p_expected_tenancy_version integer,
  p_scope text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_lease public.lease_versions;
  v_tenancy public.tenancies;
  v_prev public.lease_versions;
  v_blockers jsonb;
  v_terms jsonb;
  v_start date;
  v_end date;
  v_name text;
  v_names text[];
  v_party public.parties;
  v_part public.tenancy_participants;
  v_has_leaseholder boolean;
  v_amendment boolean;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_lease from public.lease_versions where id = p_lease_version_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_version'));
  end if;
  perform private.authorize_property(v_lease.property_id, 'admin');
  -- Serialise activations on one property (overlap rule), then lock rows.
  perform pg_advisory_xact_lock(hashtextextended('tenancy-activation:' || v_lease.property_id::text, 0));
  select * into v_tenancy from public.tenancies where id = v_lease.tenancy_id for update;
  perform 1 from public.lease_versions where tenancy_id = v_tenancy.id order by version_no for update;
  select * into v_lease from public.lease_versions where id = p_lease_version_id;

  -- Idempotent: activating the version already in force changes nothing.
  if v_lease.status = 'verified' and v_tenancy.status = 'active' then
    return jsonb_build_object('tenancy', to_jsonb(v_tenancy), 'lease_version', to_jsonb(v_lease), 'already_active', true);
  end if;
  if p_expected_tenancy_version is distinct from v_tenancy.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy', 'current_version', v_tenancy.version));
  end if;
  if p_scope is not null and p_scope not in ('whole_property', 'part') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'scope'));
  end if;
  if p_scope is not null and v_tenancy.status = 'draft' and p_scope <> v_tenancy.scope then
    update public.tenancies set scope = p_scope, updated_by = v_actor where id = v_tenancy.id returning * into v_tenancy;
  end if;

  v_blockers := private.lease_activation_blockers(v_lease.id);
  if jsonb_array_length(v_blockers) > 0 then
    perform private.raise_error(422, 'activation_blocked',
      jsonb_build_object('state', v_blockers -> 0 ->> 'code', 'field', v_blockers -> 0 ->> 'field'));
  end if;

  select jsonb_object_agg(f.field_key, jsonb_build_object('value', f.value_json, 'factId', f.id,
           'source', case when exists (select 1 from public.fact_proposal_evidence e where e.proposal_id = f.proposal_id)
                          then 'document' else 'owner_entered' end))
    into v_terms
    from public.verified_facts f where f.lease_version_id = v_lease.id and f.status = 'current';
  v_start := (v_terms -> 'lease_start' ->> 'value')::date;
  v_end := case when v_terms -> 'term_type' ->> 'value' = 'fixed' then (v_terms -> 'lease_end' ->> 'value')::date end;
  v_amendment := v_tenancy.status = 'active';

  begin
  -- The version it replaces ends the day before.
  for v_prev in
    update public.lease_versions set status = 'superseded', effective_to = v_start - 1, updated_by = v_actor
     where tenancy_id = v_tenancy.id and status = 'verified' returning *
  loop
    perform private.record_change(v_prev.workspace_id, v_prev.property_id, 'user', v_actor,
      'lease_version.superseded', 'lease_version', v_prev.id, v_prev.version, p_correlation_id,
      jsonb_build_object('superseded_by', v_lease.id));
  end loop;

  update public.lease_versions
     set status = 'verified', effective_from = v_start, effective_to = v_end,
         confirmed_terms = jsonb_build_object('schemaVersion', 1, 'terms', v_terms,
           'currency', (select currency from public.properties where id = v_lease.property_id)),
         activated_at = now(), activated_by = v_actor, updated_by = v_actor
   where id = v_lease.id returning * into v_lease;
  perform private.record_change(v_lease.workspace_id, v_lease.property_id, 'user', v_actor,
    'lease_version.activated', 'lease_version', v_lease.id, v_lease.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'version_no', v_lease.version_no, 'amendment', v_amendment));

  update public.tenancies
     set status = 'active', start_on = coalesce(start_on, v_start), end_on = v_end,
         -- A generic upload label becomes the confirmed tenants' names.
         label = case when label = 'Tenancy agreement'
                      then coalesce(nullif(btrim(left((select string_agg(btrim(n), ' & ') from jsonb_array_elements_text(
                             case when jsonb_typeof(v_terms -> 'tenant_names' -> 'value') = 'array' then v_terms -> 'tenant_names' -> 'value' else '[]'::jsonb end) n), 120)), ''), label)
                      else label end,
         activated_at = coalesce(activated_at, now()), activated_by = coalesce(activated_by, v_actor), updated_by = v_actor
   where id = v_tenancy.id returning * into v_tenancy;
  perform private.record_change(v_tenancy.workspace_id, v_tenancy.property_id, 'user', v_actor,
    case when v_amendment then 'tenancy.amended' else 'tenancy.activated' end,
    'tenancy', v_tenancy.id, v_tenancy.version, p_correlation_id,
    jsonb_build_object('lease_version_id', v_lease.id, 'scope', v_tenancy.scope));

  -- Participants from the confirmed tenant names. Exact name matches carry
  -- forward on an amendment; names no longer on the agreement end the day
  -- before it starts.
  select array_agg(btrim(n)) into v_names
    from jsonb_array_elements_text(v_terms -> 'tenant_names' -> 'value') n;
  for v_part in
    update public.tenancy_participants tp
       set status = 'ended', effective_to = greatest(tp.effective_from, v_start - 1), updated_by = v_actor
      from public.parties pa
     where tp.tenancy_id = v_tenancy.id and tp.status = 'active' and pa.id = tp.party_id
       and tp.role in ('leaseholder', 'co_tenant')
       and not (lower(pa.display_name) = any (select lower(x) from unnest(v_names) x))
    returning tp.*
  loop
    perform private.record_change(v_part.workspace_id, v_part.property_id, 'user', v_actor,
      'tenancy_participant.ended', 'tenancy_participant', v_part.id, v_part.version, p_correlation_id,
      jsonb_build_object('tenancy_id', v_tenancy.id));
  end loop;
  v_has_leaseholder := exists (select 1 from public.tenancy_participants
                                where tenancy_id = v_tenancy.id and status = 'active' and role = 'leaseholder');
  foreach v_name in array v_names loop
    if exists (select 1 from public.tenancy_participants tp join public.parties pa on pa.id = tp.party_id
                where tp.tenancy_id = v_tenancy.id and tp.status = 'active' and lower(pa.display_name) = lower(v_name)) then
      continue;
    end if;
    insert into public.parties (workspace_id, kind, display_name, created_by, updated_by)
    values (v_tenancy.workspace_id, 'person', left(v_name, 120), v_actor, v_actor)
    returning * into v_party;
    perform private.record_change(v_party.workspace_id, null, 'user', v_actor,
      'party.created', 'party', v_party.id, v_party.version, p_correlation_id, jsonb_build_object('kind', 'person'));
    insert into public.tenancy_participants (workspace_id, property_id, tenancy_id, party_id, role, effective_from,
      introduced_by_lease_version_id, created_by, updated_by)
    values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, v_party.id,
      case when v_has_leaseholder then 'co_tenant' else 'leaseholder' end, v_start, v_lease.id, v_actor, v_actor)
    returning * into v_part;
    v_has_leaseholder := true;
    perform private.record_change(v_part.workspace_id, v_part.property_id, 'user', v_actor,
      'tenancy_participant.added', 'tenancy_participant', v_part.id, v_part.version, p_correlation_id,
      jsonb_build_object('tenancy_id', v_tenancy.id, 'role', v_part.role));
  end loop;

  update public.lease_intakes set status = 'activated', updated_by = v_actor
   where lease_version_id = v_lease.id and status = 'awaiting_review';
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  return jsonb_build_object('tenancy', to_jsonb(v_tenancy), 'lease_version', to_jsonb(v_lease), 'already_active', false);
end;
$$;


------------------------------------------------------------------------------
-- Ownership, grants, wrappers, readiness
------------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.cmd_record_space_right(uuid, uuid, text, date, text, uuid)',
    'private.cmd_end_space_right(uuid, integer, date, uuid)',
    'private.agent_reserve_model_budget(text, text, text, bigint)',
    'private.agent_settle_model_budget(uuid, bigint)',
    'private.admin_set_model_budget(text, bigint, bigint, text, boolean, text)'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
  execute 'grant execute on function private.cmd_record_space_right(uuid, uuid, text, date, text, uuid) to authenticated';
  execute 'grant execute on function private.cmd_end_space_right(uuid, integer, date, uuid) to authenticated';
  execute 'grant execute on function private.agent_reserve_model_budget(text, text, text, bigint) to service_role';
  execute 'grant execute on function private.agent_settle_model_budget(uuid, bigint) to service_role';
  execute 'grant execute on function private.admin_set_model_budget(text, bigint, bigint, text, boolean, text) to service_role';
end
$$;
revoke create on schema private from property_os_command_owner;

create function public.record_space_right(p_tenancy_id uuid, p_space_id uuid, p_kind text, p_effective_from date default null,
  p_note text default null, p_correlation_id uuid default null)
returns public.tenancy_space_rights language sql security invoker set search_path = ''
as $$ select * from private.cmd_record_space_right(p_tenancy_id, p_space_id, p_kind, p_effective_from, p_note, p_correlation_id) $$;
create function public.end_space_right(p_right_id uuid, p_expected_version integer, p_effective_to date default null, p_correlation_id uuid default null)
returns public.tenancy_space_rights language sql security invoker set search_path = ''
as $$ select * from private.cmd_end_space_right(p_right_id, p_expected_version, p_effective_to, p_correlation_id) $$;
create function public.agent_reserve_model_budget(p_budget_id text, p_operation text, p_model text, p_estimate_micros bigint)
returns uuid language sql security invoker set search_path = ''
as $$ select private.agent_reserve_model_budget(p_budget_id, p_operation, p_model, p_estimate_micros) $$;
create function public.agent_settle_model_budget(p_reservation_id uuid, p_actual_micros bigint default null)
returns void language sql security invoker set search_path = ''
as $$ select private.agent_settle_model_budget(p_reservation_id, p_actual_micros) $$;
create function public.admin_set_model_budget(p_budget_id text, p_daily_limit_micros bigint, p_per_request_limit_micros bigint,
  p_authorized_by text, p_active boolean default true, p_note text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select to_jsonb(private.admin_set_model_budget(p_budget_id, p_daily_limit_micros, p_per_request_limit_micros, p_authorized_by, p_active, p_note)) $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.record_space_right(uuid, uuid, text, date, text, uuid)', 'public.end_space_right(uuid, integer, date, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.agent_reserve_model_budget(text, text, text, bigint)', 'public.agent_settle_model_budget(uuid, bigint)',
                           'public.admin_set_model_budget(text, bigint, bigint, text, boolean, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;


------------------------------------------------------------------------------
-- 4. Lease extraction: finish and fail only under the worker's own claim.
-- A claim older than 30 minutes can be taken by another worker (attempts
-- goes up); the stale worker's late result is then refused, not saved.
------------------------------------------------------------------------------
grant create on schema private to property_os_command_owner;

create function private.agent_require_extraction_claim(p_run_id uuid, p_attempt integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.extraction_runs;
begin
  perform private.require_agent_operation();
  select * into v_run from public.extraction_runs where id = p_run_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'extraction_run'));
  end if;
  if v_run.status <> 'running' or p_attempt is distinct from v_run.attempts then
    perform private.raise_error(409, 'claim_lost', jsonb_build_object('status', v_run.status, 'attempt', v_run.attempts));
  end if;
end;
$$;
alter function private.agent_require_extraction_claim(uuid, integer) owner to property_os_command_owner;
revoke all on function private.agent_require_extraction_claim(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function private.agent_require_extraction_claim(uuid, integer) to service_role;
revoke create on schema private from property_os_command_owner;

create function public.agent_finish_claimed_extraction(p_run_id uuid, p_attempt integer, p_rule_set_id uuid, p_extracted_by jsonb,
  p_terms jsonb, p_sections jsonb default '[]'::jsonb, p_warnings jsonb default '[]'::jsonb)
returns public.extraction_runs language plpgsql security invoker set search_path = ''
as $$
begin
  perform private.agent_require_extraction_claim(p_run_id, p_attempt);
  return private.agent_finish_lease_extraction(p_run_id, p_rule_set_id, p_extracted_by, p_terms, p_sections, p_warnings);
end;
$$;
create function public.agent_fail_claimed_extraction(p_run_id uuid, p_attempt integer, p_error_code text)
returns public.extraction_runs language plpgsql security invoker set search_path = ''
as $$
begin
  perform private.agent_require_extraction_claim(p_run_id, p_attempt);
  return private.agent_fail_extraction(p_run_id, p_error_code);
end;
$$;
revoke all on function public.agent_finish_claimed_extraction(uuid, integer, uuid, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.agent_fail_claimed_extraction(uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.agent_finish_claimed_extraction(uuid, integer, uuid, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.agent_fail_claimed_extraction(uuid, integer, text) to service_role;
-- The unchecked entry points are withdrawn from the agent runtime.
revoke execute on function public.agent_finish_lease_extraction(uuid, uuid, jsonb, jsonb, jsonb, jsonb) from service_role;
revoke execute on function public.agent_fail_extraction(uuid, text) from service_role;

create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-05.rights-and-budget') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
