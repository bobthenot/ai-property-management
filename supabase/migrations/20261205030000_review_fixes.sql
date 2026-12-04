-- =============================================================================
-- Phase 2: fixes from the independent adversarial review (forward-only).
--
--  1. Expiry of an outbound action now persists: deciding on an expired
--     action records the expiry and returns it (no rollback), and
--     agent_expire_outbound_actions sweeps expired actions and cancels their
--     dispatches.
--  2. Finishing a dispatch action moves the dispatch in the same transaction
--     (confirmed -> sent, failed -> failed); an owner can settle an
--     'unknown' outcome (confirm_sent / confirm_not_sent).
--  3. An action can begin only while its subject is still live, and a
--     dispatch leaving awaiting_owner revokes or expires its open action.
--  4. Discarding an intake withdraws its proposed version (freeing the
--     amendment slot); re-using recorded bytes is allowed only for a version
--     still under review.
--  5. Import: a skipped look-alike row still marks its bank transaction id.
--  6. Activation needs an owner or admin; owner-entered terms need a reason
--     of at least 10 characters.
--  7. Bond changes record the old and new amount in the audit trail.
--  8. Scoping: quote contractors and contacted contractors must cover the
--     case's property; agent proposals are checked against their subject,
--     kind and a bounded expiry; quotes on closed cases cannot be approved;
--     only an owner or admin can mark a case approved by hand.
--  9. activate_tenancy and end_tenancy map constraint errors; a tenancy
--     cannot be ended with a future date (record a notice instead).
-- =============================================================================

grant create on schema private to property_os_command_owner;


------------------------------------------------------------------------------
-- 4. Withdrawn lease versions
------------------------------------------------------------------------------
alter table public.lease_versions drop constraint lease_versions_status_check;
alter table public.lease_versions add constraint lease_versions_status_check
  check (status in ('proposed', 'verified', 'superseded', 'withdrawn'));

create or replace function private.cmd_discard_lease_intake(p_intake_id uuid, p_expected_version integer, p_correlation_id uuid)
returns public.lease_intakes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_intake public.lease_intakes;
  v_tenancy public.tenancies;
  v_property public.properties;
