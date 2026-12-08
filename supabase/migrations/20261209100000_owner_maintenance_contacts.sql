-- =============================================================================
-- Owners add their own maintenance vendors in the app (forward-only).
--
-- Liam (8 December 2026): "I want a very easy set up process for them to
-- either put the info in or for there to be an upload contact option."
--
-- Until now maintenance contacts could only be written by the agent runtime
-- (agent_save_maintenance_contact, service key), loaded from a JSON file on
-- the command line. This adds the owner's command:
--
--   save_maintenance_contacts(workspace, contacts[])   editor or above
--
-- It saves one contact (the quick-add form, edit, pause, remove) or a whole
-- upload (spreadsheet, CSV, phone contact cards) in one transaction: every
-- row is saved or none is, and an error names the row (details.row, from 1).
-- A contact without contactId is matched by name, as the import always has
-- been, so uploading the same file again updates rather than duplicates.
--
-- The body of the save is shared with the agent command: it moves into
-- private.save_maintenance_contact (unchanged apart from recording who made
-- the change), and agent_save_maintenance_contact now calls it. Audit
-- metadata still holds references and counts only, never names or numbers.
-- =============================================================================

grant create on schema private to property_os_command_owner;

------------------------------------------------------------------------------
-- 1. The shared save (body of agent_save_maintenance_contact, 20261205000000).
--    p_actor null = the agent runtime ('system'); otherwise the signed-in user.
------------------------------------------------------------------------------
create function private.save_maintenance_contact(
  p_workspace_id uuid, p_contact jsonb, p_expected_version integer, p_actor uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_contact public.maintenance_contacts;
  v_party public.parties;
  v_new boolean := false;
  v_name text := btrim(p_contact ->> 'name');
  v_kind text := coalesce(p_contact ->> 'kind', 'organization');
  v_status text := coalesce(p_contact ->> 'status', 'active');
  v_all boolean := coalesce((p_contact ->> 'allProperties')::boolean, false);
  v_notes text := nullif(btrim(p_contact ->> 'notes'), '');
  v_methods jsonb := coalesce(p_contact -> 'methods', '[]'::jsonb);
  v_services jsonb := coalesce(p_contact -> 'services', '[]'::jsonb);
  v_property_ids uuid[];
  v_item jsonb;
  v_rank integer := 0;
  v_pid uuid;
  v_link public.property_parties;
  v_state text; v_constraint text; v_column text;
  v_actor_kind text := case when p_actor is null then 'system' else 'user' end;
begin
  if not exists (select 1 from public.workspaces where id = p_workspace_id and status = 'active') then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'workspace'));
  end if;
  if jsonb_typeof(p_contact) is distinct from 'object' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'contact'));
  end if;
  if v_name is null or v_name = '' then
    perform private.raise_error(422, 'required', jsonb_build_object('field', 'name'));
  end if;
  if jsonb_typeof(v_methods) <> 'array' or jsonb_typeof(v_services) <> 'array' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'methods'));
  end if;
  if v_status <> 'archived' and jsonb_array_length(v_methods) = 0 then
    perform private.raise_error(422, 'required', jsonb_build_object('field', 'methods'));
  end if;
  begin
    v_property_ids := coalesce(
      (select array_agg(distinct x::uuid) from jsonb_array_elements_text(coalesce(p_contact -> 'propertyIds', '[]'::jsonb)) x),
      '{}');
  exception when invalid_text_representation then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'propertyIds'));
  end;
  if exists (select 1 from unnest(v_property_ids) x
              where not exists (select 1 from public.properties p
                                 where p.id = x and p.workspace_id = p_workspace_id and p.status = 'active')) then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'propertyIds'));
  end if;

  -- Find the contact: by id (with version check) or by name.
  if p_contact ? 'contactId' then
    select * into v_contact from public.maintenance_contacts
     where id = (p_contact ->> 'contactId')::uuid and workspace_id = p_workspace_id for update;
    if not found then
      perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_contact'));
    end if;
    perform private.require_expected_version(p_expected_version);
    if v_contact.version <> p_expected_version then
      perform private.raise_version_conflict('maintenance_contact', v_contact.id, v_contact.version);
    end if;
  else
    select c.* into v_contact from public.maintenance_contacts c
      join public.parties p on p.id = c.party_id
     where c.workspace_id = p_workspace_id and c.status <> 'archived' and lower(p.display_name) = lower(v_name)
     order by c.created_at limit 1
     for update of c;
  end if;

  begin
    if v_contact.id is null then
      v_new := true;
      insert into public.parties (workspace_id, kind, display_name, created_by, updated_by)
      values (p_workspace_id, v_kind, v_name, p_actor, p_actor)
      returning * into v_party;
      perform private.record_change(p_workspace_id, null, v_actor_kind, p_actor,
        'party.created', 'party', v_party.id, v_party.version, p_correlation_id, jsonb_build_object('kind', v_party.kind));
      insert into public.maintenance_contacts (workspace_id, party_id, all_properties, notes, status, created_by, updated_by)
      values (p_workspace_id, v_party.id, v_all, v_notes, v_status, p_actor, p_actor)
      returning * into v_contact;
    else
      select * into v_party from public.parties where id = v_contact.party_id for update;
      if v_party.display_name is distinct from v_name or v_party.kind is distinct from v_kind
         or (v_status = 'archived') <> (v_party.status = 'archived') then
        update public.parties
           set display_name = v_name, kind = v_kind,
               status = case when v_status = 'archived' then 'archived' else 'active' end,
               version = version + 1, updated_at = now()
         where id = v_party.id
        returning * into v_party;
        perform private.record_change(p_workspace_id, null, v_actor_kind, p_actor,
          'party.updated', 'party', v_party.id, v_party.version, p_correlation_id,
          jsonb_build_object('kind', v_party.kind, 'status', v_party.status));
      end if;
      -- Always touched, so every save gets a new version.
      update public.maintenance_contacts
         set all_properties = v_all, notes = v_notes, status = v_status, updated_by = p_actor
       where id = v_contact.id
      returning * into v_contact;
    end if;

    -- Methods: rank follows input order. Retire what is not listed.
    update public.maintenance_contact_methods m set status = 'retired'
     where m.contact_id = v_contact.id and m.status = 'active'
       and not exists (select 1 from jsonb_array_elements(v_methods) i
                        where i ->> 'method' = m.method and btrim(i ->> 'address') = m.address);
    for v_item in select value from jsonb_array_elements(v_methods) loop
      v_rank := v_rank + 1;
      if jsonb_typeof(v_item) <> 'object' then
        perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'methods'));
      end if;
      update public.maintenance_contact_methods m
         set rank = v_rank,
             availability = coalesce(v_item ->> 'availability', 'any_time'),
             label = nullif(btrim(v_item ->> 'label'), '')
       where m.contact_id = v_contact.id and m.status = 'active'
         and m.method = v_item ->> 'method' and m.address = btrim(v_item ->> 'address')
         and (m.rank, m.availability, m.label) is distinct from
             (v_rank, coalesce(v_item ->> 'availability', 'any_time'), nullif(btrim(v_item ->> 'label'), ''));
      if not exists (select 1 from public.maintenance_contact_methods m
                      where m.contact_id = v_contact.id and m.status = 'active'
                        and m.method = v_item ->> 'method' and m.address = btrim(v_item ->> 'address')) then
        insert into public.maintenance_contact_methods (workspace_id, contact_id, method, address, rank, availability, label)
        values (p_workspace_id, v_contact.id, v_item ->> 'method', btrim(v_item ->> 'address'), v_rank,
          coalesce(v_item ->> 'availability', 'any_time'), nullif(btrim(v_item ->> 'label'), ''));
      end if;
    end loop;

    -- Services: one per category. Retire what is not listed.
    update public.maintenance_contact_services s set status = 'retired'
     where s.contact_id = v_contact.id and s.status = 'active'
       and not exists (select 1 from jsonb_array_elements(v_services) i where i ->> 'category' = s.category);
    for v_item in select value from jsonb_array_elements(v_services) loop
      if jsonb_typeof(v_item) <> 'object'
         or (v_item ? 'urgencies' and jsonb_typeof(v_item -> 'urgencies') <> 'array') then
        perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'services'));
      end if;
      insert into public.maintenance_contact_services (workspace_id, contact_id, category, urgencies, priority, notes)
      values (p_workspace_id, v_contact.id, v_item ->> 'category',
        coalesce((select array_agg(distinct u order by u) from jsonb_array_elements_text(v_item -> 'urgencies') u),
          array['emergency', 'routine', 'urgent']),
        coalesce((v_item ->> 'priority')::smallint, 1), nullif(btrim(v_item ->> 'notes'), ''))
      on conflict (contact_id, category) where status = 'active' do update
        set urgencies = excluded.urgencies, priority = excluded.priority, notes = excluded.notes
        where (public.maintenance_contact_services.urgencies, public.maintenance_contact_services.priority,
               public.maintenance_contact_services.notes)
              is distinct from (excluded.urgencies, excluded.priority, excluded.notes);
    end loop;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation
                 or invalid_text_representation or numeric_value_out_of_range or array_subscript_error then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;

  -- Property coverage: active contractor links for exactly the listed
  -- properties (none when the contact covers all properties).
  if v_all or v_status = 'archived' then
    v_property_ids := '{}';
  end if;
  for v_link in
    update public.property_parties set status = 'ended',
           effective_to = coalesce(effective_to, greatest(effective_from, private.property_local_date(property_id))),
           version = version + 1, updated_at = now()
     where party_id = v_party.id and role = 'contractor' and status = 'active'
       and not (property_id = any (v_property_ids))
    returning *
  loop
    perform private.record_change(p_workspace_id, v_link.property_id, v_actor_kind, p_actor,
      'property_party.updated', 'property_party', v_link.id, v_link.version, p_correlation_id,
      jsonb_build_object('party_id', v_link.party_id, 'role', v_link.role, 'status', v_link.status));
  end loop;
  foreach v_pid in array v_property_ids loop
    if not exists (select 1 from public.property_parties
                    where party_id = v_party.id and property_id = v_pid and role = 'contractor' and status = 'active') then
      insert into public.property_parties (workspace_id, property_id, party_id, role, effective_from)
      values (p_workspace_id, v_pid, v_party.id, 'contractor', private.property_local_date(v_pid))
      returning * into v_link;
      perform private.record_change(p_workspace_id, v_pid, v_actor_kind, p_actor,
        'property_party.linked', 'property_party', v_link.id, v_link.version, p_correlation_id,
        jsonb_build_object('party_id', v_link.party_id, 'role', v_link.role));
    end if;
  end loop;

  -- References and counts only: no names, numbers or addresses.
  perform private.record_change(p_workspace_id, null, v_actor_kind, p_actor,
    case when v_new then 'maintenance_contact.created' else 'maintenance_contact.updated' end,
    'maintenance_contact', v_contact.id, v_contact.version, p_correlation_id,
    jsonb_build_object('party_id', v_party.id, 'status', v_contact.status,
      'all_properties', v_contact.all_properties, 'property_count', cardinality(v_property_ids),
      'methods', (select coalesce(jsonb_agg(m.method order by m.rank), '[]'::jsonb)
                    from public.maintenance_contact_methods m where m.contact_id = v_contact.id and m.status = 'active'),
      'categories', (select coalesce(jsonb_agg(s.category order by s.category), '[]'::jsonb)
                       from public.maintenance_contact_services s where s.contact_id = v_contact.id and s.status = 'active')));

  return private.maintenance_contact_json(v_contact.id);
