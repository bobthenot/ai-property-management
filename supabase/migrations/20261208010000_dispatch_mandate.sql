-- =============================================================================
-- Standing dispatch mandate (founder decision, 8 December 2026). Forward-only.
--
-- Urgent and emergency repair jobs go to the maintenance person straight away,
-- and the owner gets a copy. Routine jobs still wait for the owner's approval.
--
-- This is level 3 of the approval ladder (docs/intelligence.md): a narrow,
-- owner-granted, revocable permission for one intent. The owner grants it in
-- the app (editor or above), per property, for the urgencies they choose
-- (urgent and emergency only: routine jobs can never skip approval). The
-- agent runtime can then approve a contractor_dispatch action itself, but
-- only when:
--   - an active mandate exists for the property and covers the request's
--     urgency as stored in the database (not as the runtime claims it);
--   - the action is a contractor_dispatch awaiting approval, on a live
--     dispatch attempt.
-- The approval records the granting owner as decided_by, the mandate in the
-- decision note, the dispatch event and the audit trail. Everything after
-- approval (payload hash, begin once, finish) is unchanged.
-- =============================================================================

grant create on schema private to property_os_command_owner;

create table public.dispatch_mandates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  urgencies text[] not null,
  granted_by uuid not null,
  granted_at timestamptz not null default now(),
  revoked_by uuid,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint dispatch_mandates_workspace_id_id_key unique (workspace_id, id),
  constraint dispatch_mandates_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint dispatch_mandates_urgencies_check check (
    cardinality(urgencies) between 1 and 2 and urgencies <@ array['urgent', 'emergency']::text[]),
  constraint dispatch_mandates_revoked_check check ((revoked_at is null) = (revoked_by is null)),
  constraint dispatch_mandates_version_check check (version >= 1)
);
create unique index dispatch_mandates_one_active on public.dispatch_mandates (property_id) where revoked_at is null;
create trigger dispatch_mandates_prevent_scope_change before update on public.dispatch_mandates
  for each row execute function private.prevent_scope_change();
create trigger dispatch_mandates_touch before update on public.dispatch_mandates
  for each row execute function private.touch_version();
create trigger dispatch_mandates_no_delete before delete on public.dispatch_mandates
  for each row execute function private.reject_mutation();

alter table public.dispatch_mandates enable row level security;
revoke all on table public.dispatch_mandates from public, anon, authenticated, service_role;
grant select on table public.dispatch_mandates to authenticated;
grant select, insert, update on table public.dispatch_mandates to property_os_command_owner;
create policy dispatch_mandates_select_member on public.dispatch_mandates for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy dispatch_mandates_command_owner on public.dispatch_mandates for all to property_os_command_owner
  using (true) with check (true);

------------------------------------------------------------------------------
-- 1. Owner: grant, change or withdraw the mandate (empty urgencies withdraws)
------------------------------------------------------------------------------
create function private.cmd_set_dispatch_mandate(p_property_id uuid, p_urgencies text[], p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_old public.dispatch_mandates;
  v_row public.dispatch_mandates;
  v_urgencies text[];
begin
  v_property := private.authorize_property(p_property_id, 'editor', true);
  select coalesce(array_agg(distinct u order by u), '{}') into v_urgencies from unnest(coalesce(p_urgencies, '{}')) u;
  if not v_urgencies <@ array['urgent', 'emergency']::text[] then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'urgencies'));
  end if;
  select * into v_old from public.dispatch_mandates where property_id = p_property_id and revoked_at is null for update;
  if found then
    if v_old.urgencies = v_urgencies then
      return to_jsonb(v_old);   -- unchanged
    end if;
    update public.dispatch_mandates set revoked_by = v_actor, revoked_at = now() where id = v_old.id returning * into v_old;
    perform private.record_change(v_old.workspace_id, v_old.property_id, 'user', v_actor,
      'dispatch_mandate.revoked', 'dispatch_mandate', v_old.id, v_old.version, p_correlation_id,
      jsonb_build_object('urgencies', to_jsonb(v_old.urgencies)));
  end if;
  if cardinality(v_urgencies) = 0 then
    return null;
  end if;
  insert into public.dispatch_mandates (workspace_id, property_id, urgencies, granted_by)
  values (v_property.workspace_id, p_property_id, v_urgencies, v_actor)
  returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'dispatch_mandate.granted', 'dispatch_mandate', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('urgencies', to_jsonb(v_row.urgencies)));
  return to_jsonb(v_row);
end;
$$;

------------------------------------------------------------------------------
-- 2. Agent runtime: approve a contractor dispatch under the mandate
------------------------------------------------------------------------------
create function private.agent_mandate_approve_outbound_action(p_action_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.outbound_actions;
  v_dispatch public.maintenance_dispatches;
  v_urgency text;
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
  select r.urgency into v_urgency from public.maintenance_requests r
   where r.id = v_dispatch.request_id and r.property_id = v_row.property_id;
  select * into v_mandate from public.dispatch_mandates
   where property_id = v_row.property_id and revoked_at is null and v_urgency = any (urgencies);
  if not found then
    perform private.raise_error(409, 'no_dispatch_mandate', jsonb_build_object('reason', 'not_covered'));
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
-- 3. Ownership, grants, wrappers
------------------------------------------------------------------------------
alter function private.cmd_set_dispatch_mandate(uuid, text[], uuid) owner to property_os_command_owner;
alter function private.agent_mandate_approve_outbound_action(uuid) owner to property_os_command_owner;
revoke all on function private.cmd_set_dispatch_mandate(uuid, text[], uuid) from public, anon, authenticated, service_role;
revoke all on function private.agent_mandate_approve_outbound_action(uuid) from public, anon, authenticated, service_role;
grant execute on function private.cmd_set_dispatch_mandate(uuid, text[], uuid) to authenticated;
grant execute on function private.agent_mandate_approve_outbound_action(uuid) to service_role;

revoke create on schema private from property_os_command_owner;

create function public.set_dispatch_mandate(p_property_id uuid, p_urgencies text[], p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_set_dispatch_mandate(p_property_id, p_urgencies, p_correlation_id) $$;
create function public.agent_mandate_approve_outbound_action(p_action_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_mandate_approve_outbound_action(p_action_id) $$;

revoke all on function public.set_dispatch_mandate(uuid, text[], uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_dispatch_mandate(uuid, text[], uuid) to authenticated;
revoke all on function public.agent_mandate_approve_outbound_action(uuid) from public, anon, authenticated, service_role;
grant execute on function public.agent_mandate_approve_outbound_action(uuid) to service_role;

------------------------------------------------------------------------------
-- Schema contract version
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-08.dispatch-mandate') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
