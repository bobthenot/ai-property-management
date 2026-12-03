-- Property OS: consolidation of the platform branches (main + PRs #16, #18,
-- #17, #15) into one schema. Forward-only: the released M1 migrations
-- (supabase/released-migrations.json) are untouched, and nothing here
-- rewrites an existing application row except closing stale reservations
-- and retiring a withdrawn contact role, both recorded below.
--
-- 1. Data classification: the 'founder_test' classification proposed in
--    20261203220000 is NOT approved for shared staging (founders,
--    2026-12-03). The synthetic-only release boundary of M1 is restored:
--    a workspace is 'synthetic' or 'deidentified'. A database that holds a
--    founder_test workspace stops here instead of silently relabelling it.
-- 2. One lease file path: documents + the private property-documents bucket
--    (M3, 20261203230000) are the only home of a lease file. The CLI path
--    from 20261203220000/220100 (lease-documents bucket, lease_versions with
--    their own object key, agent_record_lease_version) is removed. A lease
--    version always points at its source document. agent_current_lease now
--    returns that document, so the agent runtime reads the verified bytes.
-- 3. One contractor directory: maintenance_contacts (20261203233000) is the
--    only source of who fixes what. The channel_contacts role
--    'urgent_tradie' (safety auto-dispatch number) is withdrawn; the safety
--    desk looks up the property's 'safety' / 'emergency' maintenance contact.
-- 4. Direct-to-storage upload: finalize now requires that the object was
--    written by the reserving member inside the reservation window, and a
--    new reservation closes the property's expired ones (upload_expired).
-- 5. Raw provider payloads: redacted, bounded retention.
-- 6. Evidence rows cannot be truncated.
-- 7. Readiness: the newest migration reports the consolidated schema
--    version. Earlier versions stay in earlier migrations, so a database
--    that stopped part-way reports an older version (readiness: mismatch).

------------------------------------------------------------------------------
-- 1. Synthetic-only release boundary
------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.workspaces where data_classification not in ('synthetic', 'deidentified')) then
    raise exception using
      errcode = 'P0001',
      message = 'consolidation_blocked_founder_test_workspace',
      detail = 'A workspace is classified founder_test, which is not approved. Export or delete its records and reclassify it before applying this migration.';
  end if;
end
$$;
alter table public.workspaces drop constraint workspaces_data_classification_gate;
alter table public.workspaces add constraint workspaces_data_classification_gate
  check (data_classification in ('synthetic', 'deidentified'));
comment on column public.workspaces.data_classification is
  'Declared classification (synthetic or deidentified). A label, not content inspection: real personal data is prohibited by operating rule until the privacy gates are met.';

------------------------------------------------------------------------------
-- 2. One lease file path (documents + property-documents)
------------------------------------------------------------------------------
drop function public.agent_record_lease_version(uuid, text, text, text, text, text, bigint);
drop function private.agent_record_lease_version(uuid, text, text, text, text, text, bigint);

alter table public.lease_versions drop column source_object_key;
-- New lease versions always cite their source document. NOT VALID keeps a
-- developer's local rows from the removed CLI path readable; no such rows
-- exist on any shared database (these tables were never released).
alter table public.lease_versions
  add constraint lease_versions_source_document_required check (source_document_id is not null) not valid;

create or replace function private.agent_current_lease(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return (select to_jsonb(l) || jsonb_build_object('document', jsonb_build_object(
             'id', d.id, 'object_key', d.object_key, 'ingestion_state', d.ingestion_state,
             'sha256', d.sha256, 'media_type', d.media_type, 'byte_size', d.byte_size))
            from public.lease_versions l
            join public.documents d
              on d.workspace_id = l.workspace_id and d.property_id = l.property_id and d.id = l.source_document_id
           where l.property_id = p_property_id and l.status <> 'superseded'
           order by l.created_at desc limit 1);
end;
$$;

-- The lease-documents bucket held only CLI uploads. Removed when empty; a
-- developer database that still has objects there keeps the (unused,
-- service-role-only) bucket and is told to reset.
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'lease-documents') then
    raise warning 'lease-documents bucket still holds objects; it is no longer used. Reset the local database to remove it.';
  else
    -- Supabase blocks SQL deletes from storage tables unless explicitly
    -- allowed for the transaction; safe here because the bucket is empty.
    perform set_config('storage.allow_delete_query', 'true', true);
    delete from storage.buckets where id = 'lease-documents';
    perform set_config('storage.allow_delete_query', 'false', true);
  end if;