begin
  select * into v_intake from public.lease_intakes where id = p_intake_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_intake'));
  end if;
  perform private.authorize_property(v_intake.property_id, 'editor', false);
  select * into v_intake from public.lease_intakes where id = p_intake_id for update;
  if v_intake.status = 'discarded' then
    return v_intake;
  end if;
  if v_intake.status = 'activated' then
    perform private.raise_error(409, 'intake_activated');
  end if;
  if p_expected_version is distinct from v_intake.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'lease_intake', 'current_version', v_intake.version));
  end if;

  update public.lease_intakes set status = 'discarded', updated_by = v_actor where id = v_intake.id returning * into v_intake;
  perform private.record_change(v_intake.workspace_id, v_intake.property_id, 'user', v_actor,
    'lease_intake.discarded', 'lease_intake', v_intake.id, v_intake.version, p_correlation_id, '{}'::jsonb);

  if v_intake.tenancy_id is not null then
    update public.tenancies set status = 'discarded', updated_by = v_actor
     where id = v_intake.tenancy_id and status = 'draft' returning * into v_tenancy;
    if v_tenancy.id is not null then
      perform private.record_change(v_tenancy.workspace_id, v_tenancy.property_id, 'user', v_actor,
        'tenancy.discarded', 'tenancy', v_tenancy.id, v_tenancy.version, p_correlation_id, '{}'::jsonb);
    end if;
  end if;
  -- The version under review is withdrawn (an amendment's slot is freed).
  if v_intake.lease_version_id is not null then
    update public.lease_versions set status = 'withdrawn', updated_by = v_actor
     where id = v_intake.lease_version_id and status = 'proposed';
  end if;

  if v_intake.creates_property
     and not exists (select 1 from public.tenancies t where t.property_id = v_intake.property_id and t.status in ('draft', 'active'))
     and not exists (select 1 from public.lease_intakes i where i.property_id = v_intake.property_id
                        and i.id <> v_intake.id and i.status in ('awaiting_upload', 'awaiting_review', 'activated')) then
    update public.properties set status = 'archived', updated_by = v_actor, version = version + 1, updated_at = now()
     where id = v_intake.property_id and status = 'active' returning * into v_property;
    if v_property.id is not null then
      perform private.record_change(v_property.workspace_id, v_property.id, 'user', v_actor,
        'property.archived', 'property', v_property.id, v_property.version, p_correlation_id,
        jsonb_build_object('reason', 'lease_intake_discarded'));
    end if;
  end if;
  return v_intake;
end;
$$;

create or replace function private.cmd_finalize_lease_document(
  p_document_id uuid,
  p_tenancy_label text,
  p_title text,
  p_correlation_id uuid,
  p_intake_id uuid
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
  v_intake public.lease_intakes;
  v_tenancy public.tenancies;
  v_lease public.lease_versions;
  v_run public.extraction_runs;
  v_label text;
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
  if p_intake_id is not null then
    select * into v_intake from public.lease_intakes where id = p_intake_id and property_id = v_doc.property_id for update;
    if not found then
      perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_intake'));
    end if;
    if v_intake.status <> 'awaiting_upload' then
      perform private.raise_error(409, 'intake_not_awaiting_upload', jsonb_build_object('state', v_intake.status));
    end if;
  end if;
  select (o.metadata ->> 'size')::bigint, o.owner_id, o.created_at into v_size, v_owner, v_uploaded_at
    from storage.objects o
   where o.bucket_id = 'property-documents' and o.name = v_doc.object_key
     and (to_jsonb(o) ->> 'archived_at') is null
     and coalesce((to_jsonb(o) ->> 'is_delete_marker')::boolean, false) = false;
  if v_size is null then
    perform private.raise_error(409, 'upload_missing');
  end if;
  if v_size <> v_doc.byte_size then
    perform private.raise_error(422, 'upload_size_mismatch');
  end if;
  if v_owner is distinct from v_actor::text then
    perform private.raise_error(403, 'upload_not_owned');
  end if;
  if v_uploaded_at > v_doc.created_at + interval '1 hour' then
    perform private.raise_error(409, 'upload_window_expired');
  end if;

  v_label := left(coalesce(nullif(btrim(p_tenancy_label), ''), 'Agreement: ' || v_doc.original_name), 120);
  begin
    update public.documents set ingestion_state = 'verifying', finalized_at = now(), updated_by = v_actor
     where id = v_doc.id returning * into v_doc;

    -- The same bytes already recorded for this property (e.g. a re-upload
    -- after a rejected copy): reuse that version, change nothing.
    select * into v_lease from public.lease_versions where property_id = v_doc.property_id and source_sha256 = v_doc.sha256;
    if v_lease.id is not null and v_lease.status <> 'proposed' then
      -- The same bytes are already an agreement in force, a superseded one, or
      -- a withdrawn draft: never attach a new intake to it.
      perform private.raise_error(409, 'lease_already_recorded', jsonb_build_object('state', v_lease.status));
    end if;
    if v_lease.id is null then
      if v_intake.amends_tenancy_id is not null then
        -- An amendment: a proposed version beside the active one, which stays
        -- in force until the owner accepts the amendment.
        select * into v_tenancy from public.tenancies where id = v_intake.amends_tenancy_id for update;
        if v_tenancy.status <> 'active' then
          perform private.raise_error(409, 'tenancy_not_active', jsonb_build_object('state', v_tenancy.status));
        end if;
        if exists (select 1 from public.lease_versions where tenancy_id = v_tenancy.id and status = 'proposed') then
          perform private.raise_error(409, 'amendment_pending');
        end if;
      else
        insert into public.tenancies (workspace_id, property_id, label, created_by, updated_by)
        values (v_doc.workspace_id, v_doc.property_id, v_label, v_actor, v_actor)
        returning * into v_tenancy;
        perform private.record_change(v_tenancy.workspace_id, v_tenancy.property_id, 'user', v_actor,
          'tenancy.created', 'tenancy', v_tenancy.id, v_tenancy.version, p_correlation_id, jsonb_build_object('status', 'draft'));
      end if;
      insert into public.lease_versions (workspace_id, property_id, tenancy_id, version_no, title, source_sha256,
        source_media_type, source_byte_size, source_document_id, created_by, updated_by)
      values (v_doc.workspace_id, v_doc.property_id, v_tenancy.id,
        coalesce((select max(version_no) from public.lease_versions where tenancy_id = v_tenancy.id), 0) + 1,
        left(coalesce(nullif(btrim(p_title), ''), v_doc.original_name), 200), v_doc.sha256, v_doc.media_type, v_doc.byte_size,
        v_doc.id, v_actor, v_actor)
      returning * into v_lease;
      perform private.record_change(v_lease.workspace_id, v_lease.property_id, 'user', v_actor,
        'lease_version.recorded', 'lease_version', v_lease.id, v_lease.version, p_correlation_id,
        jsonb_build_object('version_no', v_lease.version_no, 'tenancy_id', v_lease.tenancy_id, 'document_id', v_doc.id,
          'status', 'proposed'));
    end if;
    insert into public.document_links (workspace_id, property_id, document_id, lease_version_id, link_kind, created_by)
    values (v_doc.workspace_id, v_doc.property_id, v_doc.id, v_lease.id, 'lease_source', v_actor)
    on conflict do nothing;

    if v_intake.id is not null then
      update public.lease_intakes
         set status = 'awaiting_review', document_id = v_doc.id, tenancy_id = v_lease.tenancy_id,
             lease_version_id = v_lease.id, updated_by = v_actor
       where id = v_intake.id returning * into v_intake;
    elsif not exists (select 1 from public.lease_intakes where document_id = v_doc.id) then
      insert into public.lease_intakes (workspace_id, property_id, document_id, tenancy_id, lease_version_id, status,
        created_by, updated_by)
      values (v_doc.workspace_id, v_doc.property_id, v_doc.id, v_lease.tenancy_id, v_lease.id, 'awaiting_review',
        v_actor, v_actor)
      returning * into v_intake;
    end if;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  perform private.record_change(v_doc.workspace_id, v_doc.property_id, 'user', v_actor,
    'document.received', 'document', v_doc.id, v_doc.version, p_correlation_id,
    jsonb_build_object('lease_version_id', v_lease.id));
  v_run := private.queue_extraction(v_doc, v_lease.id, v_actor, p_correlation_id);
  return jsonb_build_object('document', to_jsonb(v_doc), 'lease_version', to_jsonb(v_lease), 'run', to_jsonb(v_run),
    'intake', to_jsonb(v_intake));
end;
$$;

create or replace function private.cmd_activate_tenancy(
  p_lease_version_id uuid,
  p_expected_tenancy_version integer,
  p_scope text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_lease public.lease_versions;
  v_tenancy public.tenancies;
  v_prev public.lease_versions;
  v_blockers jsonb;
  v_terms jsonb;
  v_start date;
  v_end date;
  v_name text;
  v_names text[];
  v_party public.parties;
  v_part public.tenancy_participants;
  v_has_leaseholder boolean;
  v_amendment boolean;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_lease from public.lease_versions where id = p_lease_version_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_version'));
  end if;
  perform private.authorize_property(v_lease.property_id, 'admin');
  -- Serialise activations on one property (overlap rule), then lock rows.
  perform pg_advisory_xact_lock(hashtextextended('tenancy-activation:' || v_lease.property_id::text, 0));
  select * into v_tenancy from public.tenancies where id = v_lease.tenancy_id for update;
  perform 1 from public.lease_versions where tenancy_id = v_tenancy.id order by version_no for update;
  select * into v_lease from public.lease_versions where id = p_lease_version_id;

  -- Idempotent: activating the version already in force changes nothing.
  if v_lease.status = 'verified' and v_tenancy.status = 'active' then
    return jsonb_build_object('tenancy', to_jsonb(v_tenancy), 'lease_version', to_jsonb(v_lease), 'already_active', true);
  end if;
  if p_expected_tenancy_version is distinct from v_tenancy.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy', 'current_version', v_tenancy.version));
  end if;
  if p_scope is not null and p_scope not in ('whole_property', 'part') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'scope'));
  end if;
  if p_scope is not null and v_tenancy.status = 'draft' and p_scope <> v_tenancy.scope then
    update public.tenancies set scope = p_scope, updated_by = v_actor where id = v_tenancy.id returning * into v_tenancy;
  end if;

  v_blockers := private.lease_activation_blockers(v_lease.id);
  if jsonb_array_length(v_blockers) > 0 then
    perform private.raise_error(422, 'activation_blocked',
      jsonb_build_object('state', v_blockers -> 0 ->> 'code', 'field', v_blockers -> 0 ->> 'field'));
  end if;

  select jsonb_object_agg(f.field_key, jsonb_build_object('value', f.value_json, 'factId', f.id,
           'source', case when exists (select 1 from public.fact_proposal_evidence e where e.proposal_id = f.proposal_id)
                          then 'document' else 'owner_entered' end))
    into v_terms
    from public.verified_facts f where f.lease_version_id = v_lease.id and f.status = 'current';
  v_start := (v_terms -> 'lease_start' ->> 'value')::date;
  v_end := case when v_terms -> 'term_type' ->> 'value' = 'fixed' then (v_terms -> 'lease_end' ->> 'value')::date end;
  v_amendment := v_tenancy.status = 'active';

  begin
  -- The version it replaces ends the day before.
  for v_prev in
    update public.lease_versions set status = 'superseded', effective_to = v_start - 1, updated_by = v_actor
     where tenancy_id = v_tenancy.id and status = 'verified' returning *
  loop
    perform private.record_change(v_prev.workspace_id, v_prev.property_id, 'user', v_actor,
      'lease_version.superseded', 'lease_version', v_prev.id, v_prev.version, p_correlation_id,
      jsonb_build_object('superseded_by', v_lease.id));
  end loop;

  update public.lease_versions
     set status = 'verified', effective_from = v_start, effective_to = v_end,
         confirmed_terms = jsonb_build_object('schemaVersion', 1, 'terms', v_terms,
           'currency', (select currency from public.properties where id = v_lease.property_id)),
         activated_at = now(), activated_by = v_actor, updated_by = v_actor
   where id = v_lease.id returning * into v_lease;
  perform private.record_change(v_lease.workspace_id, v_lease.property_id, 'user', v_actor,
    'lease_version.activated', 'lease_version', v_lease.id, v_lease.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'version_no', v_lease.version_no, 'amendment', v_amendment));

  update public.tenancies
     set status = 'active', start_on = coalesce(start_on, v_start), end_on = v_end,
         activated_at = coalesce(activated_at, now()), activated_by = coalesce(activated_by, v_actor), updated_by = v_actor
   where id = v_tenancy.id returning * into v_tenancy;
  perform private.record_change(v_tenancy.workspace_id, v_tenancy.property_id, 'user', v_actor,
    case when v_amendment then 'tenancy.amended' else 'tenancy.activated' end,
    'tenancy', v_tenancy.id, v_tenancy.version, p_correlation_id,
    jsonb_build_object('lease_version_id', v_lease.id, 'scope', v_tenancy.scope));

  -- Participants from the confirmed tenant names. Exact name matches carry
  -- forward on an amendment; names no longer on the agreement end the day
  -- before it starts.
  select array_agg(btrim(n)) into v_names
    from jsonb_array_elements_text(v_terms -> 'tenant_names' -> 'value') n;
  for v_part in
    update public.tenancy_participants tp
       set status = 'ended', effective_to = greatest(tp.effective_from, v_start - 1), updated_by = v_actor
      from public.parties pa
     where tp.tenancy_id = v_tenancy.id and tp.status = 'active' and pa.id = tp.party_id
       and tp.role in ('leaseholder', 'co_tenant')
       and not (lower(pa.display_name) = any (select lower(x) from unnest(v_names) x))
    returning tp.*
  loop
    perform private.record_change(v_part.workspace_id, v_part.property_id, 'user', v_actor,
      'tenancy_participant.ended', 'tenancy_participant', v_part.id, v_part.version, p_correlation_id,
      jsonb_build_object('tenancy_id', v_tenancy.id));
  end loop;
  v_has_leaseholder := exists (select 1 from public.tenancy_participants
                                where tenancy_id = v_tenancy.id and status = 'active' and role = 'leaseholder');
  foreach v_name in array v_names loop
    if exists (select 1 from public.tenancy_participants tp join public.parties pa on pa.id = tp.party_id
                where tp.tenancy_id = v_tenancy.id and tp.status = 'active' and lower(pa.display_name) = lower(v_name)) then
      continue;
    end if;
    insert into public.parties (workspace_id, kind, display_name, created_by, updated_by)
    values (v_tenancy.workspace_id, 'person', left(v_name, 120), v_actor, v_actor)
    returning * into v_party;
    perform private.record_change(v_party.workspace_id, null, 'user', v_actor,
      'party.created', 'party', v_party.id, v_party.version, p_correlation_id, jsonb_build_object('kind', 'person'));
    insert into public.tenancy_participants (workspace_id, property_id, tenancy_id, party_id, role, effective_from,
      introduced_by_lease_version_id, created_by, updated_by)
    values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, v_party.id,
      case when v_has_leaseholder then 'co_tenant' else 'leaseholder' end, v_start, v_lease.id, v_actor, v_actor)
    returning * into v_part;
    v_has_leaseholder := true;
    perform private.record_change(v_part.workspace_id, v_part.property_id, 'user', v_actor,
      'tenancy_participant.added', 'tenancy_participant', v_part.id, v_part.version, p_correlation_id,
      jsonb_build_object('tenancy_id', v_tenancy.id, 'role', v_part.role));
  end loop;

  update public.lease_intakes set status = 'activated', updated_by = v_actor
   where lease_version_id = v_lease.id and status = 'awaiting_review';
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  return jsonb_build_object('tenancy', to_jsonb(v_tenancy), 'lease_version', to_jsonb(v_lease), 'already_active', false);
end;
$$;

