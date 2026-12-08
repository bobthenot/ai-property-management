-- =============================================================================
-- Standing rule hardening (audit 8 December 2026, finding M2). Forward-only.
--
-- 1. Only an owner can grant or change a property's standing rule (urgent or
--    emergency jobs sent without asking). Editors can still turn it off.
-- 2. The agent's approval under a rule requires the person who granted it to
--    still be an active owner. A rule no longer outlives its granter.
-- 3. Removing a member, or moving them below owner, revokes the rules they
--    granted, recorded in the audit trail as a system change.
-- 4. Two people granting a first rule at once get a 409, not a 500.
-- =============================================================================

grant create on schema private to property_os_command_owner;

------------------------------------------------------------------------------
-- 1. Grant: owners only; withdraw: editors and above
------------------------------------------------------------------------------
create or replace function private.cmd_set_dispatch_mandate(p_property_id uuid, p_urgencies text[], p_correlation_id uuid)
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
  -- Turning the rule off stays open to editors; granting or changing it is the owner's call.
  if cardinality(v_urgencies) > 0 then
    perform private.require_role(v_property.workspace_id, 'owner');
  end if;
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
  begin
    insert into public.dispatch_mandates (workspace_id, property_id, urgencies, granted_by)
    values (v_property.workspace_id, p_property_id, v_urgencies, v_actor)
    returning * into v_row;
  exception when unique_violation then
    -- Someone else granted a rule for this property at the same moment.
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'dispatch_mandate'));
  end;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'dispatch_mandate.granted', 'dispatch_mandate', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('urgencies', to_jsonb(v_row.urgencies)));
  return to_jsonb(v_row);
end;
$$;

------------------------------------------------------------------------------
-- 2. Approval under a rule: the granter must still be an active owner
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
-- 3. Membership changes revoke the rules a member granted
------------------------------------------------------------------------------
create function private.revoke_mandates_of_former_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.dispatch_mandates;
begin
  if new.status = 'active' and new.role = 'owner' then
    return new;
  end if;
  if old.status = 'active' and old.role = 'owner' then
    for v_row in
      update public.dispatch_mandates set revoked_by = coalesce(new.updated_by, new.user_id), revoked_at = now()
       where workspace_id = new.workspace_id and granted_by = new.user_id and revoked_at is null
      returning *
    loop
      perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
        'dispatch_mandate.revoked', 'dispatch_mandate', v_row.id, v_row.version, null,
        jsonb_build_object('urgencies', to_jsonb(v_row.urgencies), 'reason', 'granter_no_longer_owner'));
    end loop;
  end if;
  return new;
end;
$$;
alter function private.revoke_mandates_of_former_owner() owner to property_os_command_owner;
revoke all on function private.revoke_mandates_of_former_owner() from public, anon, authenticated, service_role;
create trigger workspace_memberships_revoke_mandates after update of role, status on public.workspace_memberships
  for each row execute function private.revoke_mandates_of_former_owner();

-- Rules already granted by someone who is no longer an active owner.
do $$
declare
  v_row public.dispatch_mandates;
begin
  for v_row in
    update public.dispatch_mandates d set revoked_by = d.granted_by, revoked_at = now()
     where d.revoked_at is null
       and not exists (select 1 from public.workspace_memberships m
                        where m.workspace_id = d.workspace_id and m.user_id = d.granted_by
                          and m.status = 'active' and m.role = 'owner')
    returning *
  loop
    perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
      'dispatch_mandate.revoked', 'dispatch_mandate', v_row.id, v_row.version, null,
      jsonb_build_object('urgencies', to_jsonb(v_row.urgencies), 'reason', 'granter_no_longer_owner'));
  end loop;
end;
$$;

------------------------------------------------------------------------------
-- 4. Vendors: quick-add never overwrites a same-name contact (audit M3)
------------------------------------------------------------------------------
create or replace function private.cmd_save_maintenance_contacts(p_workspace_id uuid, p_contacts jsonb, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
  v_row integer := 0;
  v_version integer;
  v_existing uuid;
  v_state text; v_message text; v_detail text;
begin
  perform private.require_role(p_workspace_id, 'editor');
  if not exists (select 1 from public.workspaces where id = p_workspace_id and status = 'active') then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'workspace'));
  end if;
  if jsonb_typeof(p_contacts) is distinct from 'array' or jsonb_array_length(p_contacts) not between 1 and 200 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'contacts'));
  end if;
  for v_item in select value from jsonb_array_elements(p_contacts) loop
    v_row := v_row + 1;
    begin
      if jsonb_typeof(v_item) is distinct from 'object' then
        perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'contact'));
      end if;
      if v_item ? 'expectedVersion' then
        if jsonb_typeof(v_item -> 'expectedVersion') is distinct from 'number' then
          perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'expectedVersion'));
        end if;
        v_version := (v_item ->> 'expectedVersion')::integer;
      else
        v_version := null;
      end if;
      -- A new contact (no contactId) never silently updates an existing one with
      -- the same name: only a spreadsheet upload asks for that, with matchByName.
      if not (v_item ? 'contactId') and not coalesce((v_item ->> 'matchByName')::boolean, false) then
        select c.id into v_existing from public.maintenance_contacts c
          join public.parties p on p.id = c.party_id
         where c.workspace_id = p_workspace_id and c.status <> 'archived'
           and lower(p.display_name) = lower(btrim(v_item ->> 'name'))
         limit 1;
        if found then
          perform private.raise_error(409, 'possible_duplicate', jsonb_build_object('contactId', v_existing));
        end if;
      end if;
      v_out := v_out || jsonb_build_array(private.save_maintenance_contact(
        p_workspace_id, v_item - 'expectedVersion' - 'matchByName', v_version, v_actor, p_correlation_id));
    exception
      when sqlstate 'PT404' or sqlstate 'PT409' or sqlstate 'PT422' then
        -- Same error, plus which row it came from.
        get stacked diagnostics v_state = returned_sqlstate, v_message = message_text, v_detail = pg_exception_detail;
        perform private.raise_error(substr(v_state, 3)::integer, v_message,
          coalesce(nullif(v_detail, '')::jsonb, '{}'::jsonb) || jsonb_build_object('row', v_row));
      when invalid_text_representation or numeric_value_out_of_range then
        perform private.raise_error(422, 'invalid_field', jsonb_build_object('row', v_row));
    end;
  end loop;
  return v_out;
end;
$$;

revoke create on schema private from property_os_command_owner;

------------------------------------------------------------------------------
-- Schema contract version
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-10.standing-rule-owners') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
