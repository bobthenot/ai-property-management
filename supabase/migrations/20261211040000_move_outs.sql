-- =============================================================================
-- Move-outs (plan 11, docs/plans/11-move-out.md). Forward-only.
--
-- A tenant texts that they want to leave. The SMS agent records the date they
-- asked for and the earliest date the lease's notice rule allows (worked out
-- in code, src/intelligence/tenant-cases/move-out.ts), and the owner hears
-- about it through the owner inbox (kind move_out_notice).
--
--   move-out (intent -> notice_confirmed -> completed | cancelled)
--     events (append-only)
--
-- A text is never the tenant's notice: only the owner's confirmation in the
-- app records a tenancy_notices row (given_by tenant), in the same
-- transaction, through the existing command.
-- =============================================================================

grant create on schema private to property_os_command_owner;

create table public.move_outs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid,
  conversation_id uuid,
  contact_address text not null,
  initiated_by text not null default 'tenant',
  requested_date date,
  earliest_valid_date date,
  early boolean not null default false,
  status text not null default 'intent',
  notice_id uuid,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint move_outs_workspace_id_id_key unique (workspace_id, id),
  constraint move_outs_scope_id_key unique (workspace_id, property_id, id),
  constraint move_outs_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint move_outs_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint move_outs_conversation_fkey foreign key (workspace_id, property_id, conversation_id)
    references public.conversations (workspace_id, property_id, id),
  constraint move_outs_notice_fkey foreign key (workspace_id, property_id, notice_id)
    references public.tenancy_notices (workspace_id, property_id, id),
  constraint move_outs_contact_check check (private.is_clean_text(contact_address, 3, 254)),
  constraint move_outs_initiated_check check (initiated_by in ('tenant', 'landlord')),
  constraint move_outs_status_check check (status in ('intent', 'notice_confirmed', 'completed', 'cancelled')),
  constraint move_outs_confirmed_check check ((status in ('notice_confirmed', 'completed')) = (notice_id is not null and confirmed_at is not null)),
  constraint move_outs_cancelled_check check ((status = 'cancelled') = (cancelled_at is not null)),
  constraint move_outs_note_check check (note is null or private.is_clean_text(note, 1, 500)),
  constraint move_outs_version_check check (version >= 1)
);
-- One open move-out per number at a property.
create unique index move_outs_one_open_idx on public.move_outs (property_id, contact_address) where status = 'intent';
create trigger move_outs_prevent_scope_change before update on public.move_outs
  for each row execute function private.prevent_scope_change();
create trigger move_outs_touch before update on public.move_outs
  for each row execute function private.touch_version();

create table public.move_out_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  move_out_id uuid not null,
  event_type text not null,
  actor_kind text not null,
  actor_user_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint move_out_events_move_out_fkey foreign key (workspace_id, property_id, move_out_id)
    references public.move_outs (workspace_id, property_id, id),
  constraint move_out_events_type_check check (event_type ~ '^[a-z][a-z_]{2,40}$'),
  constraint move_out_events_actor_check check (actor_kind in ('agent', 'user')),
  constraint move_out_events_detail_check check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4096)
);
create index move_out_events_move_out_idx on public.move_out_events (move_out_id, created_at);
create trigger move_out_events_append_only before update or delete on public.move_out_events
  for each row execute function private.reject_mutation();

do $$
declare
  t text;
begin
  foreach t in array array['move_outs', 'move_out_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('grant select, insert, update on table public.%I to property_os_command_owner', t);
    execute format('create policy %I on public.%I for select to authenticated using (workspace_id = any ((select private.my_workspace_ids())::uuid[]))',
      t || '_select_member', t);
    execute format('create policy %I on public.%I for all to property_os_command_owner using (true) with check (true)',
      t || '_command_owner', t);
  end loop;
end
$$;

create function private.move_out_json(p_row public.move_outs)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_row.id, 'propertyId', p_row.property_id, 'tenancyId', p_row.tenancy_id, 'initiatedBy', p_row.initiated_by,
    'requestedDate', p_row.requested_date, 'earliestValidDate', p_row.earliest_valid_date, 'early', p_row.early,
    'status', p_row.status, 'noticeId', p_row.notice_id, 'confirmedAt', p_row.confirmed_at, 'createdAt', p_row.created_at)
$$;

