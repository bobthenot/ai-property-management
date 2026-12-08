-- =============================================================================
-- Tenant complaints (plan 10, docs/plans/10-complaints.md). Forward-only.
--
-- A complaint about another person or a shared space (noise, smoke or smells
-- from another home, a neighbour's behaviour, shared kitchen mess, parking,
-- other people's pets, rubbish). The SMS agent opens it; the owner hears
-- about it through the owner inbox (kind complaint) and sets its status.
--
--   complaint (open -> acknowledged -> resolved | no_action)
--     events (append-only: reported, repeat, acknowledged, resolved, ...)
--
-- Rules the database enforces:
--   - a new report from the same number in the same category within 14 days
--     joins the open complaint instead of opening another;
--   - the agent learns only how many OTHER numbers reported the same category
--     recently, never who; tenants never see each other's complaints;
--   - every complaint is protected activity for 6 months (protected_until):
--     the app warns the owner before a landlord notice, renewal refusal or
--     rent change on that tenancy in the window. It is a warning, not a block.
--
-- Also adds private.contact_tenancy, used by the move-out and renewal
-- migrations that follow.
-- =============================================================================

grant create on schema private to property_os_command_owner;

-- The active tenancy of a tenant's number at this property, or null.
create function private.contact_tenancy(p_property_id uuid, p_address text)
returns uuid
language sql
stable
set search_path = ''
as $$
  select tp.tenancy_id
    from public.channel_contacts cc
    join public.tenancy_participants tp on tp.party_id = cc.party_id and tp.workspace_id = cc.workspace_id
         and tp.property_id = cc.property_id and tp.status = 'active'
    join public.tenancies t on t.id = tp.tenancy_id and t.status = 'active'
   where cc.property_id = p_property_id and cc.address = p_address and cc.role = 'tenant' and cc.status = 'active'
   order by t.start_on desc nulls last
   limit 1
$$;

create table public.tenant_complaints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid,
  conversation_id uuid,
  contact_address text not null,
  category text not null,
  happening_now boolean not null default false,
  location text,
  summary text not null,
  status text not null default 'open',
  report_count integer not null default 1,
  protected_until date not null,
  opened_at timestamptz not null default now(),
  last_reported_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint tenant_complaints_workspace_id_id_key unique (workspace_id, id),
  constraint tenant_complaints_scope_id_key unique (workspace_id, property_id, id),
  constraint tenant_complaints_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint tenant_complaints_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint tenant_complaints_conversation_fkey foreign key (workspace_id, property_id, conversation_id)
    references public.conversations (workspace_id, property_id, id),
  constraint tenant_complaints_contact_check check (private.is_clean_text(contact_address, 3, 254)),
  constraint tenant_complaints_category_check check (category in
    ('noise', 'smoke_smell', 'neighbour_behaviour', 'shared_space', 'parking', 'pets', 'rubbish', 'other')),
  constraint tenant_complaints_location_check check (location is null or private.is_clean_text(location, 1, 200)),
  constraint tenant_complaints_summary_check check (private.is_clean_text(summary, 1, 600)),
  constraint tenant_complaints_status_check check (status in ('open', 'acknowledged', 'resolved', 'no_action')),
  constraint tenant_complaints_resolved_check check ((status in ('resolved', 'no_action')) = (resolved_at is not null)),
  constraint tenant_complaints_note_check check (resolution_note is null or private.is_clean_text(resolution_note, 1, 500)),
  constraint tenant_complaints_count_check check (report_count between 1 and 1000),
  constraint tenant_complaints_version_check check (version >= 1)
);
create index tenant_complaints_repeat_idx on public.tenant_complaints (property_id, contact_address, category, last_reported_at);
create index tenant_complaints_tenancy_idx on public.tenant_complaints (tenancy_id, protected_until);
create trigger tenant_complaints_prevent_scope_change before update on public.tenant_complaints
  for each row execute function private.prevent_scope_change();
create trigger tenant_complaints_touch before update on public.tenant_complaints
  for each row execute function private.touch_version();