end
$$;

------------------------------------------------------------------------------
-- 3. One contractor directory (maintenance_contacts)
------------------------------------------------------------------------------
update public.channel_contacts set status = 'retired' where role = 'urgent_tradie' and status = 'active';
alter table public.channel_contacts drop constraint channel_contacts_role_check;
alter table public.channel_contacts add constraint channel_contacts_role_check
  check (role in ('tenant', 'unverified', 'owner', 'backup') or (role = 'urgent_tradie' and status = 'retired'));
comment on column public.channel_contacts.role is
  'tenant, unverified, owner or backup. Contractors (including the urgent safety tradie) live in maintenance_contacts; urgent_tradie survives only on retired rows.';

------------------------------------------------------------------------------
-- 4. Direct-to-storage upload: reservation window and uploader binding
------------------------------------------------------------------------------
create or replace function private.cmd_reserve_lease_document(
  p_property_id uuid,
  p_original_name text,
  p_media_type text,
  p_byte_size bigint,
  p_sha256 text,
  p_tenancy_label text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_doc public.documents;
  v_id uuid := gen_random_uuid();
  v_stale public.documents;
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'editor');
  -- Consolidation: reservations whose upload window (1 hour) has passed are
  -- closed as rejected/upload_expired, so an interrupted upload never stays
  -- pending forever and the member can simply start again. Any bytes that
  -- did arrive stay unreadable (members read only 'ready' documents).
  for v_stale in
    update public.documents
       set ingestion_state = 'rejected', rejection_code = 'upload_expired', finalized_at = now()
     where property_id = p_property_id and ingestion_state = 'pending_upload' and created_at < now() - interval '1 hour'
    returning *
  loop
    -- Recorded as the system closing it, not as the member who happened to reserve next.
    perform private.record_change(v_stale.workspace_id, v_stale.property_id, 'system', null,
      'document.upload_expired', 'document', v_stale.id, v_stale.version, p_correlation_id, '{}'::jsonb);
  end loop;
  if p_tenancy_label is null or not private.is_clean_text(btrim(p_tenancy_label), 1, 120) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'tenancy_label'));
  end if;
  select * into v_doc from public.documents
   where property_id = p_property_id and sha256 = p_sha256 and ingestion_state in ('verifying', 'ready');
  if found then
    return jsonb_build_object('document', to_jsonb(v_doc), 'duplicate', true);
  end if;
  begin
    insert into public.documents (id, workspace_id, property_id, original_name, media_type, byte_size, sha256, object_key,
      document_kind, created_by, updated_by)
    values (v_id, v_property.workspace_id, p_property_id, btrim(p_original_name), p_media_type, p_byte_size, p_sha256,
      v_property.workspace_id::text || '/' || p_property_id::text || '/' || v_id::text || '/original',
      'lease', v_actor, v_actor)
    returning * into v_doc;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_doc.workspace_id, p_property_id, 'user', v_actor,
    'document.reserved', 'document', v_doc.id, v_doc.version, p_correlation_id,
    jsonb_build_object('media_type', v_doc.media_type, 'byte_size', v_doc.byte_size, 'document_kind', v_doc.document_kind,
      'tenancy_label_present', true));
  return jsonb_build_object('document', to_jsonb(v_doc), 'duplicate', false);
end;
$$;