create or replace function private.cmd_enter_lease_term(
  p_lease_version_id uuid,
  p_field_key text,
  p_value jsonb,
  p_reason text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_lease public.lease_versions;
  v_type text;
  v_proposal public.fact_proposals;
  v_prior public.verified_facts;
  v_fact public.verified_facts;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_lease from public.lease_versions where id = p_lease_version_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_version'));
  end if;
  perform private.authorize_property(v_lease.property_id, 'editor');
  select * into v_lease from public.lease_versions where id = p_lease_version_id for update;
  if v_lease.status <> 'proposed' then
    perform private.raise_error(409, 'lease_not_under_review', jsonb_build_object('state', v_lease.status));
  end if;
  v_type := private.fact_value_type('lease_version', p_field_key);
  if v_type is null then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'field_key'));
  end if;
  if p_value is null or p_value = 'null'::jsonb or not private.fact_value_ok(p_field_key, v_type, p_value) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'value'));
  end if;
  if p_reason is null or not private.is_clean_text(btrim(p_reason), 10, 500) then
    perform private.raise_error(422, 'reason_required', jsonb_build_object('field', 'reason'));
  end if;

  begin
    insert into public.fact_proposals (workspace_id, property_id, subject_kind, lease_version_id, field_key, value_type,
      value_json, extraction_status, note, status, actor_kind, proposed_by, updated_by)
    values (v_lease.workspace_id, v_lease.property_id, 'lease_version', v_lease.id, p_field_key, v_type,
      p_value, 'found', left('Entered by the owner: ' || btrim(p_reason), 600), 'pending', 'user', v_actor, v_actor)
    returning * into v_proposal;
    select * into v_prior from public.verified_facts
     where lease_version_id = v_lease.id and field_key = p_field_key and status = 'current' for update;
    if v_prior.id is not null then
      update public.verified_facts set status = 'superseded', updated_by = v_actor where id = v_prior.id;
    end if;
    insert into public.verified_facts (workspace_id, property_id, proposal_id, subject_kind, lease_version_id, field_key,
      value_type, value_json, verified_by, supersedes_id, updated_by)
    values (v_lease.workspace_id, v_lease.property_id, v_proposal.id, 'lease_version', v_lease.id, p_field_key,
      v_type, p_value, v_actor, v_prior.id, v_actor)
    returning * into v_fact;
    update public.fact_proposals set status = 'superseded', updated_by = v_actor
     where lease_version_id = v_lease.id and field_key = p_field_key and id <> v_proposal.id and status in ('pending', 'agrees');
    update public.fact_proposals set status = 'verified', updated_by = v_actor where id = v_proposal.id
    returning * into v_proposal;
    insert into public.fact_review_events (workspace_id, property_id, proposal_id, decision, actor_user_id, reason,
      prior_fact_id, verified_fact_id)
    values (v_lease.workspace_id, v_lease.property_id, v_proposal.id, 'entered', v_actor, btrim(p_reason), v_prior.id, v_fact.id);
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_fact.workspace_id, v_fact.property_id, 'user', v_actor,
    'fact.verified', 'verified_fact', v_fact.id, v_fact.version, p_correlation_id,
    jsonb_build_object('subject_kind', 'lease_version', 'lease_version_id', v_lease.id, 'field_key', p_field_key,
      'proposal_id', v_proposal.id, 'supersedes_id', v_prior.id, 'source', 'owner_entered'));
  return jsonb_build_object('proposal', to_jsonb(v_proposal), 'fact', to_jsonb(v_fact));