-- Opens the tenant's move-out, or updates the dates on their open one.
-- p_move: {contactAddress, requestedDate?, earliestValidDate?, early?, conversationId?}
create function private.agent_open_move_out(p_property_id uuid, p_move jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.move_outs;
  v_contact text := btrim(p_move ->> 'contactAddress');
  v_conversation uuid := nullif(p_move ->> 'conversationId', '')::uuid;
  v_requested date := nullif(p_move ->> 'requestedDate', '')::date;
  v_earliest date := nullif(p_move ->> 'earliestValidDate', '')::date;
  v_early boolean := coalesce((p_move ->> 'early')::boolean, false);
  v_created boolean := false;
  v_state text; v_constraint text; v_column text;
begin
  if v_conversation is not null and not exists (
       select 1 from public.conversations where id = v_conversation and property_id = p_property_id) then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'conversation'));
  end if;
  select * into v_row from public.move_outs
   where property_id = p_property_id and contact_address = v_contact and status = 'intent' for update;
  if found then
    update public.move_outs set requested_date = coalesce(v_requested, requested_date),
           earliest_valid_date = coalesce(v_earliest, earliest_valid_date), early = v_early
     where id = v_row.id returning * into v_row;
    insert into public.move_out_events (workspace_id, property_id, move_out_id, event_type, actor_kind, detail)
    values (v_row.workspace_id, v_row.property_id, v_row.id, 'date_given', 'agent',
      jsonb_build_object('requestedDate', v_requested, 'earliestValidDate', v_earliest, 'early', v_early));
  else
    begin
      insert into public.move_outs (workspace_id, property_id, tenancy_id, conversation_id, contact_address, requested_date,
        earliest_valid_date, early)
      values (v_property.workspace_id, p_property_id, private.contact_tenancy(p_property_id, v_contact), v_conversation,
        v_contact, v_requested, v_earliest, v_early)
      returning * into v_row;
    exception when check_violation or not_null_violation or foreign_key_violation or unique_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.agent_constraint_error(v_state, v_constraint, v_column);
    end;
    v_created := true;
    insert into public.move_out_events (workspace_id, property_id, move_out_id, event_type, actor_kind, detail)
    values (v_row.workspace_id, v_row.property_id, v_row.id, 'intent', 'agent',
      jsonb_build_object('requestedDate', v_requested, 'earliestValidDate', v_earliest, 'early', v_early));
    perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
      'move_out.intent', 'move_out', v_row.id, v_row.version, null, '{}'::jsonb);
  end if;
  return jsonb_build_object('created', v_created, 'moveOut', private.move_out_json(v_row));
end;
$$;

-- The tenant changed their mind before the owner confirmed anything.
create function private.agent_cancel_move_out(p_property_id uuid, p_move_out_id uuid, p_contact text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.move_outs;
begin
  update public.move_outs set status = 'cancelled', cancelled_at = now()
   where id = p_move_out_id and property_id = v_property.id and contact_address = p_contact and status = 'intent'
  returning * into v_row;
  if not found then
    perform private.raise_error(409, 'move_out_not_open');
  end if;
  insert into public.move_out_events (workspace_id, property_id, move_out_id, event_type, actor_kind)
  values (v_row.workspace_id, v_row.property_id, v_row.id, 'cancelled_by_tenant', 'agent');
  return private.move_out_json(v_row);
end;
$$;

create function private.agent_move_out_status(p_property_id uuid, p_move_out_id uuid, p_contact text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.move_outs;
begin
  select * into v_row from public.move_outs
   where id = p_move_out_id and property_id = v_property.id and contact_address = p_contact;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'move_out'));
  end if;
  return private.move_out_json(v_row);
end;
$$;

-- The owner confirms the tenant's notice: records the tenancy notice (given by
-- the tenant) in the same transaction. Owner or editor, signed in.
create function private.cmd_confirm_move_out_notice(
  p_move_out_id uuid, p_tenancy_id uuid, p_given_on date, p_ends_on date, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.move_outs;
  v_notice public.tenancy_notices;
begin
  select * into v_row from public.move_outs where id = p_move_out_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'move_out'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  if v_row.status <> 'intent' then
    perform private.raise_error(409, 'move_out_not_open', jsonb_build_object('state', v_row.status));
  end if;
  if v_row.tenancy_id is not null and p_tenancy_id is distinct from v_row.tenancy_id then
    perform private.raise_error(422, 'tenancy_mismatch');
  end if;
  if not exists (select 1 from public.tenancies where id = p_tenancy_id and property_id = v_row.property_id) then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'tenancy'));
  end if;
  v_notice := private.cmd_record_tenancy_notice(p_tenancy_id, 'tenant', p_given_on, p_ends_on,
    'Tenant asked by text to move out; confirmed by the owner', null, p_correlation_id);
  update public.move_outs set status = 'notice_confirmed', tenancy_id = p_tenancy_id, notice_id = v_notice.id,
         confirmed_at = now(), updated_by = v_actor
   where id = v_row.id returning * into v_row;
  insert into public.move_out_events (workspace_id, property_id, move_out_id, event_type, actor_kind, actor_user_id, detail)
  values (v_row.workspace_id, v_row.property_id, v_row.id, 'notice_confirmed', 'user', v_actor,
    jsonb_build_object('endsOn', p_ends_on, 'noticeId', v_notice.id));
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'move_out.notice_confirmed', 'move_out', v_row.id, v_row.version, p_correlation_id, '{}'::jsonb);
  return private.move_out_json(v_row);
