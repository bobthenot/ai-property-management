-- =============================================================================
-- Property locale (TRI-008, 7 December 2026). Forward-only.
--
-- Each property gets a display locale (BCP 47, e.g. es-ES, en-US) that decides
-- how its money and dates are written. It is chosen from the property's
-- address when the owner adds it through the maps search, and the owner can
-- change it at any time: unlike currency and jurisdiction it changes only
-- presentation, never stored amounts or rules.
--
-- NULL means "not chosen": the application then uses the default for the
-- property's country (country_code, else the country of jurisdiction_code).
-- Existing rows stay NULL, so nothing is rewritten.
-- =============================================================================

grant create on schema private to property_os_command_owner;

alter table public.properties
  add column locale text,
  add constraint properties_locale_check
    check (locale is null or locale ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$');

comment on column public.properties.locale is
  'Display locale (BCP 47) for money and dates. NULL: use the default for the property''s country.';

------------------------------------------------------------------------------
-- Command: set (or clear) a property's locale. Editors and above.
------------------------------------------------------------------------------
create function private.cmd_set_property_locale(
  p_property_id uuid,
  p_expected_version integer,
  p_locale text,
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
  v_current integer;
  v_state text; v_constraint text; v_column text;
begin
  v_old := private.authorize_property(p_property_id, 'editor', false);
  perform private.require_expected_version(p_expected_version);
  if v_old.status = 'archived' then
    perform private.raise_error(409, 'property_archived');
  end if;

  begin
    update public.properties
       set locale = nullif(btrim(p_locale), ''),
           version = version + 1,
           updated_at = now(),
           updated_by = v_actor
     where id = p_property_id and version = p_expected_version
    returning * into v_new;
  exception
    when check_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  if v_new.id is null then
    select version into v_current from public.properties where id = p_property_id;
    perform private.raise_version_conflict('property', p_property_id, v_current);
  end if;

  perform private.record_change(v_new.workspace_id, v_new.id, 'user', v_actor,
    'property.updated', 'property', v_new.id, v_new.version, p_correlation_id,
    jsonb_build_object('changed_fields', to_jsonb(array['locale']), 'locale', v_new.locale, 'previous_locale', v_old.locale));
  return v_new;
end;
$$;

alter function private.cmd_set_property_locale(uuid, integer, text, uuid) owner to property_os_command_owner;

create function public.set_property_locale(
  p_property_id uuid,
  p_expected_version integer,
  p_locale text,
  p_correlation_id uuid default null
)
returns public.properties
language sql
security invoker
set search_path = ''
as $$
  select * from private.cmd_set_property_locale(p_property_id, p_expected_version, p_locale, p_correlation_id)
$$;

revoke all on function private.cmd_set_property_locale(uuid, integer, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_property_locale(uuid, integer, text, uuid) from public, anon, authenticated, service_role;
grant execute on function private.cmd_set_property_locale(uuid, integer, text, uuid) to authenticated;
grant execute on function public.set_property_locale(uuid, integer, text, uuid) to authenticated;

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
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-07.property-locale') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