end;
$$;

create or replace function private.cmd_end_tenancy(p_tenancy_id uuid, p_expected_version integer, p_ended_on date, p_reason text, p_correlation_id uuid)
returns public.tenancies
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_tenancy public.tenancies;
begin
  v_tenancy := private.authorize_operative_tenancy(p_tenancy_id, 'editor');
  if v_tenancy.status <> 'active' then
    perform private.raise_error(409, 'tenancy_not_active', jsonb_build_object('state', v_tenancy.status));
  end if;
  if p_expected_version is distinct from v_tenancy.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy', 'current_version', v_tenancy.version));
  end if;
  if p_ended_on is null or (v_tenancy.start_on is not null and p_ended_on < v_tenancy.start_on)
     or p_ended_on > private.property_local_date(v_tenancy.property_id) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'ended_on'));
  end if;
  if p_reason is null or p_reason not in ('vacated', 'agreement', 'tribunal_order', 'other') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'reason'));
  end if;
  update public.tenancies set status = 'ended', ended_on = p_ended_on, end_on = p_ended_on, end_reason = p_reason, updated_by = v_actor
   where id = v_tenancy.id returning * into v_tenancy;
  update public.lease_versions set effective_to = p_ended_on, updated_by = v_actor
   where tenancy_id = v_tenancy.id and status = 'verified' and (effective_to is null or effective_to > p_ended_on);
  update public.tenancy_participants set status = 'ended', effective_to = greatest(effective_from, p_ended_on), updated_by = v_actor
   where tenancy_id = v_tenancy.id and status = 'active';
  update public.tenancy_notices set status = 'withdrawn', withdrawn_on = p_ended_on, updated_by = v_actor
   where tenancy_id = v_tenancy.id and status = 'active' and ends_on <> p_ended_on;
  perform private.record_change(v_tenancy.workspace_id, v_tenancy.property_id, 'user', v_actor,
    'tenancy.ended', 'tenancy', v_tenancy.id, v_tenancy.version, p_correlation_id,
    jsonb_build_object('reason', p_reason));
  return v_tenancy;
end;
$$;

create or replace function private.cmd_record_bond(
  p_tenancy_id uuid, p_expected_version integer, p_amount_minor bigint, p_status text, p_reference text,
  p_lodged_on date, p_evidence_document_id uuid, p_note text, p_correlation_id uuid)
returns public.tenancy_bonds
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_tenancy public.tenancies;
  v_bond public.tenancy_bonds;
  v_currency text;
  v_old_amount bigint;
  v_state text; v_constraint text; v_column text;
begin
  v_tenancy := private.authorize_operative_tenancy(p_tenancy_id, 'editor');
  select currency into v_currency from public.properties where id = v_tenancy.property_id;
  select * into v_bond from public.tenancy_bonds where tenancy_id = v_tenancy.id for update;
  begin
    if v_bond.id is null then
      if p_expected_version is not null then
        perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy_bond', 'current_version', 0));
      end if;
      insert into public.tenancy_bonds (workspace_id, property_id, tenancy_id, amount_minor, currency, status, reference,
        lodged_on, evidence_document_id, note, created_by, updated_by)
      values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, p_amount_minor, v_currency, p_status,
        nullif(btrim(p_reference), ''), p_lodged_on, p_evidence_document_id, nullif(btrim(p_note), ''), v_actor, v_actor)
      returning * into v_bond;
    else
      v_old_amount := v_bond.amount_minor;
      if p_expected_version is distinct from v_bond.version then
        perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy_bond', 'current_version', v_bond.version));
      end if;
      update public.tenancy_bonds
         set amount_minor = p_amount_minor, status = p_status, reference = nullif(btrim(p_reference), ''), lodged_on = p_lodged_on,
             evidence_document_id = p_evidence_document_id, note = nullif(btrim(p_note), ''), updated_by = v_actor
       where id = v_bond.id returning * into v_bond;
    end if;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_bond.workspace_id, v_bond.property_id, 'user', v_actor,
    'tenancy_bond.recorded', 'tenancy_bond', v_bond.id, v_bond.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'status', v_bond.status, 'amount_minor', v_bond.amount_minor,
      'previous_amount_minor', v_old_amount));
  return v_bond;
end;
$$;