end;
$$;

-- The owner closes a move-out: completed (keys back) or cancelled.
create function private.cmd_close_move_out(p_move_out_id uuid, p_status text, p_note text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.move_outs;
begin
  select * into v_row from public.move_outs where id = p_move_out_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'move_out'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  if p_status = 'completed' and v_row.status <> 'notice_confirmed' then
    perform private.raise_error(409, 'notice_not_confirmed');
  elsif p_status = 'cancelled' and v_row.status not in ('intent', 'notice_confirmed') then
    perform private.raise_error(409, 'move_out_closed');
  elsif p_status not in ('completed', 'cancelled') then
    perform private.raise_error(422, 'invalid_status');
  end if;
  if p_note is not null and not private.is_clean_text(p_note, 1, 500) then
    perform private.raise_error(422, 'invalid_note');
  end if;
  update public.move_outs set status = p_status, cancelled_at = case when p_status = 'cancelled' then now() end,
         note = coalesce(p_note, note), updated_by = v_actor,
         notice_id = case when p_status = 'cancelled' then null else notice_id end,
         confirmed_at = case when p_status = 'cancelled' then null else confirmed_at end
   where id = v_row.id returning * into v_row;
  insert into public.move_out_events (workspace_id, property_id, move_out_id, event_type, actor_kind, actor_user_id)
  values (v_row.workspace_id, v_row.property_id, v_row.id, p_status, 'user', v_actor);
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'move_out.' || p_status, 'move_out', v_row.id, v_row.version, p_correlation_id, '{}'::jsonb);
  return private.move_out_json(v_row);
end;
$$;

alter function private.move_out_json(public.move_outs) owner to property_os_command_owner;
alter function private.agent_open_move_out(uuid, jsonb) owner to property_os_command_owner;
alter function private.agent_cancel_move_out(uuid, uuid, text) owner to property_os_command_owner;
alter function private.agent_move_out_status(uuid, uuid, text) owner to property_os_command_owner;
alter function private.cmd_confirm_move_out_notice(uuid, uuid, date, date, uuid) owner to property_os_command_owner;
alter function private.cmd_close_move_out(uuid, text, text, uuid) owner to property_os_command_owner;

do $$
declare
  f text;
begin
  foreach f in array array['private.move_out_json(public.move_outs)', 'private.agent_open_move_out(uuid, jsonb)',
    'private.agent_cancel_move_out(uuid, uuid, text)', 'private.agent_move_out_status(uuid, uuid, text)',
    'private.cmd_confirm_move_out_notice(uuid, uuid, date, date, uuid)', 'private.cmd_close_move_out(uuid, text, text, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end
$$;
grant execute on function private.agent_open_move_out(uuid, jsonb) to service_role;
grant execute on function private.agent_cancel_move_out(uuid, uuid, text) to service_role;
grant execute on function private.agent_move_out_status(uuid, uuid, text) to service_role;
grant execute on function private.cmd_confirm_move_out_notice(uuid, uuid, date, date, uuid) to authenticated;
grant execute on function private.cmd_close_move_out(uuid, text, text, uuid) to authenticated;
revoke create on schema private from property_os_command_owner;

create function public.agent_open_move_out(p_property_id uuid, p_move jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_open_move_out(p_property_id, p_move) $$;
create function public.agent_cancel_move_out(p_property_id uuid, p_move_out_id uuid, p_contact text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_cancel_move_out(p_property_id, p_move_out_id, p_contact) $$;
create function public.agent_move_out_status(p_property_id uuid, p_move_out_id uuid, p_contact text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_move_out_status(p_property_id, p_move_out_id, p_contact) $$;
create function public.confirm_move_out_notice(p_move_out_id uuid, p_tenancy_id uuid, p_given_on date, p_ends_on date,
  p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_confirm_move_out_notice(p_move_out_id, p_tenancy_id, p_given_on, p_ends_on, p_correlation_id) $$;
create function public.close_move_out(p_move_out_id uuid, p_status text, p_note text default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_close_move_out(p_move_out_id, p_status, p_note, p_correlation_id) $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.agent_open_move_out(uuid, jsonb)', 'public.agent_cancel_move_out(uuid, uuid, text)',
    'public.agent_move_out_status(uuid, uuid, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array['public.confirm_move_out_notice(uuid, uuid, date, date, uuid)',
    'public.close_move_out(uuid, text, text, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;
