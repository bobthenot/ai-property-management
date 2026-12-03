-- Property OS M1: record commands (contract §3, ADR-0013 E).
--
-- The only way `authenticated` can change records. Each command:
--   1. takes the actor from the verified JWT (never from an argument);
--   2. resolves the target's workspace from the database (never trusts a
--      caller-supplied scope) and checks active membership and role —
--      unknown or foreign targets are indistinguishable (404);
--   3. validates input (database constraints are the final authority);
--   4. for edits, compares the expected version and updates atomically —
--      a stale version is a 409 carrying the current version;
--   5. writes the audit event, domain event and outbox rows in the same
--      transaction.
-- `public.*` wrappers are SECURITY INVOKER and only forward to the matching
-- `private.cmd_*` SECURITY DEFINER implementation, owned by the no-login
-- property_os_command_owner role, with an empty search_path.

------------------------------------------------------------------------------
-- Shared helpers
------------------------------------------------------------------------------
create function private.raise_constraint_error(p_sqlstate text, p_constraint text, p_column text)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_field text := coalesce(
    p_column,
    case
      when p_constraint = 'spaces_active_sibling_label_key' then 'label'
      when p_constraint = 'property_parties_active_role_key' then 'role'
      else regexp_replace(
        coalesce(p_constraint, ''),
        '^(workspaces|workspace_memberships|properties|authority_versions|parties|property_parties|spaces|assets)_(.*)_(check|key|fkey)$',
        '\2')
    end);
begin
  case p_sqlstate
    when '23505' then
      perform private.raise_error(409, 'duplicate', jsonb_build_object('field', v_field));
    when '23503' then
      perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', v_field));
    when '23502' then
      perform private.raise_error(422, 'required', jsonb_build_object('field', v_field));
    else
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', v_field));
  end case;
end;
$$;

create function private.require_expected_version(p_expected integer)
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  if p_expected is null or p_expected < 1 then
    raise exception using errcode = 'PT422', message = 'expected_version_required',
      detail = '{"field":"expected_version"}';
  end if;
end;
$$;

create function private.raise_version_conflict(p_entity text, p_id uuid, p_current integer)
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform private.raise_error(409, 'version_conflict',
    jsonb_build_object('entity', p_entity, 'id', p_id, 'current_version', p_current));
end;
$$;

create function private.changed_fields(p_old jsonb, p_new jsonb, p_fields text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(f order by f), '{}'::text[])
  from unnest(p_fields) as f
  where (p_old -> f) is distinct from (p_new -> f)
$$;

-- Loads a property and authorises the caller. Returns the row.
create function private.authorize_property(p_property_id uuid, p_min_role text, p_require_active boolean default true)
returns public.properties
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_property public.properties;
begin
  perform private.require_user();
  select * into v_property from public.properties where id = p_property_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'property'));
  end if;
  perform private.require_role(v_property.workspace_id, p_min_role);
  if p_require_active then
    -- Writes to a property's children hold a share lock on the property row
    -- until commit, so they serialise against its archival (an UPDATE): a
    -- child write either completes before the archival or sees it and stops.
    -- Taken only after authorisation, so non-members cannot lock rows.
    select * into v_property from public.properties where id = p_property_id for share;
    if v_property.status <> 'active' then
      perform private.raise_error(409, 'property_archived');
    end if;
  end if;
  return v_property;
end;
$$;