create or replace function private.cmd_finalize_lease_document(
  p_document_id uuid,
  p_tenancy_label text,
  p_title text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_doc public.documents;
  v_size bigint;
  v_owner text;
  v_uploaded_at timestamptz;
  v_tenancy public.tenancies;
  v_lease public.lease_versions;
  v_prev public.lease_versions;
  v_run public.extraction_runs;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_doc from public.documents where id = p_document_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'document'));
  end if;
  perform private.authorize_property(v_doc.property_id, 'editor');
  select * into v_doc from public.documents where id = p_document_id for update;
  if v_doc.ingestion_state <> 'pending_upload' then
    perform private.raise_error(409, 'document_not_pending', jsonb_build_object('state', v_doc.ingestion_state));
  end if;
  if v_doc.created_by is distinct from v_actor then
    perform private.raise_error(403, 'forbidden');
  end if;
  select (o.metadata ->> 'size')::bigint, o.owner_id, o.created_at into v_size, v_owner, v_uploaded_at
    from storage.objects o
   where o.bucket_id = 'property-documents' and o.name = v_doc.object_key
     -- Only the current copy (storage versions that archive old copies);
     -- read through jsonb so older storage schemas without these columns work too.
     and (to_jsonb(o) ->> 'archived_at') is null
     and coalesce((to_jsonb(o) ->> 'is_delete_marker')::boolean, false) = false;
  if v_size is null then
    perform private.raise_error(409, 'upload_missing');
  end if;
  if v_size <> v_doc.byte_size then
    perform private.raise_error(422, 'upload_size_mismatch');
  end if;
  -- Consolidation: the bytes must have been written by the member who
  -- reserved the document (direct upload with a signed URL issued under
  -- their own session), inside the reservation window.
  if v_owner is distinct from v_actor::text then
    perform private.raise_error(403, 'upload_not_owned');
  end if;
  if v_uploaded_at > v_doc.created_at + interval '1 hour' then
    perform private.raise_error(409, 'upload_window_expired');
  end if;

  begin
    update public.documents set ingestion_state = 'verifying', finalized_at = now(), updated_by = v_actor
     where id = v_doc.id returning * into v_doc;

    select * into v_lease from public.lease_versions where property_id = v_doc.property_id and source_sha256 = v_doc.sha256;
    if v_lease.id is null then
      select * into v_tenancy from public.tenancies
       where property_id = v_doc.property_id and label = btrim(p_tenancy_label) and status <> 'ended'
       order by created_at desc limit 1 for update;
      if v_tenancy.id is null then
        insert into public.tenancies (workspace_id, property_id, label, created_by, updated_by)
        values (v_doc.workspace_id, v_doc.property_id, btrim(p_tenancy_label), v_actor, v_actor)
        returning * into v_tenancy;
        perform private.record_change(v_tenancy.workspace_id, v_tenancy.property_id, 'user', v_actor,
          'tenancy.created', 'tenancy', v_tenancy.id, v_tenancy.version, p_correlation_id, '{}'::jsonb);
      end if;
      for v_prev in
        update public.lease_versions set status = 'superseded', updated_by = v_actor
         where tenancy_id = v_tenancy.id and status <> 'superseded' returning *
      loop
        perform private.record_change(v_prev.workspace_id, v_prev.property_id, 'user', v_actor,
          'lease_version.superseded', 'lease_version', v_prev.id, v_prev.version, p_correlation_id, '{}'::jsonb);
      end loop;
      insert into public.lease_versions (workspace_id, property_id, tenancy_id, version_no, title, source_sha256,
        source_media_type, source_byte_size, source_document_id, created_by, updated_by)
      values (v_doc.workspace_id, v_doc.property_id, v_tenancy.id,
        coalesce((select max(version_no) from public.lease_versions where tenancy_id = v_tenancy.id), 0) + 1,
        coalesce(nullif(btrim(p_title), ''), v_doc.original_name), v_doc.sha256, v_doc.media_type, v_doc.byte_size,
        v_doc.id, v_actor, v_actor)
      returning * into v_lease;
      perform private.record_change(v_lease.workspace_id, v_lease.property_id, 'user', v_actor,
        'lease_version.recorded', 'lease_version', v_lease.id, v_lease.version, p_correlation_id,
        jsonb_build_object('version_no', v_lease.version_no, 'tenancy_id', v_lease.tenancy_id, 'document_id', v_doc.id));
    end if;
    insert into public.document_links (workspace_id, property_id, document_id, lease_version_id, link_kind, created_by)
    values (v_doc.workspace_id, v_doc.property_id, v_doc.id, v_lease.id, 'lease_source', v_actor)
    on conflict do nothing;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  perform private.record_change(v_doc.workspace_id, v_doc.property_id, 'user', v_actor,
    'document.received', 'document', v_doc.id, v_doc.version, p_correlation_id,
    jsonb_build_object('lease_version_id', v_lease.id));
  v_run := private.queue_extraction(v_doc, v_lease.id, v_actor, p_correlation_id);
  return jsonb_build_object('document', to_jsonb(v_doc), 'lease_version', to_jsonb(v_lease), 'run', to_jsonb(v_run));