create or replace function private.cmd_import_payments(
  p_tenancy_id uuid, p_file_name text, p_file_sha256 text, p_row_count integer, p_rows jsonb, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_tenancy public.tenancies;
  v_batch public.payment_import_batches;
  v_currency text;
  v_row jsonb;
  v_rownum integer;
  v_date date;
  v_amount bigint;
  v_ref text;
  v_txn text;
  v_key text;
  v_resolution text;
  v_similar boolean;
  v_seen text[] := '{}'::text[];
  v_seen_txn text[] := '{}'::text[];
  v_recorded integer := 0;
  v_skipped integer := 0;
  v_unresolved integer[] := '{}'::integer[];
  v_state text; v_constraint text; v_column text;
begin
  v_tenancy := private.authorize_operative_tenancy(p_tenancy_id, 'editor');
  if p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'file_sha256'));
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 5000 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'rows'));
  end if;
  if p_row_count is null or p_row_count < jsonb_array_length(p_rows) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'row_count'));
  end if;
  select * into v_batch from public.payment_import_batches where tenancy_id = v_tenancy.id and source_sha256 = p_file_sha256;
  if found then
    return jsonb_build_object('batch', to_jsonb(v_batch), 'already_imported', true);
  end if;
  select currency into v_currency from public.properties where id = v_tenancy.property_id;

  -- First pass: validate and find unresolved potential duplicates.
  for v_row in select value from jsonb_array_elements(p_rows) loop
    begin
      v_rownum := (v_row ->> 'row')::integer;
      v_date := (v_row ->> 'receivedOn')::date;
      v_amount := (v_row ->> 'amountMinor')::bigint;
    exception when others then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'rows'));
    end;
    if v_rownum is null or v_rownum < 1 or v_date is null or v_amount is null or v_amount < 1 then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'rows'));
    end if;
    v_ref := nullif(btrim(v_row ->> 'reference'), '');
    v_txn := nullif(btrim(v_row ->> 'transactionId'), '');
    v_key := private.payment_similarity_key(v_date, v_amount, v_ref);
    v_resolution := v_row ->> 'resolution';
    if v_resolution is not null and v_resolution not in ('keep', 'skip') then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'resolution'));
    end if;
    if v_txn is not null and (v_txn = any (v_seen_txn) or exists (select 1 from public.payments_received
         where tenancy_id = v_tenancy.id and source_transaction_id = v_txn and status = 'recorded')) then
      v_seen_txn := v_seen_txn || v_txn;
      continue;  -- definite duplicate: skipped below
    end if;
    v_similar := v_key = any (v_seen) or exists (select 1 from public.payments_received
                   where tenancy_id = v_tenancy.id and status = 'recorded' and similarity_key = v_key);
    if v_similar and v_resolution is null then
      v_unresolved := v_unresolved || v_rownum;
    end if;
    if v_txn is not null then v_seen_txn := v_seen_txn || v_txn; end if;
    v_seen := v_seen || v_key;
  end loop;
  if cardinality(v_unresolved) > 0 then
    perform private.raise_error(409, 'duplicates_unresolved', jsonb_build_object('field', array_to_string(v_unresolved[1:20], ',')));
  end if;

  begin
    insert into public.payment_import_batches (workspace_id, property_id, tenancy_id, source_file_name, source_sha256, row_count,
      recorded_count, skipped_count, created_by)
    values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, btrim(p_file_name), p_file_sha256, p_row_count, 0, 0, v_actor)
    returning * into v_batch;

    v_seen := '{}';
    v_seen_txn := '{}';
    for v_row in select value from jsonb_array_elements(p_rows) loop
      v_rownum := (v_row ->> 'row')::integer;
      v_date := (v_row ->> 'receivedOn')::date;
      v_amount := (v_row ->> 'amountMinor')::bigint;
      v_ref := nullif(btrim(v_row ->> 'reference'), '');
      v_txn := nullif(btrim(v_row ->> 'transactionId'), '');
      v_key := private.payment_similarity_key(v_date, v_amount, v_ref);
      v_resolution := v_row ->> 'resolution';
      if v_txn is not null and (v_txn = any (v_seen_txn) or exists (select 1 from public.payments_received
           where tenancy_id = v_tenancy.id and source_transaction_id = v_txn and status = 'recorded')) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      v_similar := v_key = any (v_seen) or exists (select 1 from public.payments_received
                     where tenancy_id = v_tenancy.id and status = 'recorded' and similarity_key = v_key);
      if v_similar and v_resolution = 'skip' then
        v_skipped := v_skipped + 1;
        v_seen := v_seen || v_key;
        if v_txn is not null then v_seen_txn := v_seen_txn || v_txn; end if;
        continue;
      end if;
      insert into public.payments_received (workspace_id, property_id, tenancy_id, received_on, amount_minor, currency, reference,
        source, import_batch_id, source_row_number, source_transaction_id, similarity_key, kept_despite_similarity,
        created_by, updated_by)
      values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, v_date, v_amount, v_currency, v_ref,
        'import', v_batch.id, v_rownum, v_txn, v_key, v_similar, v_actor, v_actor);
      v_recorded := v_recorded + 1;
      v_seen := v_seen || v_key;
      if v_txn is not null then v_seen_txn := v_seen_txn || v_txn; end if;
    end loop;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  -- The batch is append-only: its counts are written once, here, by
  -- replacing the provisional row inside this transaction.
  perform set_config('property_os.batch_finalise', v_batch.id::text, true);
  update public.payment_import_batches set recorded_count = v_recorded, skipped_count = v_skipped
   where id = v_batch.id returning * into v_batch;
  perform set_config('property_os.batch_finalise', '', true);

  perform private.record_change(v_batch.workspace_id, v_batch.property_id, 'user', v_actor,
    'payment_import.recorded', 'payment_import', v_batch.id, 1, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'recorded', v_recorded, 'skipped', v_skipped));
  return jsonb_build_object('batch', to_jsonb(v_batch), 'already_imported', false);
end;
$$;


------------------------------------------------------------------------------
-- 1, 2, 3. Outbound actions: persistent expiry, subject liveness, one
-- transaction for dispatch outcomes, owner settlement of unknown outcomes
------------------------------------------------------------------------------
create or replace function private.outbound_subject_live(p_action public.outbound_actions)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case p_action.subject_kind
    when 'maintenance_dispatch' then exists (select 1 from public.maintenance_dispatches d
      where d.id = p_action.subject_id and d.property_id = p_action.property_id and d.status = 'awaiting_owner')
    when 'maintenance_case' then exists (select 1 from public.maintenance_cases c
      where c.id = p_action.subject_id and c.property_id = p_action.property_id
        and c.repair_status in ('reported', 'triaged', 'awaiting_quote', 'awaiting_approval', 'approved', 'scheduled'))
    when 'conversation' then exists (select 1 from public.conversations c
      where c.id = p_action.subject_id and c.property_id = p_action.property_id)
    else false end
$$;