------------------------------------------------------------------------------
-- Properties
------------------------------------------------------------------------------
create function private.cmd_create_property(
  p_workspace_id uuid,
  p_label text,
  p_jurisdiction_code text,
  p_timezone text,
  p_currency text,
  p_management_mode text,
  p_address_line1 text,
  p_address_line2 text,
  p_locality text,
  p_region text,
  p_postal_code text,
  p_country_code text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns public.properties
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.properties;
  v_authority public.authority_versions;
  v_replay jsonb;
  v_state text; v_constraint text; v_column text;
begin
  perform private.require_role(p_workspace_id, 'editor');

  v_replay := private.idempotency_begin(p_workspace_id, v_actor, 'create_property', p_idempotency_key,
    jsonb_build_object('workspace_id', p_workspace_id, 'label', p_label, 'jurisdiction_code', p_jurisdiction_code,
      'timezone', p_timezone, 'currency', p_currency, 'management_mode', p_management_mode,
      'address_line1', p_address_line1, 'address_line2', p_address_line2, 'locality', p_locality,
      'region', p_region, 'postal_code', p_postal_code, 'country_code', p_country_code));
  if v_replay is not null then
    return jsonb_populate_record(null::public.properties, v_replay);
  end if;

  if not private.is_iana_timezone(p_timezone) then
    perform private.raise_error(422, 'invalid_timezone', jsonb_build_object('field', 'timezone'));
  end if;

  begin
    insert into public.properties (
      workspace_id, label, jurisdiction_code, timezone, currency, management_mode,
      address_line1, address_line2, locality, region, postal_code, country_code,
      created_by, updated_by
    ) values (
      p_workspace_id, p_label, p_jurisdiction_code, p_timezone, p_currency,
      coalesce(p_management_mode, 'not_recorded'),
      p_address_line1, p_address_line2, p_locality, p_region, p_postal_code, p_country_code,
      v_actor, v_actor
    )
    returning * into v_row;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  -- Version 1 authority: learning-only, no permitted actions, unverified.
  insert into public.authority_versions (
    workspace_id, property_id, version_no, mode, effective_from, created_by
  ) values (
    v_row.workspace_id, v_row.id, 1, 'learning_only', (now() at time zone v_row.timezone)::date, v_actor
  )
  returning * into v_authority;

  perform private.record_change(v_row.workspace_id, v_row.id, 'user', v_actor,
    'property.created', 'property', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('jurisdiction_code', v_row.jurisdiction_code, 'currency', v_row.currency,
      'timezone', v_row.timezone, 'usage_mode', v_row.usage_mode, 'management_mode', v_row.management_mode),
    null, p_idempotency_key);
  perform private.record_change(v_row.workspace_id, v_row.id, 'user', v_actor,
    'authority.recorded', 'authority_version', v_authority.id, v_authority.version_no, p_correlation_id,
    jsonb_build_object('mode', v_authority.mode, 'version_no', v_authority.version_no,
      'verification_status', v_authority.verification_status));

  perform private.idempotency_finish(p_workspace_id, v_actor, 'create_property', p_idempotency_key, to_jsonb(v_row));
  return v_row;
end;
$$;

create function private.cmd_update_property(
  p_property_id uuid,
  p_expected_version integer,
  p_label text,
  p_management_mode text,
  p_timezone text,
  p_address_line1 text,
  p_address_line2 text,
  p_locality text,
  p_region text,
  p_postal_code text,
  p_country_code text,
  p_status text,
  p_correlation_id uuid
)
returns public.properties
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_old public.properties;
  v_new public.properties;
  v_changed text[];
  v_current integer;
  v_state text; v_constraint text; v_column text;
begin
  v_old := private.authorize_property(p_property_id, 'editor', false);
  perform private.require_expected_version(p_expected_version);
  if v_old.status = 'archived' and coalesce(p_status, v_old.status) = 'archived' then
    perform private.raise_error(409, 'property_archived');
  end if;

  begin
    update public.properties
       set label = p_label,
           management_mode = p_management_mode,
           timezone = p_timezone,
           address_line1 = p_address_line1,
           address_line2 = p_address_line2,
           locality = p_locality,
           region = p_region,
           postal_code = p_postal_code,
           country_code = p_country_code,
           status = p_status,
           version = version + 1,
           updated_at = now(),
           updated_by = v_actor
     where id = p_property_id and version = p_expected_version
    returning * into v_new;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  if v_new.id is null then
    select version into v_current from public.properties where id = p_property_id;
    perform private.raise_version_conflict('property', p_property_id, v_current);
  end if;

  v_changed := private.changed_fields(to_jsonb(v_old), to_jsonb(v_new), array[
    'label', 'management_mode', 'timezone', 'address_line1', 'address_line2', 'locality',
    'region', 'postal_code', 'country_code', 'status']);

  perform private.record_change(v_new.workspace_id, v_new.id, 'user', v_actor,
    case when v_old.status <> 'archived' and v_new.status = 'archived' then 'property.archived' else 'property.updated' end,
    'property', v_new.id, v_new.version, p_correlation_id,
    jsonb_build_object('changed_fields', to_jsonb(v_changed)));
  return v_new;
end;
$$;

------------------------------------------------------------------------------
-- Authority versions (owner/admin; append-only)
------------------------------------------------------------------------------
create function private.cmd_record_authority_version(
  p_property_id uuid,
  p_expected_current_version_no integer,
  p_mode text,
  p_effective_from date,
  p_note text,
  p_correlation_id uuid
)
returns public.authority_versions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_current public.authority_versions;
  v_row public.authority_versions;
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'admin');
  perform private.require_expected_version(p_expected_current_version_no);

  -- Serialise authority changes per property.
  perform 1 from public.properties where id = p_property_id for update;

  select a.* into v_current
  from public.authority_versions a
  where a.property_id = p_property_id
    and not exists (select 1 from public.authority_versions s where s.supersedes_id = a.id);

  if v_current.version_no <> p_expected_current_version_no then
    perform private.raise_version_conflict('authority_version', v_current.id, v_current.version_no);
  end if;

  begin
    insert into public.authority_versions (
      workspace_id, property_id, version_no, mode, effective_from, supersedes_id, note, created_by
    ) values (
      v_property.workspace_id, v_property.id, v_current.version_no + 1, p_mode,
      coalesce(p_effective_from, (now() at time zone v_property.timezone)::date),
      v_current.id, p_note, v_actor
    )
    returning * into v_row;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'authority.recorded', 'authority_version', v_row.id, v_row.version_no, p_correlation_id,
    jsonb_build_object('mode', v_row.mode, 'version_no', v_row.version_no,
      'supersedes_version_no', v_current.version_no, 'verification_status', v_row.verification_status));
  return v_row;
