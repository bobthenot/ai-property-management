-- =============================================================================
-- Renewal requests (plan 12, docs/plans/12-renewal-requests.md). Forward-only.
--
-- A tenant texts that they want to stay on. The SMS agent records the request,
-- the term they want and any question (such as rent), and the owner hears
-- about it through the owner inbox (kind renewal_request). The agent never
-- quotes rent, says whether the owner will renew, or negotiates.
--
--   request (requested -> offered -> accepted | declined;
--            or not_renewing | withdrawn)
--     events (append-only)
--
-- The lease itself is renewed by the owner with the existing renewal flow
-- (a new lease version); this table only carries the conversation.
-- =============================================================================

grant create on schema private to property_os_command_owner;

create table public.renewal_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid,
  conversation_id uuid,
  contact_address text not null,
  initiated_by text not null default 'tenant',
  term_wanted text,
  tenant_questions text,
  lease_ends_on date,
  status text not null default 'requested',
  owner_note text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint renewal_requests_workspace_id_id_key unique (workspace_id, id),
  constraint renewal_requests_scope_id_key unique (workspace_id, property_id, id),
  constraint renewal_requests_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint renewal_requests_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint renewal_requests_conversation_fkey foreign key (workspace_id, property_id, conversation_id)
    references public.conversations (workspace_id, property_id, id),
  constraint renewal_requests_contact_check check (private.is_clean_text(contact_address, 3, 254)),
  constraint renewal_requests_initiated_check check (initiated_by in ('tenant', 'owner')),
  constraint renewal_requests_term_check check (term_wanted is null or private.is_clean_text(term_wanted, 1, 200)),
  constraint renewal_requests_questions_check check (tenant_questions is null or private.is_clean_text(tenant_questions, 1, 1000)),
  constraint renewal_requests_status_check check (status in ('requested', 'offered', 'accepted', 'declined', 'not_renewing', 'withdrawn')),
  constraint renewal_requests_decided_check check ((status in ('accepted', 'declined', 'not_renewing', 'withdrawn')) = (decided_at is not null)),
  constraint renewal_requests_note_check check (owner_note is null or private.is_clean_text(owner_note, 1, 500)),
  constraint renewal_requests_version_check check (version >= 1)
);
create unique index renewal_requests_one_open_idx on public.renewal_requests (property_id, contact_address)
  where status in ('requested', 'offered');
create trigger renewal_requests_prevent_scope_change before update on public.renewal_requests
  for each row execute function private.prevent_scope_change();
create trigger renewal_requests_touch before update on public.renewal_requests
  for each row execute function private.touch_version();

create table public.renewal_request_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  request_id uuid not null,
  event_type text not null,
  actor_kind text not null,
  actor_user_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint renewal_request_events_request_fkey foreign key (workspace_id, property_id, request_id)
    references public.renewal_requests (workspace_id, property_id, id),
  constraint renewal_request_events_type_check check (event_type ~ '^[a-z][a-z_]{2,40}$'),
  constraint renewal_request_events_actor_check check (actor_kind in ('agent', 'user')),
  constraint renewal_request_events_detail_check check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4096)
);
create index renewal_request_events_request_idx on public.renewal_request_events (request_id, created_at);
create trigger renewal_request_events_append_only before update or delete on public.renewal_request_events
  for each row execute function private.reject_mutation();

do $$
declare
  t text;
begin
  foreach t in array array['renewal_requests', 'renewal_request_events'] loop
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

create function private.renewal_json(p_row public.renewal_requests)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_row.id, 'propertyId', p_row.property_id, 'tenancyId', p_row.tenancy_id, 'initiatedBy', p_row.initiated_by,
    'termWanted', p_row.term_wanted, 'tenantQuestions', p_row.tenant_questions, 'leaseEndsOn', p_row.lease_ends_on,
    'status', p_row.status, 'createdAt', p_row.created_at, 'decidedAt', p_row.decided_at)
$$;

-- Opens the tenant's renewal request, or adds to their open one.
-- p_request: {contactAddress, termWanted?, question?, conversationId?}
create function private.agent_open_renewal_request(p_property_id uuid, p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.renewal_requests;
  v_contact text := btrim(p_request ->> 'contactAddress');
  v_conversation uuid := nullif(p_request ->> 'conversationId', '')::uuid;
  v_term text := nullif(btrim(p_request ->> 'termWanted'), '');
  v_question text := nullif(btrim(p_request ->> 'question'), '');
  v_tenancy uuid;
  v_created boolean := false;
  v_state text; v_constraint text; v_column text;
begin
  if v_conversation is not null and not exists (
       select 1 from public.conversations where id = v_conversation and property_id = p_property_id) then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'conversation'));
  end if;
  select * into v_row from public.renewal_requests
   where property_id = p_property_id and contact_address = v_contact and status in ('requested', 'offered') for update;
  begin
    if found then
      update public.renewal_requests set term_wanted = coalesce(v_term, term_wanted),
             tenant_questions = case when v_question is null then tenant_questions
                                     else left(concat_ws(' | ', tenant_questions, v_question), 1000) end
       where id = v_row.id returning * into v_row;
      insert into public.renewal_request_events (workspace_id, property_id, request_id, event_type, actor_kind, detail)
      values (v_row.workspace_id, v_row.property_id, v_row.id, 'tenant_added', 'agent',
        jsonb_strip_nulls(jsonb_build_object('termWanted', v_term, 'question', left(v_question, 500))));
    else
      v_tenancy := private.contact_tenancy(p_property_id, v_contact);
      insert into public.renewal_requests (workspace_id, property_id, tenancy_id, conversation_id, contact_address,
        term_wanted, tenant_questions, lease_ends_on)
      values (v_property.workspace_id, p_property_id, v_tenancy, v_conversation, v_contact, v_term, left(v_question, 1000),
        (select end_on from public.tenancies where id = v_tenancy))
      returning * into v_row;
      v_created := true;
      insert into public.renewal_request_events (workspace_id, property_id, request_id, event_type, actor_kind)
      values (v_row.workspace_id, v_row.property_id, v_row.id, 'requested', 'agent');
      perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
        'renewal_request.opened', 'renewal_request', v_row.id, v_row.version, null, '{}'::jsonb);
    end if;
  exception when check_violation or not_null_violation or foreign_key_violation or unique_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  return jsonb_build_object('created', v_created, 'request', private.renewal_json(v_row));
