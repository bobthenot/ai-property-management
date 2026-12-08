-- =============================================================================
-- Urgency the owner can trust (audit 8 December 2026, finding H1). Forward-only.
--
-- 1. maintenance_requests.urgency_source: 'rule' when code backs the urgency
--    (a rule on the tenant's words or the hazard screen), 'model' when only the
--    model's reading raised it, 'owner' when a member set it.
-- 2. The standing rule (send without asking) applies only to 'rule' or 'owner'.
-- 3. Members (editors and above) can set a request's urgency, up or down; the
--    runtime never overwrites an urgency the owner set.
-- 4. The agent's dispatch view carries the source, so a model-only emergency
--    gets normal notice of entry.
-- Existing urgent and emergency requests start as 'model': they wait for the
-- owner until someone confirms them.
-- =============================================================================

alter table public.maintenance_requests
  add column urgency_source text not null default 'model',
  add constraint maintenance_requests_urgency_source_check check (urgency_source in ('rule', 'model', 'owner'));
update public.maintenance_requests set urgency_source = 'rule' where urgency = 'routine';

grant create on schema private to property_os_command_owner;

------------------------------------------------------------------------------
-- 1. The runtime records the source; an owner's urgency is kept
------------------------------------------------------------------------------
create or replace function private.agent_save_maintenance_request(
  p_property_id uuid, p_contact text, p_request jsonb, p_conversation_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.maintenance_requests;
  v_new boolean;
  v_details jsonb := p_request - array['requestId', 'status', 'version', 'openedAt', 'updatedAt', 'loggedAt',
    'language', 'summary', 'category', 'urgency', 'urgencySource', 'spaceIds', 'assetIds'];
  -- The runtime says whether code backs the urgency; it can never claim the owner set it.
  v_source text := case when p_request ->> 'urgencySource' = 'rule' then 'rule' else 'model' end;
  v_state text; v_constraint text; v_column text;
begin
  v_new := not exists (select 1 from public.maintenance_requests where id = (p_request ->> 'requestId')::uuid);
  begin
    insert into public.maintenance_requests (id, workspace_id, property_id, conversation_id, contact_address, status,
      proposal_version, category, urgency, urgency_source, summary, language, space_ids, asset_ids, details, opened_at, logged_at)
    values ((p_request ->> 'requestId')::uuid, v_property.workspace_id, p_property_id, p_conversation_id, p_contact,
      p_request ->> 'status', coalesce((p_request ->> 'version')::integer, 0), p_request ->> 'category',
      p_request ->> 'urgency', v_source, coalesce(p_request ->> 'summary', ''), coalesce(p_request ->> 'language', 'en'),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_request -> 'spaceIds') x), '{}'),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_request -> 'assetIds') x), '{}'),
      v_details, (p_request ->> 'openedAt')::timestamptz, (p_request ->> 'loggedAt')::timestamptz)
    on conflict (id) do update set
      status = excluded.status, proposal_version = excluded.proposal_version, category = excluded.category,
      -- An urgency the owner set stays until the owner changes it.
      urgency = case when public.maintenance_requests.urgency_source = 'owner' then public.maintenance_requests.urgency else excluded.urgency end,
      urgency_source = case when public.maintenance_requests.urgency_source = 'owner' then 'owner' else excluded.urgency_source end,
      summary = excluded.summary, language = excluded.language,
      space_ids = excluded.space_ids, asset_ids = excluded.asset_ids, details = excluded.details,
      logged_at = excluded.logged_at
      where public.maintenance_requests.property_id = p_property_id
    returning * into v_row;
  exception when check_violation or not_null_violation or invalid_text_representation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  if v_row.id is null then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_request'));
  end if;
  perform private.record_change(v_row.workspace_id, p_property_id, 'system', null,
    case when v_new then 'maintenance_request.opened' else 'maintenance_request.updated' end,
    'maintenance_request', v_row.id, v_row.version, null,
    jsonb_build_object('status', v_row.status, 'urgency', v_row.urgency, 'urgency_source', v_row.urgency_source, 'category', v_row.category));
  return v_row.version;
end;
$$;