-- Sweeper (agent runtime tick): commits expiry and cancels waiting dispatches.
create function private.agent_expire_outbound_actions(p_property_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.outbound_actions;
  v_count integer := 0;
begin
  perform private.agent_property(p_property_id);
  for v_row in
    select * from public.outbound_actions
     where property_id = p_property_id and status in ('proposed', 'awaiting_approval', 'approved') and expires_at <= now()
     for update
  loop
    perform private.expire_outbound_action(v_row);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- When a dispatch leaves awaiting_owner by any other path, its open action
-- can no longer be used.
create function private.dispatch_closes_actions()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'awaiting_owner' and new.status in ('cancelled', 'failed', 'owner_declined', 'timed_out') then
    update public.outbound_actions set status = 'revoked'
     where subject_kind = 'maintenance_dispatch' and subject_id = new.id and status = 'approved';
    update public.outbound_actions set status = 'expired'
     where subject_kind = 'maintenance_dispatch' and subject_id = new.id and status in ('proposed', 'awaiting_approval');
  end if;
  return new;
end;
$$;
create trigger maintenance_dispatches_close_actions
  after update of status on public.maintenance_dispatches
  for each row execute function private.dispatch_closes_actions();


-- Moves a dispatch with its action's outcome (same transaction).
create function private.apply_dispatch_outcome(p_action public.outbound_actions)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_d public.maintenance_dispatches;
begin
  if p_action.subject_kind <> 'maintenance_dispatch' or p_action.status not in ('confirmed', 'failed') then
    return;
  end if;
  select * into v_d from public.maintenance_dispatches where id = p_action.subject_id for update;
  if v_d.id is null or v_d.status <> 'awaiting_owner' then
    return;
  end if;
  update public.maintenance_dispatches
     set status = case when p_action.status = 'confirmed' then 'sent' else 'failed' end,
         sent_at = case when p_action.status = 'confirmed' then now() else sent_at end
   where id = v_d.id returning * into v_d;
  perform private.append_dispatch_event(v_d, case when p_action.status = 'confirmed' then 'sent' else 'send_failed' end,
    jsonb_build_object('action_id', p_action.id));
end;
$$;

create or replace function private.cmd_decide_outbound_action(
  p_action_id uuid, p_expected_version integer, p_decision text, p_payload_sha256 text, p_note text, p_correlation_id uuid)
returns public.outbound_actions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.outbound_actions;
  v_dispatch public.maintenance_dispatches;
begin
  select * into v_row from public.outbound_actions where id = p_action_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'outbound_action'));
  end if;
  perform private.authorize_property(v_row.property_id, 'admin', false);
  select * into v_row from public.outbound_actions where id = p_action_id for update;
  if p_decision is null or p_decision not in ('approve', 'reject', 'revoke', 'confirm_sent', 'confirm_not_sent') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'decision'));
  end if;
  if p_expected_version is distinct from v_row.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'outbound_action', 'current_version', v_row.version));
  end if;
  v_row := private.expire_outbound_action(v_row);
  if v_row.status = 'expired' then
    -- Recorded and returned (not raised), so the expiry is kept.
    return v_row;
  end if;
  if p_decision in ('confirm_sent', 'confirm_not_sent') then
    -- The owner settles an outcome the provider never confirmed.
    if v_row.status <> 'unknown' then
      perform private.raise_error(409, 'action_not_unknown', jsonb_build_object('state', v_row.status));
    end if;
    update public.outbound_actions
       set status = case when p_decision = 'confirm_sent' then 'confirmed' else 'failed' end, outcome_at = now(),
           failure_code = case when p_decision = 'confirm_sent' then null else 'owner_confirmed_not_sent' end,
           decision_note = coalesce(nullif(btrim(p_note), ''), decision_note), updated_by = v_actor
     where id = v_row.id returning * into v_row;
    perform private.apply_dispatch_outcome(v_row);
    perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
      'action.delivery_updated', 'outbound_action', v_row.id, v_row.version, p_correlation_id,
      jsonb_build_object('outcome', v_row.status, 'settled_by', 'owner'));
    return v_row;
  end if;
  if p_decision = 'approve' and not private.outbound_subject_live(v_row) then
    perform private.raise_error(409, 'action_subject_closed');
  end if;
  if p_decision = 'approve' then
    if v_row.status <> 'awaiting_approval' then
      perform private.raise_error(409, 'action_not_awaiting_approval', jsonb_build_object('state', v_row.status));
    end if;
    -- The approval is of exactly what the approver saw.
    if p_payload_sha256 is distinct from v_row.payload_sha256 then
      perform private.raise_error(409, 'payload_changed');
    end if;
    update public.outbound_actions set status = 'approved', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), updated_by = v_actor
     where id = v_row.id returning * into v_row;
  elsif p_decision = 'reject' then
    if v_row.status <> 'awaiting_approval' then
      perform private.raise_error(409, 'action_not_awaiting_approval', jsonb_build_object('state', v_row.status));
    end if;
    update public.outbound_actions set status = 'rejected', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), updated_by = v_actor
     where id = v_row.id returning * into v_row;
  else
    if v_row.status <> 'approved' then
      perform private.raise_error(409, 'action_not_revocable', jsonb_build_object('state', v_row.status));
    end if;
    update public.outbound_actions set status = 'revoked', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), updated_by = v_actor
     where id = v_row.id returning * into v_row;
  end if;

  if v_row.subject_kind = 'maintenance_dispatch' then
    select * into v_dispatch from public.maintenance_dispatches where id = v_row.subject_id for update;
    if v_dispatch.id is not null and v_dispatch.status = 'awaiting_owner' then
      if v_row.status = 'approved' then
        perform private.append_dispatch_event(v_dispatch, 'owner_approved', jsonb_build_object('action_id', v_row.id));
      else
        update public.maintenance_dispatches set status = case when v_row.status = 'rejected' then 'owner_declined' else 'cancelled' end,
               responded_at = case when v_row.status = 'rejected' then now() else responded_at end, deadline_at = null
         where id = v_dispatch.id returning * into v_dispatch;
        perform private.append_dispatch_event(v_dispatch, case when v_row.status = 'rejected' then 'owner_declined' else 'cancelled' end,
          jsonb_build_object('action_id', v_row.id));
      end if;
    end if;
  end if;

  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'approval.recorded', 'outbound_action', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('decision', v_row.status, 'kind', v_row.kind));
  return v_row;
end;
$$;

create or replace function private.agent_begin_outbound_action(p_action_id uuid, p_payload_sha256 text, p_provider text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.outbound_actions;
begin
  perform private.require_agent_operation();
  select * into v_row from public.outbound_actions where id = p_action_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'outbound_action'));
  end if;
  perform private.agent_property(v_row.property_id);
  v_row := private.expire_outbound_action(v_row);
  if v_row.status = 'expired' then
    return to_jsonb(v_row);   -- recorded; the caller sees it was not started
  end if;
  if v_row.status <> 'approved' then
    perform private.raise_error(409, 'action_not_approved', jsonb_build_object('state', v_row.status));
  end if;
  if p_payload_sha256 is distinct from v_row.payload_sha256 then
    perform private.raise_error(409, 'payload_changed');
  end if;
  if not private.outbound_subject_live(v_row) then
    update public.outbound_actions set status = 'revoked' where id = v_row.id returning * into v_row;
    return to_jsonb(v_row);   -- the subject closed after approval: never sent
  end if;
  if p_provider is null or not private.is_clean_text(p_provider, 1, 40) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'provider'));
  end if;
  update public.outbound_actions set status = 'executing', execution_started_at = now(), provider = p_provider
   where id = v_row.id returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'action.executing', 'outbound_action', v_row.id, v_row.version, null, jsonb_build_object('kind', v_row.kind));
  return to_jsonb(v_row);
end;
$$;

create or replace function private.agent_finish_outbound_action(
  p_action_id uuid, p_outcome text, p_provider_ref text, p_evidence jsonb, p_failure_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.outbound_actions;
begin
  perform private.require_agent_operation();
  select * into v_row from public.outbound_actions where id = p_action_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'outbound_action'));
  end if;
  perform private.agent_property(v_row.property_id);
  if p_outcome is null or p_outcome not in ('confirmed', 'failed', 'unknown') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'outcome'));
  end if;
  if not (v_row.status = 'executing' or (v_row.status = 'unknown' and p_outcome in ('confirmed', 'failed'))) then
    perform private.raise_error(409, 'action_not_executing', jsonb_build_object('state', v_row.status));
  end if;
  if p_failure_code is not null and p_failure_code !~ '^[a-z][a-z_]{0,59}$' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'failure_code'));
  end if;
  update public.outbound_actions
     set status = p_outcome, outcome_at = now(), provider_ref = coalesce(nullif(btrim(p_provider_ref), ''), provider_ref),
         delivery_evidence = coalesce(p_evidence, delivery_evidence), failure_code = p_failure_code
   where id = v_row.id returning * into v_row;
  perform private.apply_dispatch_outcome(v_row);
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'action.delivery_updated', 'outbound_action', v_row.id, v_row.version, null,
    jsonb_build_object('kind', v_row.kind, 'outcome', v_row.status));
  return to_jsonb(v_row);
end;
$$;