end;
$$;


------------------------------------------------------------------------------
-- 2. The agent command keeps its signature and behaviour.
------------------------------------------------------------------------------
create or replace function private.agent_save_maintenance_contact(
  p_workspace_id uuid, p_contact jsonb, p_expected_version integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_operation();
  return private.save_maintenance_contact(p_workspace_id, p_contact, p_expected_version, null, null);
end;
$$;

------------------------------------------------------------------------------
-- 3. The owner's command: one contact or a whole upload, all or nothing.
--
-- p_contacts: [{ ...contact as for agent_save_maintenance_contact,
--                expectedVersion? (required with contactId) }], 1 to 200.
-- Returns the saved contacts in the same order.
------------------------------------------------------------------------------
create function private.cmd_save_maintenance_contacts(p_workspace_id uuid, p_contacts jsonb, p_correlation_id uuid)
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
      v_out := v_out || jsonb_build_array(private.save_maintenance_contact(
        p_workspace_id, v_item - 'expectedVersion', v_version, v_actor, p_correlation_id));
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

------------------------------------------------------------------------------
-- 4. Ownership, grants, wrapper
------------------------------------------------------------------------------
alter function private.save_maintenance_contact(uuid, jsonb, integer, uuid, uuid) owner to property_os_command_owner;
alter function private.cmd_save_maintenance_contacts(uuid, jsonb, uuid) owner to property_os_command_owner;
revoke all on function private.save_maintenance_contact(uuid, jsonb, integer, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.cmd_save_maintenance_contacts(uuid, jsonb, uuid) from public, anon, authenticated, service_role;
grant execute on function private.cmd_save_maintenance_contacts(uuid, jsonb, uuid) to authenticated;

revoke create on schema private from property_os_command_owner;

create function public.save_maintenance_contacts(p_workspace_id uuid, p_contacts jsonb, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_save_maintenance_contacts(p_workspace_id, p_contacts, p_correlation_id) $$;
revoke all on function public.save_maintenance_contacts(uuid, jsonb, uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_maintenance_contacts(uuid, jsonb, uuid) to authenticated;

------------------------------------------------------------------------------
-- Schema contract version
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-09.owner-vendors') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
