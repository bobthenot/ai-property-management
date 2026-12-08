-- =============================================================================
-- No stuck dispatches (audit 8 December 2026, findings H2 and M10). Forward-only.
--
-- 1. agent_sweep_stuck_dispatches: an action still "executing" after N
--    minutes (the runtime stopped mid-send) becomes "unknown" so the owner can
--    settle it; an attempt left "awaiting_owner" with no live action (the
--    runtime stopped between opening it and asking for approval) is closed as
--    failed. Both are returned so the runtime tells the owner and moves on.
-- 2. The reply deadline is set in the database when a send is confirmed,
--    so confirming an "unknown" send no longer times the contractor out at once.
-- =============================================================================

grant create on schema private to property_os_command_owner;

create or replace function private.apply_dispatch_outcome(p_action public.outbound_actions)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_d public.maintenance_dispatches;
  v_urgency text;
begin
  if p_action.subject_kind <> 'maintenance_dispatch' or p_action.status not in ('confirmed', 'failed') then
    return;
  end if;
  select * into v_d from public.maintenance_dispatches where id = p_action.subject_id for update;
  if v_d.id is null or v_d.status <> 'awaiting_owner' then
    return;
  end if;
  select r.urgency into v_urgency from public.maintenance_requests r where r.id = v_d.request_id;
  -- The reply deadline starts when the offer actually went out (audit M10),
  -- including when an owner confirms an "unknown" send later.
  update public.maintenance_dispatches
     set status = case when p_action.status = 'confirmed' then 'sent' else 'failed' end,
         sent_at = case when p_action.status = 'confirmed' then now() else sent_at end,
         deadline_at = case when p_action.status = 'confirmed'
                            then now() + case v_urgency when 'emergency' then interval '15 minutes'
                                                        when 'urgent' then interval '2 hours'
                                                        else interval '24 hours' end
                            else deadline_at end
   where id = v_d.id returning * into v_d;
  perform private.append_dispatch_event(v_d, case when p_action.status = 'confirmed' then 'sent' else 'send_failed' end,
    jsonb_build_object('action_id', p_action.id));
end;
$$;

create function private.agent_sweep_stuck_dispatches(p_property_id uuid, p_stale_minutes integer default 10)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action public.outbound_actions;
  v_d public.maintenance_dispatches;
  v_unknown jsonb := '[]'::jsonb;
  v_orphans jsonb := '[]'::jsonb;
  v_cutoff timestamptz;
begin
  perform private.require_agent_operation();
  perform private.agent_property(p_property_id);
  if p_stale_minutes is null or p_stale_minutes < 2 or p_stale_minutes > 1440 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'stale_minutes'));
  end if;
  v_cutoff := now() - make_interval(mins => p_stale_minutes);

  for v_action in
    select * from public.outbound_actions
     where property_id = p_property_id and status = 'executing' and coalesce(execution_started_at, updated_at) <= v_cutoff
     for update skip locked
  loop
    update public.outbound_actions set status = 'unknown', outcome_at = now(), failure_code = 'runtime_interrupted'
     where id = v_action.id returning * into v_action;
    perform private.record_change(v_action.workspace_id, v_action.property_id, 'system', null,
      'action.delivery_updated', 'outbound_action', v_action.id, v_action.version, null,
      jsonb_build_object('kind', v_action.kind, 'outcome', 'unknown', 'reason', 'runtime_interrupted'));
    v_unknown := v_unknown || jsonb_build_object('actionId', v_action.id, 'kind', v_action.kind,
      'subjectKind', v_action.subject_kind, 'subjectId', v_action.subject_id,
      'dispatch', case when v_action.subject_kind = 'maintenance_dispatch' then private.maintenance_dispatch_json(v_action.subject_id) end);
  end loop;

  for v_d in
    select d.* from public.maintenance_dispatches d
     where d.property_id = p_property_id and d.status = 'awaiting_owner' and d.created_at <= v_cutoff
       and not exists (select 1 from public.outbound_actions a
                        where a.subject_kind = 'maintenance_dispatch' and a.subject_id = d.id
                          and a.status in ('proposed', 'awaiting_approval', 'approved', 'executing', 'unknown'))
     for update of d skip locked
  loop
    update public.maintenance_dispatches set status = 'failed', deadline_at = null
     where id = v_d.id returning * into v_d;
    perform private.append_dispatch_event(v_d, 'send_failed', jsonb_build_object('reason', 'no_approval_request'));
    v_orphans := v_orphans || private.maintenance_dispatch_json(v_d.id);
  end loop;

  return jsonb_build_object('unknownActions', v_unknown, 'orphanedDispatches', v_orphans);
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'private.apply_dispatch_outcome(public.outbound_actions)',
    'private.agent_sweep_stuck_dispatches(uuid, integer)'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
  execute 'grant execute on function private.agent_sweep_stuck_dispatches(uuid, integer) to service_role';
end
$$;
revoke create on schema private from property_os_command_owner;

create function public.agent_sweep_stuck_dispatches(p_property_id uuid, p_stale_minutes integer default 10)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_sweep_stuck_dispatches(p_property_id, p_stale_minutes) $$;
revoke all on function public.agent_sweep_stuck_dispatches(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.agent_sweep_stuck_dispatches(uuid, integer) to service_role;

------------------------------------------------------------------------------
-- Schema contract version
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-10.dispatch-sweeper') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