create or replace function private.agent_propose_outbound_action(
  p_property_id uuid, p_kind text, p_subject_kind text, p_subject_id uuid, p_payload jsonb, p_summary text, p_expires_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.outbound_actions;
  v_sha text := private.payload_sha256(p_payload);
  v_state text; v_constraint text; v_column text;
begin
  if (p_kind, p_subject_kind) not in (('contractor_dispatch', 'maintenance_dispatch'), ('contractor_message', 'maintenance_case'),
                                      ('tenant_message', 'conversation'), ('tenant_message', 'maintenance_case')) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'kind'));
  end if;
  if p_expires_at is not null and (p_expires_at <= now() or p_expires_at > now() + interval '7 days') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'expires_at'));
  end if;
  if p_subject_kind = 'maintenance_case' and not exists (
       select 1 from public.maintenance_cases where id = p_subject_id and property_id = p_property_id) then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_case'));
  end if;
  if p_subject_kind = 'conversation' and not exists (
       select 1 from public.conversations where id = p_subject_id and property_id = p_property_id) then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'conversation'));
  end if;
  if p_subject_kind = 'maintenance_dispatch' and not exists (
       select 1 from public.maintenance_dispatches where id = p_subject_id and property_id = p_property_id and status = 'awaiting_owner') then
    perform private.raise_error(409, 'dispatch_not_awaiting_owner');
  end if;
  select * into v_row from public.outbound_actions
   where subject_kind = p_subject_kind and subject_id = p_subject_id and kind = p_kind
     and status in ('proposed', 'awaiting_approval', 'approved', 'executing', 'unknown');
  if found then
    if v_row.payload_sha256 = v_sha then
      return to_jsonb(v_row);   -- the same proposal again
    end if;
    perform private.raise_error(409, 'action_open');
  end if;
  begin
    insert into public.outbound_actions (workspace_id, property_id, kind, subject_kind, subject_id, payload, payload_sha256, summary,
      proposed_by_kind, expires_at)
    values (v_property.workspace_id, p_property_id, p_kind, p_subject_kind, p_subject_id, p_payload, v_sha, btrim(p_summary),
      'agent', coalesce(p_expires_at, now() + interval '48 hours'))
    returning * into v_row;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'action.proposed', 'outbound_action', v_row.id, v_row.version, null,
    jsonb_build_object('kind', v_row.kind, 'subject_kind', v_row.subject_kind));
  return to_jsonb(v_row);
end;
$$;


------------------------------------------------------------------------------
-- 8. Contractors must cover the case's property
------------------------------------------------------------------------------
create function private.contractor_covers_property(p_party_id uuid, p_property_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.maintenance_contacts c
     where c.party_id = p_party_id and c.status = 'active'
       and (c.all_properties or exists (select 1 from public.property_parties pp
             where pp.party_id = c.party_id and pp.property_id = p_property_id and pp.role = 'contractor' and pp.status = 'active')))
$$;

create or replace function private.cmd_record_case_quote(
  p_case_id uuid, p_contractor_party_id uuid, p_amount_minor bigint, p_scope text, p_received_on date, p_valid_until date,
  p_document_id uuid, p_correlation_id uuid)
returns public.case_quotes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_case public.maintenance_cases := private.authorize_case(p_case_id, 'editor');
  v_quote public.case_quotes;
  v_state text; v_constraint text; v_column text;
begin
  if v_case.repair_status in ('completed', 'closed', 'cancelled') then
    perform private.raise_error(409, 'case_closed', jsonb_build_object('state', v_case.repair_status));
  end if;
  if not private.contractor_covers_property(p_contractor_party_id, v_case.property_id) then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'contractor'));
  end if;
  begin
    insert into public.case_quotes (workspace_id, property_id, case_id, contractor_party_id, amount_minor, currency, scope,
      received_on, valid_until, document_id, created_by, updated_by)
    values (v_case.workspace_id, v_case.property_id, v_case.id, p_contractor_party_id, p_amount_minor,
      (select currency from public.properties where id = v_case.property_id), btrim(p_scope), p_received_on, p_valid_until,
      p_document_id, v_actor, v_actor)
    returning * into v_quote;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  if v_case.repair_status in ('triaged', 'awaiting_quote') then
    update public.maintenance_cases set repair_status = 'awaiting_approval', updated_by = v_actor where id = v_case.id returning * into v_case;
  end if;
  perform private.record_change(v_case.workspace_id, v_case.property_id, 'user', v_actor,
    'case.quote_recorded', 'case_quote', v_quote.id, v_quote.version, p_correlation_id, jsonb_build_object('case_id', v_case.id));
  return v_quote;
end;
$$;

create or replace function private.cmd_decide_case_quote(
  p_quote_id uuid, p_expected_version integer, p_decision text, p_note text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_quote public.case_quotes;
  v_case public.maintenance_cases;
  v_expense public.expenses;
  v_party text;
begin
  select * into v_quote from public.case_quotes where id = p_quote_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'case_quote'));
  end if;
  perform private.authorize_property(v_quote.property_id, 'admin');
  v_case := private.authorize_case(v_quote.case_id, 'admin');
  select * into v_quote from public.case_quotes where id = p_quote_id for update;
  if p_expected_version is distinct from v_quote.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'case_quote', 'current_version', v_quote.version));
  end if;
  if v_quote.status <> 'proposed' then
    perform private.raise_error(409, 'quote_not_open', jsonb_build_object('state', v_quote.status));
  end if;
  if p_decision is null or p_decision not in ('approve', 'decline') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'decision'));
  end if;
  if p_decision = 'approve' and v_case.repair_status in ('completed', 'closed', 'cancelled') then
    perform private.raise_error(409, 'case_closed', jsonb_build_object('state', v_case.repair_status));
  end if;
  if p_decision = 'approve' and v_quote.valid_until is not null and v_quote.valid_until < private.property_local_date(v_quote.property_id) then
    perform private.raise_error(409, 'quote_expired');
  end if;

  if p_decision = 'approve' then
    select display_name into v_party from public.parties where id = v_quote.contractor_party_id;
    insert into public.expenses (workspace_id, property_id, category, payee, description, incurred_on, amount_minor, currency,
      status, invoice_document_id, source_kind, source_id, created_by, updated_by)
    values (v_quote.workspace_id, v_quote.property_id, 'repairs_maintenance', left(v_party, 120), left(v_quote.scope, 500),
      private.property_local_date(v_quote.property_id), v_quote.amount_minor, v_quote.currency, 'estimated', null,
      'maintenance_case', v_case.id, v_actor, v_actor)
    returning * into v_expense;
    perform private.record_change(v_expense.workspace_id, v_expense.property_id, 'user', v_actor,
      'expense.recorded', 'expense', v_expense.id, v_expense.version, p_correlation_id,
      jsonb_build_object('category', v_expense.category, 'status', v_expense.status, 'case_id', v_case.id));
    update public.case_quotes set status = 'approved', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), expense_id = v_expense.id, updated_by = v_actor
     where id = v_quote.id returning * into v_quote;
    update public.case_quotes set status = 'superseded', updated_by = v_actor
     where case_id = v_case.id and id <> v_quote.id and status = 'proposed';
    if v_case.repair_status in ('triaged', 'awaiting_quote', 'awaiting_approval') then
      update public.maintenance_cases set repair_status = 'approved', updated_by = v_actor where id = v_case.id returning * into v_case;
    end if;
  else
    update public.case_quotes set status = 'declined', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), updated_by = v_actor
     where id = v_quote.id returning * into v_quote;
    if v_case.repair_status = 'awaiting_approval'
       and not exists (select 1 from public.case_quotes where case_id = v_case.id and status = 'proposed') then
      update public.maintenance_cases set repair_status = 'awaiting_quote', updated_by = v_actor where id = v_case.id returning * into v_case;
    end if;
  end if;
  perform private.record_change(v_quote.workspace_id, v_quote.property_id, 'user', v_actor,
    'approval.recorded', 'case_quote', v_quote.id, v_quote.version, p_correlation_id,
    jsonb_build_object('decision', v_quote.status, 'case_id', v_case.id));
  return jsonb_build_object('quote', to_jsonb(v_quote), 'case', to_jsonb(v_case), 'expense', to_jsonb(v_expense));