end;
$$;

-- The tenant's answer to an offer the owner made (accepted or declined).
create function private.agent_record_renewal_reply(p_property_id uuid, p_request_id uuid, p_contact text, p_reply text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.renewal_requests;
begin
  if p_reply not in ('accepted', 'declined') then
    perform private.raise_error(422, 'invalid_reply');
  end if;
  update public.renewal_requests set status = p_reply, decided_at = now()
   where id = p_request_id and property_id = v_property.id and contact_address = p_contact and status = 'offered'
  returning * into v_row;
  if not found then
    perform private.raise_error(409, 'no_open_offer');
  end if;
  insert into public.renewal_request_events (workspace_id, property_id, request_id, event_type, actor_kind)
  values (v_row.workspace_id, v_row.property_id, v_row.id, 'tenant_' || p_reply, 'agent');
  return private.renewal_json(v_row);
end;
$$;

create function private.agent_renewal_status(p_property_id uuid, p_request_id uuid, p_contact text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.renewal_requests;
begin
  select * into v_row from public.renewal_requests
   where id = p_request_id and property_id = v_property.id and contact_address = p_contact;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'renewal_request'));
  end if;
  return private.renewal_json(v_row);
end;
$$;

-- The owner's answer: offered (an offer text follows as an approved tenant
-- message), not_renewing, or withdrawn.
create function private.cmd_answer_renewal_request(p_request_id uuid, p_status text, p_note text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.renewal_requests;
begin
  select * into v_row from public.renewal_requests where id = p_request_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'renewal_request'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  if p_status not in ('offered', 'not_renewing', 'withdrawn') then
    perform private.raise_error(422, 'invalid_status');
  end if;
  if v_row.status not in ('requested', 'offered') then
    perform private.raise_error(409, 'renewal_request_closed', jsonb_build_object('state', v_row.status));
  end if;
  if p_note is not null and not private.is_clean_text(p_note, 1, 500) then
    perform private.raise_error(422, 'invalid_note');
  end if;
  update public.renewal_requests set status = p_status, owner_note = coalesce(p_note, owner_note), updated_by = v_actor,
         decided_at = case when p_status = 'offered' then null else now() end
   where id = v_row.id returning * into v_row;
  insert into public.renewal_request_events (workspace_id, property_id, request_id, event_type, actor_kind, actor_user_id)
  values (v_row.workspace_id, v_row.property_id, v_row.id, 'owner_' || p_status, 'user', v_actor);
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'renewal_request.' || p_status, 'renewal_request', v_row.id, v_row.version, p_correlation_id, '{}'::jsonb);
  return private.renewal_json(v_row);
end;
$$;

alter function private.renewal_json(public.renewal_requests) owner to property_os_command_owner;
alter function private.agent_open_renewal_request(uuid, jsonb) owner to property_os_command_owner;
alter function private.agent_record_renewal_reply(uuid, uuid, text, text) owner to property_os_command_owner;
alter function private.agent_renewal_status(uuid, uuid, text) owner to property_os_command_owner;
alter function private.cmd_answer_renewal_request(uuid, text, text, uuid) owner to property_os_command_owner;

do $$
declare
  f text;
begin
  foreach f in array array['private.renewal_json(public.renewal_requests)', 'private.agent_open_renewal_request(uuid, jsonb)',
    'private.agent_record_renewal_reply(uuid, uuid, text, text)', 'private.agent_renewal_status(uuid, uuid, text)',
    'private.cmd_answer_renewal_request(uuid, text, text, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end
$$;
grant execute on function private.agent_open_renewal_request(uuid, jsonb) to service_role;
grant execute on function private.agent_record_renewal_reply(uuid, uuid, text, text) to service_role;
grant execute on function private.agent_renewal_status(uuid, uuid, text) to service_role;
grant execute on function private.cmd_answer_renewal_request(uuid, text, text, uuid) to authenticated;
revoke create on schema private from property_os_command_owner;

create function public.agent_open_renewal_request(p_property_id uuid, p_request jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_open_renewal_request(p_property_id, p_request) $$;
create function public.agent_record_renewal_reply(p_property_id uuid, p_request_id uuid, p_contact text, p_reply text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_record_renewal_reply(p_property_id, p_request_id, p_contact, p_reply) $$;
create function public.agent_renewal_status(p_property_id uuid, p_request_id uuid, p_contact text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_renewal_status(p_property_id, p_request_id, p_contact) $$;
create function public.answer_renewal_request(p_request_id uuid, p_status text, p_note text default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_answer_renewal_request(p_request_id, p_status, p_note, p_correlation_id) $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.agent_open_renewal_request(uuid, jsonb)', 'public.agent_record_renewal_reply(uuid, uuid, text, text)',
    'public.agent_renewal_status(uuid, uuid, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  execute 'revoke all on function public.answer_renewal_request(uuid, text, text, uuid) from public, anon, authenticated, service_role';
  execute 'grant execute on function public.answer_renewal_request(uuid, text, text, uuid) to authenticated';
end
$$;