end;
$$;

------------------------------------------------------------------------------
-- Parties
------------------------------------------------------------------------------
create function private.cmd_create_party(
  p_workspace_id uuid,
  p_kind text,
  p_display_name text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns public.parties
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.parties;
  v_replay jsonb;
  v_state text; v_constraint text; v_column text;
begin
  perform private.require_role(p_workspace_id, 'editor');
  v_replay := private.idempotency_begin(p_workspace_id, v_actor, 'create_party', p_idempotency_key,
    jsonb_build_object('workspace_id', p_workspace_id, 'kind', p_kind, 'display_name', p_display_name));
  if v_replay is not null then
    return jsonb_populate_record(null::public.parties, v_replay);
  end if;

  begin
    insert into public.parties (workspace_id, kind, display_name, created_by, updated_by)
    values (p_workspace_id, p_kind, p_display_name, v_actor, v_actor)
    returning * into v_row;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  perform private.record_change(v_row.workspace_id, null, 'user', v_actor,
    'party.created', 'party', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('kind', v_row.kind), null, p_idempotency_key);
  perform private.idempotency_finish(p_workspace_id, v_actor, 'create_party', p_idempotency_key, to_jsonb(v_row));
  return v_row;
end;
$$;

create function private.cmd_update_party(
  p_party_id uuid,
  p_expected_version integer,
  p_display_name text,
  p_status text,
  p_correlation_id uuid
)
returns public.parties
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_old public.parties;
  v_new public.parties;
  v_current integer;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_old from public.parties where id = p_party_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'party'));
  end if;
  perform private.require_role(v_old.workspace_id, 'editor');
  perform private.require_expected_version(p_expected_version);

  begin
    update public.parties
       set display_name = p_display_name,
           status = p_status,
           version = version + 1,
           updated_at = now(),
           updated_by = v_actor
     where id = p_party_id and version = p_expected_version
    returning * into v_new;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  if v_new.id is null then
    select version into v_current from public.parties where id = p_party_id;
    perform private.raise_version_conflict('party', p_party_id, v_current);
  end if;

  perform private.record_change(v_new.workspace_id, null, 'user', v_actor,
    'party.updated', 'party', v_new.id, v_new.version, p_correlation_id,
    jsonb_build_object('changed_fields', to_jsonb(private.changed_fields(to_jsonb(v_old), to_jsonb(v_new),
      array['display_name', 'status']))));
  return v_new;
end;
$$;