end;
$$;

create or replace function private.cmd_propose_contractor_contact(
  p_case_id uuid, p_contact_id uuid, p_method text, p_message text, p_correlation_id uuid)
returns public.outbound_actions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_case public.maintenance_cases := private.authorize_case(p_case_id, 'editor');
  v_method public.maintenance_contact_methods;
  v_name text;
  v_payload jsonb;
  v_row public.outbound_actions;
begin
  select m.* into v_method from public.maintenance_contact_methods m
    join public.maintenance_contacts c on c.id = m.contact_id
   where c.id = p_contact_id and c.workspace_id = v_case.workspace_id and c.status = 'active'
     and m.status = 'active' and m.method = p_method
   order by m.rank limit 1;
  if v_method.id is null or not private.contractor_covers_property(
       (select party_id from public.maintenance_contacts where id = p_contact_id), v_case.property_id) then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'contact'));
  end if;
  if p_message is null or not private.is_clean_text(btrim(p_message), 1, 1000) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'message'));
  end if;
  select p.display_name into v_name from public.maintenance_contacts c join public.parties p on p.id = c.party_id where c.id = p_contact_id;
  -- The exact recipient is part of what is approved.
  v_payload := jsonb_build_object('channel', v_method.method, 'to', v_method.address, 'contactId', p_contact_id,
    'contactMethodId', v_method.id, 'contactName', v_name, 'caseId', v_case.id, 'text', btrim(p_message));
  if exists (select 1 from public.outbound_actions where subject_kind = 'maintenance_case' and subject_id = v_case.id
               and kind = 'contractor_message' and status in ('proposed', 'awaiting_approval', 'approved', 'executing', 'unknown')) then
    perform private.raise_error(409, 'action_open');
  end if;
  insert into public.outbound_actions (workspace_id, property_id, kind, subject_kind, subject_id, payload, payload_sha256, summary,
    proposed_by_kind, proposed_by, expires_at, updated_by)
  values (v_case.workspace_id, v_case.property_id, 'contractor_message', 'maintenance_case', v_case.id, v_payload,
    private.payload_sha256(v_payload), left('Contact ' || v_name || ' about: ' || v_case.title, 300), 'user', v_actor,
    now() + interval '72 hours', v_actor)
  returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'action.proposed', 'outbound_action', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('kind', v_row.kind, 'case_id', v_case.id));
  return v_row;
end;
$$;

create or replace function private.cmd_update_maintenance_case(
  p_case_id uuid, p_expected_version integer, p_title text, p_urgency text, p_space_ids uuid[], p_repair_status text,
  p_completed_on date, p_correlation_id uuid)
returns public.maintenance_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_case public.maintenance_cases := private.authorize_case(p_case_id, 'editor');
  v_old text := v_case.repair_status;
  v_new text := coalesce(p_repair_status, v_case.repair_status);
  v_state text; v_constraint text; v_column text;
begin
  if p_expected_version is distinct from v_case.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'maintenance_case', 'current_version', v_case.version));
  end if;
  if v_new <> v_old and not (
       (v_old = 'reported' and v_new in ('triaged', 'cancelled'))
    or (v_old = 'triaged' and v_new in ('awaiting_quote', 'awaiting_approval', 'approved', 'scheduled', 'completed', 'cancelled'))
    or (v_old = 'awaiting_quote' and v_new in ('awaiting_approval', 'cancelled'))
    or (v_old = 'awaiting_approval' and v_new in ('approved', 'awaiting_quote', 'cancelled'))
    or (v_old = 'approved' and v_new in ('scheduled', 'completed', 'cancelled'))
    or (v_old = 'scheduled' and v_new in ('completed', 'cancelled'))
    or (v_old = 'completed' and v_new in ('closed', 'triaged'))) then
    perform private.raise_error(409, 'invalid_transition', jsonb_build_object('state', v_old, 'field', v_new));
  end if;
  if v_new = 'approved' and v_old <> 'approved' then
    -- Approving work by hand is a spending decision: owner or admin only.
    perform private.require_role(v_case.workspace_id, 'admin');
  end if;
  if v_new = 'completed' and p_completed_on is null and v_case.completed_on is null then
    perform private.raise_error(422, 'required', jsonb_build_object('field', 'completed_on'));
  end if;
  begin
    update public.maintenance_cases
       set title = coalesce(nullif(btrim(p_title), ''), title),
           urgency = coalesce(p_urgency, urgency),
           space_ids = coalesce(p_space_ids, space_ids),
           location_certainty = case when p_space_ids is not null then (case when cardinality(p_space_ids) > 0 then 'confirmed' else 'unknown' end)
                                     else location_certainty end,
           repair_status = v_new,
           completed_on = case when v_new = 'triaged' then null when v_new = 'completed' then coalesce(p_completed_on, completed_on) else completed_on end,
           updated_by = v_actor
     where id = v_case.id returning * into v_case;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_case.workspace_id, v_case.property_id, 'user', v_actor,
    'case.state_changed', 'maintenance_case', v_case.id, v_case.version, p_correlation_id,
    jsonb_build_object('from', v_old, 'to', v_new));
  return v_case;
end;
$$;


------------------------------------------------------------------------------
-- Ownership, grants, wrappers, readiness
------------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.outbound_subject_live(public.outbound_actions)',
    'private.agent_expire_outbound_actions(uuid)',
    'private.dispatch_closes_actions()',
    'private.apply_dispatch_outcome(public.outbound_actions)',
    'private.contractor_covers_property(uuid, uuid)'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
  execute 'grant execute on function private.agent_expire_outbound_actions(uuid) to service_role';
end
$$;
revoke create on schema private from property_os_command_owner;

create function public.agent_expire_outbound_actions(p_property_id uuid)
returns integer language sql security invoker set search_path = ''
as $$ select private.agent_expire_outbound_actions(p_property_id) $$;
revoke all on function public.agent_expire_outbound_actions(uuid) from public, anon, authenticated, service_role;
grant execute on function public.agent_expire_outbound_actions(uuid) to service_role;

create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-05.review-fixes') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