------------------------------------------------------------------------------
-- 2. The standing rule needs a backed urgency
------------------------------------------------------------------------------
create or replace function private.agent_mandate_approve_outbound_action(p_action_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.outbound_actions;
  v_dispatch public.maintenance_dispatches;
  v_urgency text;
  v_source text;
  v_mandate public.dispatch_mandates;
begin
  perform private.require_agent_operation();
  select * into v_row from public.outbound_actions where id = p_action_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'outbound_action'));
  end if;
  perform private.agent_property(v_row.property_id);
  v_row := private.expire_outbound_action(v_row);
  if v_row.kind <> 'contractor_dispatch' or v_row.subject_kind <> 'maintenance_dispatch' then
    perform private.raise_error(409, 'no_dispatch_mandate', jsonb_build_object('reason', 'kind'));
  end if;
  if v_row.status <> 'awaiting_approval' then
    perform private.raise_error(409, 'action_not_awaiting_approval', jsonb_build_object('state', v_row.status));
  end if;
  if not private.outbound_subject_live(v_row) then
    perform private.raise_error(409, 'action_subject_closed');
  end if;
  select * into v_dispatch from public.maintenance_dispatches where id = v_row.subject_id for update;
  -- The urgency the database holds for the request, never one the runtime passes in.
  select r.urgency, r.urgency_source into v_urgency, v_source from public.maintenance_requests r
   where r.id = v_dispatch.request_id and r.property_id = v_row.property_id;
  -- Only an urgency that code backs (a rule or the hazard screen) or the owner
  -- set can skip approval. A model-only reading of the tenant's words waits.
  if v_source is distinct from 'rule' and v_source is distinct from 'owner' then
    perform private.raise_error(409, 'no_dispatch_mandate', jsonb_build_object('reason', 'urgency_not_backed'));
  end if;
  select * into v_mandate from public.dispatch_mandates
   where property_id = v_row.property_id and revoked_at is null and v_urgency = any (urgencies);
  if not found then
    perform private.raise_error(409, 'no_dispatch_mandate', jsonb_build_object('reason', 'not_covered'));
  end if;
  -- The person who granted it must still be an active owner of the workspace.
  if not exists (select 1 from public.workspace_memberships m
                  where m.workspace_id = v_mandate.workspace_id and m.user_id = v_mandate.granted_by
                    and m.status = 'active' and m.role = 'owner') then
    perform private.raise_error(409, 'no_dispatch_mandate', jsonb_build_object('reason', 'granter_not_owner'));
  end if;
  update public.outbound_actions set status = 'approved', decided_by = v_mandate.granted_by, decided_at = now(),
         decision_note = 'Sent under the owner''s standing rule for ' || v_urgency || ' repairs.'
   where id = v_row.id returning * into v_row;
  perform private.append_dispatch_event(v_dispatch, 'owner_approved',
    jsonb_build_object('action_id', v_row.id, 'mandate_id', v_mandate.id, 'urgency', v_urgency));
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'approval.recorded', 'outbound_action', v_row.id, v_row.version, null,
    jsonb_build_object('decision', v_row.status, 'kind', v_row.kind, 'mandate_id', v_mandate.id, 'urgency', v_urgency));
  return to_jsonb(v_row);
end;
$$;

------------------------------------------------------------------------------
-- 3. Members set a request's urgency
------------------------------------------------------------------------------
create function private.cmd_set_request_urgency(p_request_id uuid, p_urgency text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.maintenance_requests;
  v_old text;
begin
  select * into v_row from public.maintenance_requests where id = p_request_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_request'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  if p_urgency is null or p_urgency not in ('routine', 'urgent', 'emergency') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'urgency'));
  end if;
  select * into v_row from public.maintenance_requests where id = p_request_id for update;
  v_old := v_row.urgency;
  if v_row.urgency = p_urgency and v_row.urgency_source = 'owner' then
    return jsonb_build_object('id', v_row.id, 'urgency', v_row.urgency, 'urgencySource', v_row.urgency_source, 'version', v_row.version);
  end if;
  update public.maintenance_requests set urgency = p_urgency, urgency_source = 'owner'
   where id = p_request_id returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'maintenance_request.urgency_set', 'maintenance_request', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('from', v_old, 'to', v_row.urgency));
  return jsonb_build_object('id', v_row.id, 'urgency', v_row.urgency, 'urgencySource', v_row.urgency_source, 'version', v_row.version);
end;
$$;

alter function private.cmd_set_request_urgency(uuid, text, uuid) owner to property_os_command_owner;
revoke all on function private.cmd_set_request_urgency(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function private.cmd_set_request_urgency(uuid, text, uuid) to authenticated;

------------------------------------------------------------------------------
-- 4. The dispatch view carries the source
------------------------------------------------------------------------------
create or replace function private.maintenance_dispatch_json(p_dispatch_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'dispatchId', d.id,
    'propertyId', d.property_id,
    'requestId', d.request_id,
    'attemptNo', d.attempt_no,
    'contactId', d.contact_id,
    'contactName', d.contact_name,
    'method', d.method,
    'address', d.address,
    'status', d.status,
    'replyCode', d.reply_code,
    'deadlineAt', d.deadline_at,
    'sentAt', d.sent_at,
    'respondedAt', d.responded_at,
    'visitStart', d.visit_start,
    'visitEnd', d.visit_end,
    'noticeHours', d.notice_hours,
    'createdAt', d.created_at,
    'version', d.version,
    'request', jsonb_build_object(
      'summary', r.summary, 'category', r.category, 'urgency', r.urgency, 'urgencySource', r.urgency_source, 'language', r.language,
      'tenantAddress', r.contact_address, 'spaceIds', to_jsonb(r.space_ids), 'assetIds', to_jsonb(r.asset_ids),
      'details', r.details, 'loggedAt', r.logged_at))
  from public.maintenance_dispatches d
  join public.maintenance_requests r on r.id = d.request_id
  where d.id = p_dispatch_id
$$;

revoke create on schema private from property_os_command_owner;

create function public.set_request_urgency(p_request_id uuid, p_urgency text, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_set_request_urgency(p_request_id, p_urgency, p_correlation_id) $$;
revoke all on function public.set_request_urgency(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_request_urgency(uuid, text, uuid) to authenticated;

------------------------------------------------------------------------------
-- Schema contract version
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-10.urgency-source') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
