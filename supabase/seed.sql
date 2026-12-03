-- Local synthetic seed. Applied by `supabase db reset` on a developer's
-- machine and in CI only. Never applied to hosted staging (the CLI seeds the
-- local database only, and the deployment procedure never runs it remotely).
--
-- Creates the local development workspace and an EMPTY T35 learning
-- property. T35 is a Madrid co-living learning property (ADR-0012): no
-- address, rooms, people, agreements, rents or assets are recorded here,
-- because none have been provided from authorised evidence. Do not add
-- invented inventory to make screens look populated.
--
-- Users and memberships are created by `npm run local:bootstrap`, which uses
-- the same named admin operations as staging.

do $$
declare
  v_workspace public.workspaces;
  v_property_id uuid := '00000000-0000-4000-8000-0000000000a1';
  v_authority_id uuid := '00000000-0000-4000-8000-0000000000b1';
  v_correlation uuid := '00000000-0000-4000-8000-0000000000c1';
begin
  insert into public.workspaces (id, name, slug, data_classification)
  values ('00000000-0000-4000-8000-000000000001', 'Property OS development (synthetic)', 'property-os-dev', 'synthetic')
  returning * into v_workspace;
  perform private.record_change(v_workspace.id, null, 'system', null,
    'workspace.created', 'workspace', v_workspace.id, 1, v_correlation,
    jsonb_build_object('data_classification', 'synthetic', 'source', 'local_seed'));

  insert into public.properties (
    id, workspace_id, label, jurisdiction_code, timezone, currency, management_mode, usage_mode
  ) values (
    v_property_id, v_workspace.id, 'T35', 'ES-MD', 'Europe/Madrid', 'EUR', 'not_recorded', 'learning_only'
  );

  insert into public.authority_versions (
    id, workspace_id, property_id, version_no, mode, effective_from, note
  ) values (
    v_authority_id, v_workspace.id, v_property_id, 1, 'learning_only',
    (now() at time zone 'Europe/Madrid')::date,
    'Learning-only record. No operational mandate, external actions or legal rules.'
  );

  perform private.record_change(v_workspace.id, v_property_id, 'system', null,
    'property.created', 'property', v_property_id, 1, v_correlation,
    jsonb_build_object('jurisdiction_code', 'ES-MD', 'currency', 'EUR', 'timezone', 'Europe/Madrid',
      'usage_mode', 'learning_only', 'management_mode', 'not_recorded', 'source', 'local_seed'));
  perform private.record_change(v_workspace.id, v_property_id, 'system', null,
    'authority.recorded', 'authority_version', v_authority_id, 1, v_correlation,
    jsonb_build_object('mode', 'learning_only', 'version_no', 1, 'verification_status', 'unverified'));
end
$$;