create function private.cmd_link_property_party(
  p_property_id uuid,
  p_party_id uuid,
  p_role text,
  p_effective_from date,
  p_effective_to date,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns public.property_parties
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_party_status text;
  v_row public.property_parties;
  v_replay jsonb;
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'editor');
  v_replay := private.idempotency_begin(v_property.workspace_id, v_actor, 'link_property_party', p_idempotency_key,
    jsonb_build_object('property_id', p_property_id, 'party_id', p_party_id, 'role', p_role,
      'effective_from', p_effective_from, 'effective_to', p_effective_to));
  if v_replay is not null then
    return jsonb_populate_record(null::public.property_parties, v_replay);
  end if;

  -- The party must belong to the property's workspace (also enforced by the
  -- composite FK) and be active.
  select status into v_party_status from public.parties
   where id = p_party_id and workspace_id = v_property.workspace_id;
  if v_party_status is null then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'party_id'));
  elsif v_party_status <> 'active' then
    perform private.raise_error(422, 'party_archived', jsonb_build_object('field', 'party_id'));
  end if;

  begin
    insert into public.property_parties (
      workspace_id, property_id, party_id, role, effective_from, effective_to, created_by, updated_by
    ) values (
      v_property.workspace_id, v_property.id, p_party_id, p_role, p_effective_from, p_effective_to, v_actor, v_actor
    )
    returning * into v_row;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'property_party.linked', 'property_party', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('party_id', v_row.party_id, 'role', v_row.role), null, p_idempotency_key);
  perform private.idempotency_finish(v_property.workspace_id, v_actor, 'link_property_party', p_idempotency_key, to_jsonb(v_row));
  return v_row;
end;
$$;

create function private.cmd_update_property_party(
  p_property_party_id uuid,
  p_expected_version integer,
  p_effective_from date,
  p_effective_to date,
  p_status text,
  p_correlation_id uuid
)
returns public.property_parties
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_old public.property_parties;
  v_new public.property_parties;
  v_current integer;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_old from public.property_parties where id = p_property_party_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'property_party'));
  end if;
  perform private.authorize_property(v_old.property_id, 'editor');
  perform private.require_expected_version(p_expected_version);

  begin
    update public.property_parties
       set effective_from = p_effective_from,
           effective_to = p_effective_to,
           status = p_status,
           version = version + 1,
           updated_at = now(),
           updated_by = v_actor
     where id = p_property_party_id and version = p_expected_version
    returning * into v_new;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  if v_new.id is null then
    select version into v_current from public.property_parties where id = p_property_party_id;
    perform private.raise_version_conflict('property_party', p_property_party_id, v_current);
  end if;

  perform private.record_change(v_new.workspace_id, v_new.property_id, 'user', v_actor,
    case when v_old.status = 'active' and v_new.status = 'ended' then 'property_party.ended' else 'property_party.updated' end,
    'property_party', v_new.id, v_new.version, p_correlation_id,
    jsonb_build_object('party_id', v_new.party_id, 'role', v_new.role, 'changed_fields',
      to_jsonb(private.changed_fields(to_jsonb(v_old), to_jsonb(v_new), array['effective_from', 'effective_to', 'status']))));
  return v_new;
end;
$$;

------------------------------------------------------------------------------
-- Spaces
------------------------------------------------------------------------------
create function private.check_parent_space(p_property public.properties, p_parent_space_id uuid)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_parent_space_id is null then
    return;
  end if;
  select status into v_status from public.spaces
   where id = p_parent_space_id and workspace_id = p_property.workspace_id and property_id = p_property.id;
  if v_status is null then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'parent_space_id'));
  elsif v_status <> 'active' then
    perform private.raise_error(422, 'parent_archived', jsonb_build_object('field', 'parent_space_id'));
  end if;
end;
$$;