create table public.tenant_complaint_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  complaint_id uuid not null,
  event_type text not null,
  actor_kind text not null,
  actor_user_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint tenant_complaint_events_complaint_fkey foreign key (workspace_id, property_id, complaint_id)
    references public.tenant_complaints (workspace_id, property_id, id),
  constraint tenant_complaint_events_type_check check (event_type ~ '^[a-z][a-z_]{2,40}$'),
  constraint tenant_complaint_events_actor_check check (actor_kind in ('agent', 'user')),
  constraint tenant_complaint_events_detail_check check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4096)
);
create index tenant_complaint_events_complaint_idx on public.tenant_complaint_events (complaint_id, created_at);
create trigger tenant_complaint_events_append_only before update or delete on public.tenant_complaint_events
  for each row execute function private.reject_mutation();

do $$
declare
  t text;
begin
  foreach t in array array['tenant_complaints', 'tenant_complaint_events'] loop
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

create function private.complaint_json(p_row public.tenant_complaints)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_row.id, 'propertyId', p_row.property_id, 'tenancyId', p_row.tenancy_id, 'category', p_row.category,
    'happeningNow', p_row.happening_now, 'location', p_row.location, 'summary', p_row.summary, 'status', p_row.status,
    'reportCount', p_row.report_count, 'openedAt', p_row.opened_at, 'lastReportedAt', p_row.last_reported_at,
    'resolvedAt', p_row.resolved_at, 'protectedUntil', p_row.protected_until)
$$;

-- The SMS agent opens a complaint, or adds a repeat report to the open one.
-- p_complaint: {contactAddress, category, summary, happeningNow?, location?, conversationId?}
create function private.agent_open_complaint(p_property_id uuid, p_complaint jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.tenant_complaints;
  v_contact text := btrim(p_complaint ->> 'contactAddress');
  v_category text := p_complaint ->> 'category';
  v_now_flag boolean := coalesce((p_complaint ->> 'happeningNow')::boolean, false);
  v_conversation uuid := nullif(p_complaint ->> 'conversationId', '')::uuid;
  v_others integer;
  v_created boolean := false;
  v_state text; v_constraint text; v_column text;
begin
  if v_conversation is not null and not exists (
       select 1 from public.conversations where id = v_conversation and property_id = p_property_id) then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'conversation'));
  end if;
  select * into v_row from public.tenant_complaints
   where property_id = p_property_id and contact_address = v_contact and category = v_category
     and status in ('open', 'acknowledged') and last_reported_at > now() - interval '14 days'
   order by last_reported_at desc limit 1
   for update;
  if found then
    update public.tenant_complaints set
           report_count = report_count + 1, last_reported_at = now(),
           happening_now = v_now_flag,
           summary = case when private.is_clean_text(p_complaint ->> 'summary', 1, 600) then p_complaint ->> 'summary' else summary end
     where id = v_row.id returning * into v_row;
    insert into public.tenant_complaint_events (workspace_id, property_id, complaint_id, event_type, actor_kind, detail)
    values (v_row.workspace_id, v_row.property_id, v_row.id, 'repeat', 'agent',
      jsonb_build_object('summary', left(p_complaint ->> 'summary', 600), 'happeningNow', v_now_flag));
  else
    begin
      insert into public.tenant_complaints (workspace_id, property_id, tenancy_id, conversation_id, contact_address, category,
        happening_now, location, summary, protected_until)
      values (v_property.workspace_id, p_property_id, private.contact_tenancy(p_property_id, v_contact), v_conversation, v_contact,
        v_category, v_now_flag, nullif(btrim(p_complaint ->> 'location'), ''), btrim(p_complaint ->> 'summary'),
        (now() + interval '6 months')::date)
      returning * into v_row;
    exception when check_violation or not_null_violation or foreign_key_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.agent_constraint_error(v_state, v_constraint, v_column);
    end;
    v_created := true;
    insert into public.tenant_complaint_events (workspace_id, property_id, complaint_id, event_type, actor_kind, detail)
    values (v_row.workspace_id, v_row.property_id, v_row.id, 'reported', 'agent',
      jsonb_build_object('category', v_row.category, 'happeningNow', v_now_flag));
    perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
      'complaint.opened', 'tenant_complaint', v_row.id, v_row.version, null,
      jsonb_build_object('category', v_row.category));
  end if;
  -- Other numbers that reported the same kind of thing in 14 days: a count only.
  select count(distinct contact_address) into v_others from public.tenant_complaints
   where property_id = p_property_id and category = v_category and contact_address <> v_contact
     and last_reported_at > now() - interval '14 days';
  return jsonb_build_object('created', v_created, 'complaint', private.complaint_json(v_row), 'otherReporters', v_others);