end;
$$;

------------------------------------------------------------------------------
-- 5. Raw provider payloads: bounded retention and workspace-bound key
--
-- The SMS adapter now stores the provider envelope with the REDACTED text
-- only (src/integrations/sms/telnyx/webhook.ts). Raw payloads are debugging
-- data, not the record (messages is), so they are kept for at most 30 days:
-- agent_purge_raw_payloads deletes older rows and is the only delete path.
-- Updates stay forbidden.
------------------------------------------------------------------------------
drop trigger message_raw_payloads_append_only on private.message_raw_payloads;
create trigger message_raw_payloads_no_update
  before update on private.message_raw_payloads
  for each row execute function private.reject_mutation();
create trigger message_raw_payloads_no_truncate
  before truncate on private.message_raw_payloads
  for each statement execute function private.reject_mutation();
grant delete on table private.message_raw_payloads to property_os_command_owner;
alter table private.message_raw_payloads
  add constraint message_raw_payloads_message_scope_fkey foreign key (workspace_id, message_id)
    references public.messages (workspace_id, id);

create function private.agent_purge_raw_payloads(p_older_than_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.require_agent_operation();
  if p_older_than_days is null or p_older_than_days < 1 or p_older_than_days > 30 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'older_than_days'));
  end if;
  delete from private.message_raw_payloads where created_at < now() - make_interval(days => p_older_than_days);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
grant create on schema private to property_os_command_owner;
alter function private.agent_purge_raw_payloads(integer) owner to property_os_command_owner;
revoke create on schema private from property_os_command_owner;
revoke all on function private.agent_purge_raw_payloads(integer) from public, anon, authenticated, service_role;
grant execute on function private.agent_purge_raw_payloads(integer) to service_role;

create function public.agent_purge_raw_payloads(p_older_than_days integer default 30)
returns integer language sql security invoker set search_path = ''
as $$ select private.agent_purge_raw_payloads(p_older_than_days) $$;
revoke all on function public.agent_purge_raw_payloads(integer) from public, anon, authenticated, service_role;
grant execute on function public.agent_purge_raw_payloads(integer) to service_role;

------------------------------------------------------------------------------
-- 6. Evidence integrity: evidence rows and their links cannot be truncated
-- (update and delete were already rejected).
------------------------------------------------------------------------------
create trigger evidence_no_truncate
  before truncate on public.evidence
  for each statement execute function private.reject_mutation();
create trigger fact_proposal_evidence_no_truncate
  before truncate on public.fact_proposal_evidence
  for each statement execute function private.reject_mutation();

------------------------------------------------------------------------------
-- 7. Readiness probe: the consolidated schema version.
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-04.consolidated')
$$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