create function private.cmd_create_space(
  p_property_id uuid,
  p_label text,
  p_kind text,
  p_access_class text,
  p_parent_space_id uuid,
  p_description text,
  p_sort_order integer,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns public.spaces
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_row public.spaces;
  v_replay jsonb;
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'editor');
  v_replay := private.idempotency_begin(v_property.workspace_id, v_actor, 'create_space', p_idempotency_key,
    jsonb_build_object('property_id', p_property_id, 'label', p_label, 'kind', p_kind,
      'access_class', p_access_class, 'parent_space_id', p_parent_space_id,
      'description', p_description, 'sort_order', p_sort_order));
  if v_replay is not null then
    return jsonb_populate_record(null::public.spaces, v_replay);
  end if;

  perform private.check_parent_space(v_property, p_parent_space_id);

  begin
    insert into public.spaces (
      workspace_id, property_id, parent_space_id, label, kind, access_class, description, sort_order,
      created_by, updated_by
    ) values (
      v_property.workspace_id, v_property.id, p_parent_space_id, p_label, p_kind,
      coalesce(p_access_class, 'unassigned'), p_description, coalesce(p_sort_order, 0),
      v_actor, v_actor
    )
    returning * into v_row;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'space.created', 'space', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('kind', v_row.kind, 'access_class', v_row.access_class,
      'parent_space_id', v_row.parent_space_id),
    null, p_idempotency_key);
  perform private.idempotency_finish(v_property.workspace_id, v_actor, 'create_space', p_idempotency_key, to_jsonb(v_row));
  return v_row;
end;
$$;

create function private.cmd_update_space(
  p_space_id uuid,
  p_expected_version integer,
  p_label text,
  p_kind text,
  p_access_class text,
  p_parent_space_id uuid,
  p_description text,
  p_sort_order integer,
  p_status text,
  p_correlation_id uuid
)
returns public.spaces
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_old public.spaces;
  v_new public.spaces;
  v_current integer;
  v_changed text[];
  v_state text; v_constraint text; v_column text;
begin
  select * into v_old from public.spaces where id = p_space_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'space'));
  end if;
  v_property := private.authorize_property(v_old.property_id, 'editor');
  perform private.require_expected_version(p_expected_version);

  if p_parent_space_id is distinct from v_old.parent_space_id then
    perform private.check_parent_space(v_property, p_parent_space_id);
  end if;
  if p_status = 'archived' and v_old.status <> 'archived' and exists (
    select 1 from public.spaces c where c.parent_space_id = p_space_id and c.status = 'active'
  ) then
    perform private.raise_error(409, 'space_has_active_children');
  end if;
  if p_status = 'archived' and v_old.status <> 'archived' and exists (
    select 1 from public.assets a where a.space_id = p_space_id and a.status = 'active'
  ) then
    perform private.raise_error(409, 'space_has_active_assets');
  end if;

  begin
    update public.spaces
       set label = p_label,
           kind = p_kind,
           access_class = p_access_class,
           parent_space_id = p_parent_space_id,
           description = p_description,
           sort_order = p_sort_order,
           status = p_status,
           version = version + 1,
           updated_at = now(),
           updated_by = v_actor
     where id = p_space_id and version = p_expected_version
    returning * into v_new;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  if v_new.id is null then
    select version into v_current from public.spaces where id = p_space_id;
    perform private.raise_version_conflict('space', p_space_id, v_current);
  end if;

  v_changed := private.changed_fields(to_jsonb(v_old), to_jsonb(v_new),
    array['label', 'kind', 'access_class', 'parent_space_id', 'description', 'sort_order', 'status']);

  perform private.record_change(v_new.workspace_id, v_new.property_id, 'user', v_actor,
    case when v_old.status <> 'archived' and v_new.status = 'archived' then 'space.archived' else 'space.updated' end,
    'space', v_new.id, v_new.version, p_correlation_id,
    jsonb_build_object('changed_fields', to_jsonb(v_changed))
      || case when 'parent_space_id' = any (v_changed)
           then jsonb_build_object('from_parent_space_id', v_old.parent_space_id, 'to_parent_space_id', v_new.parent_space_id)
           else '{}'::jsonb end
      || case when 'access_class' = any (v_changed)
           then jsonb_build_object('access_class', v_new.access_class)
           else '{}'::jsonb end);
  return v_new;
end;
$$;

------------------------------------------------------------------------------
-- Assets
------------------------------------------------------------------------------
create function private.check_asset_space(p_property public.properties, p_space_id uuid)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_space_id is null then
    return;
  end if;
  select status into v_status from public.spaces
   where id = p_space_id and workspace_id = p_property.workspace_id and property_id = p_property.id;
  if v_status is null then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'space_id'));
  elsif v_status <> 'active' then
    perform private.raise_error(422, 'space_archived', jsonb_build_object('field', 'space_id'));
  end if;
end;
$$;