end;
$$;

-- "Any update?" from the tenant who reported it. Another number gets 404.
create function private.agent_complaint_status(p_property_id uuid, p_complaint_id uuid, p_contact text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.tenant_complaints;
begin
  select * into v_row from public.tenant_complaints
   where id = p_complaint_id and property_id = v_property.id and contact_address = p_contact;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'complaint'));
  end if;
  return private.complaint_json(v_row);
end;
$$;

-- The owner moves a complaint on (acknowledged, resolved, no_action).
create function private.cmd_update_complaint(p_complaint_id uuid, p_status text, p_note text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.tenant_complaints;
begin
  select * into v_row from public.tenant_complaints where id = p_complaint_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'complaint'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  if p_status not in ('acknowledged', 'resolved', 'no_action') then
    perform private.raise_error(422, 'invalid_status');
  end if;
  if v_row.status in ('resolved', 'no_action') then
    perform private.raise_error(409, 'complaint_closed');
  end if;
  if p_note is not null and not private.is_clean_text(p_note, 1, 500) then
    perform private.raise_error(422, 'invalid_note');
  end if;
  update public.tenant_complaints set status = p_status,
         resolved_at = case when p_status in ('resolved', 'no_action') then now() end,
         resolution_note = coalesce(p_note, resolution_note), updated_by = v_actor
   where id = v_row.id returning * into v_row;
  insert into public.tenant_complaint_events (workspace_id, property_id, complaint_id, event_type, actor_kind, actor_user_id, detail)
  values (v_row.workspace_id, v_row.property_id, v_row.id, p_status, 'user', v_actor,
    case when p_note is null then '{}'::jsonb else jsonb_build_object('note', p_note) end);
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'complaint.' || p_status, 'tenant_complaint', v_row.id, v_row.version, p_correlation_id, '{}'::jsonb);
  return private.complaint_json(v_row);
end;
$$;

alter function private.contact_tenancy(uuid, text) owner to property_os_command_owner;
alter function private.complaint_json(public.tenant_complaints) owner to property_os_command_owner;
alter function private.agent_open_complaint(uuid, jsonb) owner to property_os_command_owner;
alter function private.agent_complaint_status(uuid, uuid, text) owner to property_os_command_owner;
alter function private.cmd_update_complaint(uuid, text, text, uuid) owner to property_os_command_owner;

revoke all on function private.contact_tenancy(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.complaint_json(public.tenant_complaints) from public, anon, authenticated, service_role;
revoke all on function private.agent_open_complaint(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.agent_complaint_status(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.cmd_update_complaint(uuid, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function private.agent_open_complaint(uuid, jsonb) to service_role;
grant execute on function private.agent_complaint_status(uuid, uuid, text) to service_role;
grant execute on function private.cmd_update_complaint(uuid, text, text, uuid) to authenticated;
revoke create on schema private from property_os_command_owner;

create function public.agent_open_complaint(p_property_id uuid, p_complaint jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_open_complaint(p_property_id, p_complaint) $$;
create function public.agent_complaint_status(p_property_id uuid, p_complaint_id uuid, p_contact text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_complaint_status(p_property_id, p_complaint_id, p_contact) $$;
create function public.update_complaint(p_complaint_id uuid, p_status text, p_note text default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_update_complaint(p_complaint_id, p_status, p_note, p_correlation_id) $$;

revoke all on function public.agent_open_complaint(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.agent_complaint_status(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.update_complaint(uuid, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.agent_open_complaint(uuid, jsonb) to service_role;
grant execute on function public.agent_complaint_status(uuid, uuid, text) to service_role;
grant execute on function public.update_complaint(uuid, text, text, uuid) to authenticated;