create function private.cmd_create_asset(
  p_property_id uuid,
  p_label text,
  p_category text,
  p_space_id uuid,
  p_condition text,
  p_description text,
  p_manufacturer text,
  p_model text,
  p_installed_on date,
  p_warranty_expires_on date,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns public.assets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_row public.assets;
  v_replay jsonb;
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'editor');
  v_replay := private.idempotency_begin(v_property.workspace_id, v_actor, 'create_asset', p_idempotency_key,
    jsonb_build_object('property_id', p_property_id, 'label', p_label, 'category', p_category,
      'space_id', p_space_id, 'condition', p_condition, 'description', p_description,
      'manufacturer', p_manufacturer, 'model', p_model, 'installed_on', p_installed_on,
      'warranty_expires_on', p_warranty_expires_on));
  if v_replay is not null then
    return jsonb_populate_record(null::public.assets, v_replay);
  end if;

  perform private.check_asset_space(v_property, p_space_id);

  begin
    insert into public.assets (
      workspace_id, property_id, space_id, label, category, condition, description,
      manufacturer, model, installed_on, warranty_expires_on, created_by, updated_by
    ) values (
      v_property.workspace_id, v_property.id, p_space_id, p_label, p_category,
      coalesce(p_condition, 'unknown'), p_description, p_manufacturer, p_model,
      p_installed_on, p_warranty_expires_on, v_actor, v_actor
    )
    returning * into v_row;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'asset.created', 'asset', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('category', v_row.category, 'condition', v_row.condition, 'space_id', v_row.space_id),
    null, p_idempotency_key);
  perform private.idempotency_finish(v_property.workspace_id, v_actor, 'create_asset', p_idempotency_key, to_jsonb(v_row));
  return v_row;
end;
$$;

create function private.cmd_update_asset(
  p_asset_id uuid,
  p_expected_version integer,
  p_label text,
  p_category text,
  p_space_id uuid,
  p_condition text,
  p_description text,
  p_manufacturer text,
  p_model text,
  p_installed_on date,
  p_warranty_expires_on date,
  p_status text,
  p_correlation_id uuid
)
returns public.assets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_old public.assets;
  v_new public.assets;
  v_current integer;
  v_changed text[];
  v_state text; v_constraint text; v_column text;
begin
  select * into v_old from public.assets where id = p_asset_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'asset'));
  end if;
  v_property := private.authorize_property(v_old.property_id, 'editor');
  perform private.require_expected_version(p_expected_version);

  if p_space_id is distinct from v_old.space_id then
    perform private.check_asset_space(v_property, p_space_id);
  end if;

  begin
    update public.assets
       set label = p_label,
           category = p_category,
           space_id = p_space_id,
           condition = p_condition,
           description = p_description,
           manufacturer = p_manufacturer,
           model = p_model,
           installed_on = p_installed_on,
           warranty_expires_on = p_warranty_expires_on,
           status = p_status,
           version = version + 1,
           updated_at = now(),
           updated_by = v_actor
     where id = p_asset_id and version = p_expected_version
    returning * into v_new;
  exception
    when check_violation or unique_violation or foreign_key_violation or not_null_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  if v_new.id is null then
    select version into v_current from public.assets where id = p_asset_id;
    perform private.raise_version_conflict('asset', p_asset_id, v_current);
  end if;

  v_changed := private.changed_fields(to_jsonb(v_old), to_jsonb(v_new), array[
    'label', 'category', 'space_id', 'condition', 'description', 'manufacturer', 'model',
    'installed_on', 'warranty_expires_on', 'status']);

  -- Location history is preserved in the audit trail as references.
  perform private.record_change(v_new.workspace_id, v_new.property_id, 'user', v_actor,
    case
      when v_old.status = 'active' and v_new.status in ('retired', 'archived') then 'asset.retired'
      when 'space_id' = any (v_changed) then 'asset.moved'
      else 'asset.updated'
    end,
    'asset', v_new.id, v_new.version, p_correlation_id,
    jsonb_build_object('changed_fields', to_jsonb(v_changed))
      || case when 'space_id' = any (v_changed)
           then jsonb_build_object('from_space_id', v_old.space_id, 'to_space_id', v_new.space_id)
           else '{}'::jsonb end
      || case when 'condition' = any (v_changed)
           then jsonb_build_object('condition', v_new.condition)
           else '{}'::jsonb end);
  return v_new;
end;
$$;

------------------------------------------------------------------------------
-- Ownership of command implementations
------------------------------------------------------------------------------
grant create on schema private to property_os_command_owner;
alter function private.raise_constraint_error(text, text, text) owner to property_os_command_owner;
alter function private.require_expected_version(integer) owner to property_os_command_owner;
alter function private.raise_version_conflict(text, uuid, integer) owner to property_os_command_owner;
alter function private.changed_fields(jsonb, jsonb, text[]) owner to property_os_command_owner;
alter function private.authorize_property(uuid, text, boolean) owner to property_os_command_owner;
alter function private.check_parent_space(public.properties, uuid) owner to property_os_command_owner;
alter function private.check_asset_space(public.properties, uuid) owner to property_os_command_owner;
alter function private.cmd_create_property(uuid, text, text, text, text, text, text, text, text, text, text, text, text, uuid) owner to property_os_command_owner;
alter function private.cmd_update_property(uuid, integer, text, text, text, text, text, text, text, text, text, text, uuid) owner to property_os_command_owner;
alter function private.cmd_record_authority_version(uuid, integer, text, date, text, uuid) owner to property_os_command_owner;
alter function private.cmd_create_party(uuid, text, text, text, uuid) owner to property_os_command_owner;
alter function private.cmd_update_party(uuid, integer, text, text, uuid) owner to property_os_command_owner;
alter function private.cmd_link_property_party(uuid, uuid, text, date, date, text, uuid) owner to property_os_command_owner;
alter function private.cmd_update_property_party(uuid, integer, date, date, text, uuid) owner to property_os_command_owner;
alter function private.cmd_create_space(uuid, text, text, text, uuid, text, integer, text, uuid) owner to property_os_command_owner;
alter function private.cmd_update_space(uuid, integer, text, text, text, uuid, text, integer, text, uuid) owner to property_os_command_owner;
alter function private.cmd_create_asset(uuid, text, text, uuid, text, text, text, text, date, date, text, uuid) owner to property_os_command_owner;
alter function private.cmd_update_asset(uuid, integer, text, text, uuid, text, text, text, text, date, date, text, uuid) owner to property_os_command_owner;
revoke create on schema private from property_os_command_owner;

------------------------------------------------------------------------------
-- Public SECURITY INVOKER wrappers (the Data API surface)
------------------------------------------------------------------------------
create function public.create_property(
  p_workspace_id uuid,
  p_label text,
  p_jurisdiction_code text,
  p_timezone text,
  p_currency text,
  p_management_mode text default 'not_recorded',
  p_address_line1 text default null,
  p_address_line2 text default null,
  p_locality text default null,
  p_region text default null,
  p_postal_code text default null,
  p_country_code text default null,
  p_idempotency_key text default null,
  p_correlation_id uuid default null
)
returns public.properties
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_create_property(p_workspace_id, p_label, p_jurisdiction_code, p_timezone, p_currency,
    p_management_mode, p_address_line1, p_address_line2, p_locality, p_region, p_postal_code, p_country_code,
    p_idempotency_key, p_correlation_id)
$$;

create function public.update_property(
  p_property_id uuid,
  p_expected_version integer,
  p_label text,
  p_management_mode text,
  p_timezone text,
  p_address_line1 text,
  p_address_line2 text,
  p_locality text,
  p_region text,
  p_postal_code text,
  p_country_code text,
  p_status text,
  p_correlation_id uuid default null
)
returns public.properties
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_update_property(p_property_id, p_expected_version, p_label, p_management_mode, p_timezone,
    p_address_line1, p_address_line2, p_locality, p_region, p_postal_code, p_country_code, p_status, p_correlation_id)
$$;

create function public.record_authority_version(
  p_property_id uuid,
  p_expected_current_version_no integer,
  p_mode text,
  p_effective_from date default null,
  p_note text default null,
  p_correlation_id uuid default null
)
returns public.authority_versions
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_record_authority_version(p_property_id, p_expected_current_version_no, p_mode,
    p_effective_from, p_note, p_correlation_id)
$$;

create function public.create_party(
  p_workspace_id uuid,
  p_kind text,
  p_display_name text,
  p_idempotency_key text default null,
  p_correlation_id uuid default null
)
returns public.parties
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_create_party(p_workspace_id, p_kind, p_display_name, p_idempotency_key, p_correlation_id)
$$;

create function public.update_party(
  p_party_id uuid,
  p_expected_version integer,
  p_display_name text,
  p_status text,
  p_correlation_id uuid default null
)
returns public.parties
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_update_party(p_party_id, p_expected_version, p_display_name, p_status, p_correlation_id)
$$;

create function public.link_property_party(
  p_property_id uuid,
  p_party_id uuid,
  p_role text,
  p_effective_from date default null,
  p_effective_to date default null,
  p_idempotency_key text default null,
  p_correlation_id uuid default null
)
returns public.property_parties
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_link_property_party(p_property_id, p_party_id, p_role, p_effective_from, p_effective_to,
    p_idempotency_key, p_correlation_id)
$$;

create function public.update_property_party(
  p_property_party_id uuid,
  p_expected_version integer,
  p_effective_from date,
  p_effective_to date,
  p_status text,
  p_correlation_id uuid default null
)
returns public.property_parties
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_update_property_party(p_property_party_id, p_expected_version, p_effective_from,
    p_effective_to, p_status, p_correlation_id)
$$;

create function public.create_space(
  p_property_id uuid,
  p_label text,
  p_kind text,
  p_access_class text default 'unassigned',
  p_parent_space_id uuid default null,
  p_description text default null,
  p_sort_order integer default 0,
  p_idempotency_key text default null,
  p_correlation_id uuid default null
)
returns public.spaces
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_create_space(p_property_id, p_label, p_kind, p_access_class, p_parent_space_id,
    p_description, p_sort_order, p_idempotency_key, p_correlation_id)
$$;

create function public.update_space(
  p_space_id uuid,
  p_expected_version integer,
  p_label text,
  p_kind text,
  p_access_class text,
  p_parent_space_id uuid,
  p_description text,
  p_sort_order integer,
  p_status text,
  p_correlation_id uuid default null
)
returns public.spaces
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_update_space(p_space_id, p_expected_version, p_label, p_kind, p_access_class,
    p_parent_space_id, p_description, p_sort_order, p_status, p_correlation_id)
$$;

create function public.create_asset(
  p_property_id uuid,
  p_label text,
  p_category text,
  p_space_id uuid default null,
  p_condition text default 'unknown',
  p_description text default null,
  p_manufacturer text default null,
  p_model text default null,
  p_installed_on date default null,
  p_warranty_expires_on date default null,
  p_idempotency_key text default null,
  p_correlation_id uuid default null
)
returns public.assets
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_create_asset(p_property_id, p_label, p_category, p_space_id, p_condition, p_description,
    p_manufacturer, p_model, p_installed_on, p_warranty_expires_on, p_idempotency_key, p_correlation_id)
$$;

create function public.update_asset(
  p_asset_id uuid,
  p_expected_version integer,
  p_label text,
  p_category text,
  p_space_id uuid,
  p_condition text,
  p_description text,
  p_manufacturer text,
  p_model text,
  p_installed_on date,
  p_warranty_expires_on date,
  p_status text,
  p_correlation_id uuid default null
)
returns public.assets
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_update_asset(p_asset_id, p_expected_version, p_label, p_category, p_space_id,
    p_condition, p_description, p_manufacturer, p_model, p_installed_on, p_warranty_expires_on, p_status,
    p_correlation_id)
$$;

------------------------------------------------------------------------------
-- Execute privileges: authenticated may call the wrappers (and, because the
-- wrappers are SECURITY INVOKER, the implementations). Nothing else.
------------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig, n.nspname as schema_name, p.proname
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'private' and (p.proname like 'cmd\_%' or p.proname in (
             'raise_constraint_error', 'require_expected_version', 'raise_version_conflict', 'changed_fields',
             'authorize_property', 'check_parent_space', 'check_asset_space')))
       or (n.nspname = 'public' and p.proname in (
             'create_property', 'update_property', 'record_authority_version', 'create_party', 'update_party',
             'link_property_party', 'update_property_party', 'create_space', 'update_space',
             'create_asset', 'update_asset'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.sig);
    if r.schema_name = 'public' or r.proname like 'cmd\_%' then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
  end loop;
end
$$;
