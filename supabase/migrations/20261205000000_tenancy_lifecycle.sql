-- =============================================================================
-- Phase 2 (tenancy-first): one authoritative lease intake and activation
-- lifecycle. Forward-only; nothing released is edited.
--
--   1. Document uploaded and finalised    -> draft tenancy + PROPOSED lease
--                                             version (never supersedes,
--                                             never creates participants)
--   2. Integrity verified (worker)         -> documents.ingestion_state = ready
--   3. Extraction queued and completed      -> fact_proposals with evidence
--   4. Owner reviews essential terms        -> verified_facts (proposed version)
--   5. activate_tenancy                    -> atomic, authorised, idempotent,
--                                             audited: version VERIFIED with an
--                                             immutable confirmed_terms
--                                             snapshot, tenancy ACTIVE,
--                                             participants created, previous
--                                             version superseded (amendment)
--   6. Finance and operations read only active tenancies and confirmed_terms.
--
-- Draft tenancies and proposed versions have no operational effect: agents
-- read only the operative (verified, active) agreement.
--
-- Also: lease_intakes (document-first onboarding, optionally creating a
-- minimal property), tenancy_participants, and a timezone fix for
-- maintenance-contact links (dated in the property's local date).
-- =============================================================================

------------------------------------------------------------------------------
-- 0. Helpers
------------------------------------------------------------------------------
grant create on schema private to property_os_command_owner;

-- Today in the property's own time zone.
create function private.property_local_date(p_property_id uuid)
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone p.timezone)::date from public.properties p where p.id = p_property_id
$$;
alter function private.property_local_date(uuid) owner to property_os_command_owner;
revoke all on function private.property_local_date(uuid) from public, anon, authenticated, service_role;

------------------------------------------------------------------------------
-- 1. Maintenance-contact links are dated in the property's local date.
--
-- The link was dated with current_date (the database's UTC date) and matched
-- against the property's local date, so between UTC midnight and local
-- midnight a new link was "not yet in effect" for properties west of UTC.
------------------------------------------------------------------------------
create or replace function private.agent_save_maintenance_contact(
  p_workspace_id uuid, p_contact jsonb, p_expected_version integer default null)
returns jsonb
language plpgsql
security definer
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
begin
  perform private.require_agent_operation();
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
      insert into public.parties (workspace_id, kind, display_name)
      values (p_workspace_id, v_kind, v_name)
      returning * into v_party;
      perform private.record_change(p_workspace_id, null, 'system', null,
        'party.created', 'party', v_party.id, v_party.version, null, jsonb_build_object('kind', v_party.kind));
      insert into public.maintenance_contacts (workspace_id, party_id, all_properties, notes, status)
      values (p_workspace_id, v_party.id, v_all, v_notes, v_status)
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
        perform private.record_change(p_workspace_id, null, 'system', null,
          'party.updated', 'party', v_party.id, v_party.version, null,
          jsonb_build_object('kind', v_party.kind, 'status', v_party.status));
      end if;
      -- Always touched, so every save gets a new version.
      update public.maintenance_contacts
         set all_properties = v_all, notes = v_notes, status = v_status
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
    perform private.record_change(p_workspace_id, v_link.property_id, 'system', null,
      'property_party.updated', 'property_party', v_link.id, v_link.version, null,
      jsonb_build_object('party_id', v_link.party_id, 'role', v_link.role, 'status', v_link.status));
  end loop;
  foreach v_pid in array v_property_ids loop
    if not exists (select 1 from public.property_parties
                    where party_id = v_party.id and property_id = v_pid and role = 'contractor' and status = 'active') then
      insert into public.property_parties (workspace_id, property_id, party_id, role, effective_from)
      values (p_workspace_id, v_pid, v_party.id, 'contractor', private.property_local_date(v_pid))
      returning * into v_link;
      perform private.record_change(p_workspace_id, v_pid, 'system', null,
        'property_party.linked', 'property_party', v_link.id, v_link.version, null,
        jsonb_build_object('party_id', v_link.party_id, 'role', v_link.role));
    end if;
  end loop;

  -- References and counts only: no names, numbers or addresses.
  perform private.record_change(p_workspace_id, null, 'system', null,
    case when v_new then 'maintenance_contact.created' else 'maintenance_contact.updated' end,
    'maintenance_contact', v_contact.id, v_contact.version, null,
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
-- 2. Tenancy and lease-version lifecycle columns
------------------------------------------------------------------------------
alter table public.tenancies drop constraint tenancies_status_check;
alter table public.tenancies add constraint tenancies_status_check
  check (status in ('draft', 'active', 'ended', 'discarded'));
alter table public.tenancies
  -- whole_property: the agreement covers the whole home (the ordinary case).
  -- part: a room or part of the property (co-living); several may be active.
  add column scope text not null default 'whole_property',
  add column activated_at timestamptz,
  add column activated_by uuid,
  add constraint tenancies_scope_check check (scope in ('whole_property', 'part')),
  add constraint tenancies_active_check check (status <> 'active' or activated_at is not null) not valid;
comment on column public.tenancies.status is
  'draft (from an upload; no operational effect), active (activated by an owner), ended, discarded (an intake the owner dropped).';

alter table public.lease_versions
  -- The owner-confirmed terms at activation: the single source for rent
  -- schedules and agents. Immutable once written.
  add column confirmed_terms jsonb,
  add column activated_at timestamptz,
  add column activated_by uuid,
  add constraint lease_versions_confirmed_terms_check
    check ((status = 'verified') <= (confirmed_terms is not null and activated_at is not null)),
  add constraint lease_versions_confirmed_terms_shape_check
    check (confirmed_terms is null or jsonb_typeof(confirmed_terms) = 'object');

create function private.lease_versions_terms_frozen()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.confirmed_terms is not null and new.confirmed_terms is distinct from old.confirmed_terms then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'confirmed_terms'));
  end if;
  if old.status in ('verified', 'superseded') and new.status = 'proposed' then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'status'));
  end if;
  return new;
end;
$$;
alter function private.lease_versions_terms_frozen() owner to property_os_command_owner;
revoke all on function private.lease_versions_terms_frozen() from public, anon, authenticated, service_role;
create trigger lease_versions_terms_frozen
  before update on public.lease_versions
  for each row execute function private.lease_versions_terms_frozen();

-- One operative and at most one pending version per tenancy (an amendment
-- can be reviewed while the current agreement stays in force).
drop index public.lease_versions_one_live_key;
create unique index lease_versions_one_verified_key on public.lease_versions (tenancy_id) where status = 'verified';
create unique index lease_versions_one_proposed_key on public.lease_versions (tenancy_id) where status = 'proposed';

-- Terms are confirmed only on a version under review. After activation an
-- agreement changes only through an amendment (a new version).
create function private.verified_facts_require_proposed_lease()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from public.lease_versions l where l.id = new.lease_version_id and l.status = 'proposed') then
    perform private.raise_error(409, 'lease_not_under_review');
  end if;
  return new;
end;
$$;
alter function private.verified_facts_require_proposed_lease() owner to property_os_command_owner;
revoke all on function private.verified_facts_require_proposed_lease() from public, anon, authenticated, service_role;
create trigger verified_facts_require_proposed_lease
  before insert on public.verified_facts
  for each row execute function private.verified_facts_require_proposed_lease();

------------------------------------------------------------------------------
-- 3. lease_intakes: one row per lease brought into the platform
--
-- Document-first onboarding: an owner can start from a lease without a
-- property; start_lease_intake then creates a minimal property (jurisdiction,
-- currency and time zone chosen by the owner, never inferred) flagged by
-- creates_property until the tenancy is activated or the intake discarded.
------------------------------------------------------------------------------
create table public.lease_intakes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  creates_property boolean not null default false,
  document_id uuid,
  tenancy_id uuid,
  lease_version_id uuid,
  -- An intake for an amendment of an existing tenancy.
  amends_tenancy_id uuid,
  status text not null default 'awaiting_upload',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint lease_intakes_workspace_id_id_key unique (workspace_id, id),
  constraint lease_intakes_scope_id_key unique (workspace_id, property_id, id),
  constraint lease_intakes_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint lease_intakes_document_fkey foreign key (workspace_id, property_id, document_id)
    references public.documents (workspace_id, property_id, id),
  constraint lease_intakes_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint lease_intakes_amends_fkey foreign key (workspace_id, property_id, amends_tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint lease_intakes_lease_fkey foreign key (workspace_id, property_id, lease_version_id)
    references public.lease_versions (workspace_id, property_id, id),
  constraint lease_intakes_status_check check (status in ('awaiting_upload', 'awaiting_review', 'activated', 'discarded')),
  constraint lease_intakes_uploaded_check check (status = 'awaiting_upload' or status = 'discarded'
    or (document_id is not null and tenancy_id is not null and lease_version_id is not null)),
  constraint lease_intakes_version_check check (version >= 1)
);
create unique index lease_intakes_document_key on public.lease_intakes (document_id) where document_id is not null;
create trigger lease_intakes_prevent_scope_change
  before update on public.lease_intakes
  for each row execute function private.prevent_scope_change();
create trigger lease_intakes_touch
  before update on public.lease_intakes
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- 4. tenancy_participants: who is on an agreement, dated
--
-- Created only by activate_tenancy, from the owner-verified tenant names.
-- A participant is a party (workspace-level person); never a user account.
------------------------------------------------------------------------------
create table public.tenancy_participants (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid not null,
  party_id uuid not null,
  role text not null,
  effective_from date not null,
  effective_to date,
  status text not null default 'active',
  introduced_by_lease_version_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint tenancy_participants_workspace_id_id_key unique (workspace_id, id),
  constraint tenancy_participants_scope_id_key unique (workspace_id, property_id, id),
  constraint tenancy_participants_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint tenancy_participants_party_fkey foreign key (workspace_id, party_id)
    references public.parties (workspace_id, id),
  constraint tenancy_participants_lease_fkey foreign key (workspace_id, property_id, introduced_by_lease_version_id)
    references public.lease_versions (workspace_id, property_id, id),
  constraint tenancy_participants_role_check check (role in ('leaseholder', 'co_tenant', 'occupant', 'guarantor')),
  constraint tenancy_participants_status_check check (status in ('active', 'ended')),
  constraint tenancy_participants_dates_check check (effective_to is null or effective_to >= effective_from),
  constraint tenancy_participants_ended_check check ((status = 'ended') = (effective_to is not null)),
  constraint tenancy_participants_version_check check (version >= 1)
);
create unique index tenancy_participants_active_key
  on public.tenancy_participants (tenancy_id, party_id) where status = 'active';
create trigger tenancy_participants_prevent_scope_change
  before update on public.tenancy_participants
  for each row execute function private.prevent_scope_change();
create trigger tenancy_participants_touch
  before update on public.tenancy_participants
  for each row execute function private.touch_version();

do $$
declare
  t text;
begin
  foreach t in array array['lease_intakes', 'tenancy_participants'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('grant select, insert, update on table public.%I to property_os_command_owner', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (workspace_id = any ((select private.my_workspace_ids())::uuid[]))',
      t || '_select_member', t);
    execute format(
      'create policy %I on public.%I for all to property_os_command_owner using (true) with check (true)',
      t || '_command_owner', t);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- 5. Starting an intake (optionally creating a minimal property)
------------------------------------------------------------------------------
create function private.cmd_start_lease_intake(
  p_workspace_id uuid,
  p_property_id uuid,
  p_label text,
  p_jurisdiction_code text,
  p_timezone text,
  p_currency text,
  p_amends_tenancy_id uuid,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns public.lease_intakes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_intake public.lease_intakes;
  v_tenancy public.tenancies;
begin
  if p_property_id is null then
    -- A minimal property. The owner states jurisdiction, currency and time
    -- zone (fixed after creation); the label is a placeholder until the
    -- owner names it. Replays of the same key return the same property.
    v_property := private.cmd_create_property(p_workspace_id, coalesce(nullif(btrim(p_label), ''), 'New property'),
      p_jurisdiction_code, p_timezone, p_currency, 'not_recorded', null, null, null, null, null, null,
      p_idempotency_key, p_correlation_id);
    select * into v_intake from public.lease_intakes
     where property_id = v_property.id and creates_property and status = 'awaiting_upload';
    if found then
      return v_intake;
    end if;
  else
    v_property := private.authorize_property(p_property_id, 'editor');
    if v_property.workspace_id <> p_workspace_id then
      perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'property'));
    end if;
    if p_amends_tenancy_id is not null then
      select * into v_tenancy from public.tenancies where id = p_amends_tenancy_id and property_id = v_property.id;
      if not found then
        perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'tenancy'));
      end if;
      if v_tenancy.status <> 'active' then
        perform private.raise_error(409, 'tenancy_not_active', jsonb_build_object('state', v_tenancy.status));
      end if;
    end if;
  end if;

  insert into public.lease_intakes (workspace_id, property_id, creates_property, amends_tenancy_id, created_by, updated_by)
  values (v_property.workspace_id, v_property.id, p_property_id is null, p_amends_tenancy_id, v_actor, v_actor)
  returning * into v_intake;
  perform private.record_change(v_intake.workspace_id, v_intake.property_id, 'user', v_actor,
    'lease_intake.started', 'lease_intake', v_intake.id, v_intake.version, p_correlation_id,
    jsonb_build_object('creates_property', v_intake.creates_property, 'amendment', p_amends_tenancy_id is not null));
  return v_intake;
end;
$$;

-- Drops an intake that has not been activated. A draft tenancy it created is
-- discarded; a property it created is archived if nothing else uses it.
create function private.cmd_discard_lease_intake(p_intake_id uuid, p_expected_version integer, p_correlation_id uuid)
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

------------------------------------------------------------------------------
-- 6. Finalising an upload: a DRAFT tenancy and a PROPOSED version, nothing else
------------------------------------------------------------------------------
drop function public.finalize_lease_document(uuid, text, text, uuid);
drop function private.cmd_finalize_lease_document(uuid, text, text, uuid);

create function private.cmd_finalize_lease_document(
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

-- Re-reading is allowed only while the agreement is still under review.
create or replace function private.cmd_request_lease_extraction(p_document_id uuid, p_correlation_id uuid)
returns public.extraction_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_doc public.documents;
  v_lease public.lease_versions;
begin
  select * into v_doc from public.documents where id = p_document_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'document'));
  end if;
  perform private.authorize_property(v_doc.property_id, 'editor');
  if v_doc.ingestion_state not in ('verifying', 'ready') then
    perform private.raise_error(409, 'document_not_ready', jsonb_build_object('state', v_doc.ingestion_state));
  end if;
  select * into v_lease from public.lease_versions where source_document_id = v_doc.id;
  if v_lease.id is null or v_lease.status <> 'proposed' then
    perform private.raise_error(409, 'lease_not_under_review', jsonb_build_object('state', coalesce(v_lease.status, 'none')));
  end if;
  return private.queue_extraction(v_doc, v_lease.id, v_actor, p_correlation_id);
end;
$$;

------------------------------------------------------------------------------
-- 6b. Terms the document does not state clearly: the owner enters them
--
-- Confirming an extracted value needs its passage (evidence). A lease that
-- does not state an essential term (or states it unclearly) would otherwise
-- block activation forever. enter_lease_term records the owner's own value,
-- with a mandatory reason, as a verified fact WITHOUT evidence; the review
-- trail and the activation snapshot mark it as owner-entered.
------------------------------------------------------------------------------
alter table public.fact_review_events drop constraint fact_review_events_decision_check;
alter table public.fact_review_events add constraint fact_review_events_decision_check
  check (decision in ('verified', 'corrected', 'rejected', 'confirmed_absent', 'entered'));
alter table public.fact_review_events drop constraint fact_review_events_fact_check;
alter table public.fact_review_events add constraint fact_review_events_fact_check
  check ((decision in ('verified', 'corrected', 'entered')) = (verified_fact_id is not null));

create function private.cmd_enter_lease_term(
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
  if p_reason is null or not private.is_clean_text(btrim(p_reason), 1, 500) then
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

------------------------------------------------------------------------------
-- 7. Activation
------------------------------------------------------------------------------
-- Why a proposed version cannot be activated yet. Empty = ready. The single
-- definition of the essential terms; the app shows these, it does not
-- re-implement them.
create function private.lease_activation_blockers(p_lease_version_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_lease public.lease_versions;
  v_tenancy public.tenancies;
  v_property public.properties;
  v_doc public.documents;
  v_current public.lease_versions;
  v_facts jsonb;
  v_out jsonb := '[]'::jsonb;
  v_field text;
  v_term text;
  v_freq text;
  v_due text;
  v_start date;
  v_end date;
begin
  select * into v_lease from public.lease_versions where id = p_lease_version_id;
  if not found then
    return jsonb_build_array(jsonb_build_object('code', 'not_found'));
  end if;
  select * into v_tenancy from public.tenancies where id = v_lease.tenancy_id;
  select * into v_property from public.properties where id = v_lease.property_id;
  if v_lease.status <> 'proposed' then
    v_out := v_out || jsonb_build_object('code', 'not_under_review', 'state', v_lease.status);
  end if;
  if v_tenancy.status not in ('draft', 'active') then
    v_out := v_out || jsonb_build_object('code', 'tenancy_closed', 'state', v_tenancy.status);
  end if;
  if v_property.status <> 'active' then
    v_out := v_out || jsonb_build_object('code', 'property_archived');
  end if;
  select * into v_doc from public.documents where id = v_lease.source_document_id;
  if v_doc.id is null or v_doc.ingestion_state <> 'ready' then
    v_out := v_out || jsonb_build_object('code', 'document_not_verified', 'state', coalesce(v_doc.ingestion_state, 'none'));
  end if;

  select coalesce(jsonb_object_agg(f.field_key, f.value_json), '{}'::jsonb) into v_facts
    from public.verified_facts f where f.lease_version_id = v_lease.id and f.status = 'current';
  foreach v_field in array array['tenant_names', 'premises_address', 'term_type', 'lease_start', 'rent_amount',
                                  'rent_frequency', 'rent_due_day'] loop
    if not (v_facts ? v_field) then
      v_out := v_out || jsonb_build_object('code', 'term_not_confirmed', 'field', v_field);
    end if;
  end loop;

  v_term := v_facts ->> 'term_type';
  v_start := (v_facts ->> 'lease_start')::date;
  v_end := (v_facts ->> 'lease_end')::date;
  if v_term = 'fixed' and v_end is null then
    v_out := v_out || jsonb_build_object('code', 'term_not_confirmed', 'field', 'lease_end');
  end if;
  if v_term = 'periodic' and v_end is not null then
    v_out := v_out || jsonb_build_object('code', 'periodic_with_end_date', 'field', 'lease_end');
  end if;
  if v_start is not null and v_end is not null and v_end < v_start then
    v_out := v_out || jsonb_build_object('code', 'end_before_start', 'field', 'lease_end');
  end if;
  if v_facts ? 'rent_amount' and (v_facts -> 'rent_amount' ->> 'currency') <> v_property.currency then
    v_out := v_out || jsonb_build_object('code', 'currency_mismatch', 'field', 'rent_amount', 'state', v_property.currency);
  end if;
  if v_facts ? 'security_deposit' and (v_facts -> 'security_deposit' ->> 'currency') <> v_property.currency then
    v_out := v_out || jsonb_build_object('code', 'currency_mismatch', 'field', 'security_deposit', 'state', v_property.currency);
  end if;
  v_freq := v_facts ->> 'rent_frequency';
  v_due := v_facts ->> 'rent_due_day';
  if v_freq = 'monthly' and v_due is not null and v_due !~ '^[0-9]+$' then
    v_out := v_out || jsonb_build_object('code', 'due_day_needs_day_of_month', 'field', 'rent_due_day');
  end if;
  if v_freq in ('weekly', 'fortnightly') and v_due is not null and v_due ~ '^[0-9]+$' then
    v_out := v_out || jsonb_build_object('code', 'due_day_needs_weekday', 'field', 'rent_due_day');
  end if;

  -- An amendment starts after the version it replaces.
  select * into v_current from public.lease_versions where tenancy_id = v_lease.tenancy_id and status = 'verified';
  if v_current.id is not null and v_start is not null and v_start <= v_current.effective_from then
    v_out := v_out || jsonb_build_object('code', 'amendment_must_start_later', 'field', 'lease_start',
      'state', v_current.effective_from::text);
  end if;
  -- A whole-property agreement cannot overlap another active agreement.
  if v_start is not null and exists (
       select 1 from public.tenancies t
        where t.property_id = v_lease.property_id and t.id <> v_lease.tenancy_id and t.status = 'active'
          and (t.scope = 'whole_property' or v_tenancy.scope = 'whole_property')
          and (t.end_on is null or t.end_on >= v_start)
          and (v_end is null or t.start_on is null or t.start_on <= v_end)) then
    v_out := v_out || jsonb_build_object('code', 'overlaps_active_tenancy');
  end if;
  return v_out;
end;
$$;

-- Member read: the blockers and the terms that would be confirmed.
create function private.cmd_lease_activation_check(p_lease_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease public.lease_versions;
begin
  select * into v_lease from public.lease_versions where id = p_lease_version_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_version'));
  end if;
  perform private.authorize_property(v_lease.property_id, 'viewer', false);
  return jsonb_build_object('leaseVersionId', v_lease.id, 'status', v_lease.status,
    'blockers', private.lease_activation_blockers(v_lease.id));
end;
$$;

create function private.cmd_activate_tenancy(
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
begin
  select * into v_lease from public.lease_versions where id = p_lease_version_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_version'));
  end if;
  perform private.authorize_property(v_lease.property_id, 'editor');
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

  return jsonb_build_object('tenancy', to_jsonb(v_tenancy), 'lease_version', to_jsonb(v_lease), 'already_active', false);
end;
$$;

------------------------------------------------------------------------------
-- 8. Agents read only the operative agreement
--
-- The verified version of the single active tenancy whose dates cover today
-- in the property's time zone. Null when there is none, or when several
-- active tenancies cover the property (co-living): an agent scoped to a
-- property must not guess which agreement a sender is on.
------------------------------------------------------------------------------
create function private.operative_lease_version(p_property_id uuid)
returns public.lease_versions
language plpgsql
stable
set search_path = ''
as $$
declare
  v_today date := private.property_local_date(p_property_id);
  v_rows public.lease_versions[];
begin
  select array_agg(l order by l.effective_from desc) into v_rows
    from public.lease_versions l
    join public.tenancies t on t.id = l.tenancy_id
   where l.property_id = p_property_id and l.status = 'verified' and t.status = 'active'
     and (t.start_on is null or t.start_on <= v_today)
     and (t.end_on is null or t.end_on >= v_today);
  if v_rows is null or array_length(v_rows, 1) <> 1 then
    return null;
  end if;
  return v_rows[1];
end;
$$;

create or replace function private.agent_current_lease(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease public.lease_versions;
begin
  perform private.agent_property(p_property_id);
  v_lease := private.operative_lease_version(p_property_id);
  if v_lease.id is null then return null; end if;
  return (select to_jsonb(l) || jsonb_build_object('document', jsonb_build_object(
             'id', d.id, 'object_key', d.object_key, 'ingestion_state', d.ingestion_state,
             'sha256', d.sha256, 'media_type', d.media_type, 'byte_size', d.byte_size))
            from public.lease_versions l
            join public.documents d
              on d.workspace_id = l.workspace_id and d.property_id = l.property_id and d.id = l.source_document_id
           where l.id = v_lease.id);
end;
$$;

-- Agents act only on the terms confirmed at activation.
create or replace function private.agent_lease_terms(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease public.lease_versions;
begin
  perform private.agent_property(p_property_id);
  v_lease := private.operative_lease_version(p_property_id);
  if v_lease.id is null then return null; end if;
  return jsonb_build_object(
    'propertyId', p_property_id,
    'leaseVersionId', v_lease.id,
    'verified', coalesce((select jsonb_object_agg(k, v -> 'value') from jsonb_each(v_lease.confirmed_terms -> 'terms') as e(k, v)), '{}'::jsonb),
    'pendingReview', '[]'::jsonb);
end;
$$;

create or replace function private.agent_lease_sections(p_property_id uuid, p_topic text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease public.lease_versions;
  v_run public.extraction_runs;
begin
  perform private.agent_property(p_property_id);
  v_lease := private.operative_lease_version(p_property_id);
  if v_lease.id is null then return null; end if;
  select * into v_run from public.extraction_runs
   where lease_version_id = v_lease.id and status = 'succeeded'
     and exists (select 1 from public.lease_sections s where s.extraction_run_id = extraction_runs.id)
   order by finished_at desc limit 1;
  if v_run.id is null then return null; end if;
  return jsonb_build_object(
    'leaseVersionId', v_lease.id,
    'title', v_lease.title,
    'sections', coalesce((select jsonb_agg(jsonb_build_object('key', s.section_key, 'clause', s.clause, 'heading', s.heading,
        'topics', to_jsonb(s.topics), 'text', s.body, 'locators', to_jsonb(s.locators))
        order by (substring(s.section_key from 2))::integer)
      from public.lease_sections s
     where s.extraction_run_id = v_run.id and (p_topic is null or p_topic = any (s.topics))), '[]'::jsonb));
end;
$$;

create or replace function private.agent_lease_rules(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease public.lease_versions;
  v_set public.lease_rule_sets;
begin
  perform private.agent_property(p_property_id);
  v_lease := private.operative_lease_version(p_property_id);
  if v_lease.id is null then return null; end if;
  select * into v_set from public.lease_rule_sets
   where lease_version_id = v_lease.id order by extracted_at desc, created_at desc limit 1;
  if v_set.id is null then return null; end if;
  return jsonb_build_object(
    'schemaVersion', 1,
    'propertyId', p_property_id,
    'ruleSetId', v_set.id,
    'leaseVersion', jsonb_build_object('id', v_lease.id, 'title', v_lease.title, 'sourceSha256', v_lease.source_sha256,
      'verificationStatus', 'verified'),
    'extractedBy', jsonb_build_object('agentId', v_set.extractor_id, 'agentVersion', v_set.extractor_version, 'model', v_set.model),
    'extractedAt', to_char(v_set.extracted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'rules', coalesce((select jsonb_agg(jsonb_build_object('id', r.rule_key, 'topic', r.topic, 'clause', r.clause,
        'effect', r.effect, 'statement', r.statement, 'evidence', r.evidence, 'verificationStatus', r.verification_status)
        order by (substring(r.rule_key from 2))::integer)
      from public.lease_rules r where r.rule_set_id = v_set.id), '[]'::jsonb));
end;
$$;

------------------------------------------------------------------------------
-- 9. Ownership, grants, public wrappers
------------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.cmd_start_lease_intake(uuid, uuid, text, text, text, text, uuid, text, uuid)',
    'private.cmd_discard_lease_intake(uuid, integer, uuid)',
    'private.cmd_finalize_lease_document(uuid, text, text, uuid, uuid)',
    'private.cmd_enter_lease_term(uuid, text, jsonb, text, uuid)',
    'private.lease_activation_blockers(uuid)',
    'private.cmd_lease_activation_check(uuid)',
    'private.cmd_activate_tenancy(uuid, integer, text, uuid)',
    'private.operative_lease_version(uuid)',
    'private.verified_facts_require_proposed_lease()'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
  foreach f in array array[
    'private.cmd_start_lease_intake(uuid, uuid, text, text, text, text, uuid, text, uuid)',
    'private.cmd_discard_lease_intake(uuid, integer, uuid)',
    'private.cmd_finalize_lease_document(uuid, text, text, uuid, uuid)',
    'private.cmd_enter_lease_term(uuid, text, jsonb, text, uuid)',
    'private.cmd_lease_activation_check(uuid)',
    'private.cmd_activate_tenancy(uuid, integer, text, uuid)'
  ] loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;
revoke create on schema private from property_os_command_owner;

create function public.start_lease_intake(
  p_workspace_id uuid, p_property_id uuid default null, p_label text default null, p_jurisdiction_code text default null,
  p_timezone text default null, p_currency text default null, p_amends_tenancy_id uuid default null,
  p_idempotency_key text default null, p_correlation_id uuid default null)
returns public.lease_intakes language sql security invoker set search_path = ''
as $$ select * from private.cmd_start_lease_intake(p_workspace_id, p_property_id, p_label, p_jurisdiction_code, p_timezone,
  p_currency, p_amends_tenancy_id, p_idempotency_key, p_correlation_id) $$;
create function public.discard_lease_intake(p_intake_id uuid, p_expected_version integer, p_correlation_id uuid default null)
returns public.lease_intakes language sql security invoker set search_path = ''
as $$ select * from private.cmd_discard_lease_intake(p_intake_id, p_expected_version, p_correlation_id) $$;
create function public.finalize_lease_document(p_document_id uuid, p_tenancy_label text default null, p_title text default null,
  p_correlation_id uuid default null, p_intake_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_finalize_lease_document(p_document_id, p_tenancy_label, p_title, p_correlation_id, p_intake_id) $$;
create function public.enter_lease_term(p_lease_version_id uuid, p_field_key text, p_value jsonb, p_reason text,
  p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_enter_lease_term(p_lease_version_id, p_field_key, p_value, p_reason, p_correlation_id) $$;
create function public.lease_activation_check(p_lease_version_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_lease_activation_check(p_lease_version_id) $$;
create function public.activate_tenancy(p_lease_version_id uuid, p_expected_tenancy_version integer,
  p_scope text default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_activate_tenancy(p_lease_version_id, p_expected_tenancy_version, p_scope, p_correlation_id) $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.start_lease_intake(uuid, uuid, text, text, text, text, uuid, text, uuid)',
    'public.discard_lease_intake(uuid, integer, uuid)',
    'public.finalize_lease_document(uuid, text, text, uuid, uuid)',
    'public.enter_lease_term(uuid, text, jsonb, text, uuid)',
    'public.lease_activation_check(uuid)',
    'public.activate_tenancy(uuid, integer, text, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- 10. Existing rows (a database upgraded from the consolidated schema)
--
-- Nothing is activated automatically: every existing tenancy stays a draft
-- and every lease version stays proposed until an owner activates it. Each
-- uploaded lease gets an intake row so it appears in the owner's queue.
------------------------------------------------------------------------------
insert into public.lease_intakes (workspace_id, property_id, document_id, tenancy_id, lease_version_id, status,
  created_at, created_by, updated_by)
select l.workspace_id, l.property_id, l.source_document_id, l.tenancy_id, l.id, 'awaiting_review',
       l.created_at, l.created_by, l.created_by
  from public.lease_versions l
 where l.status = 'proposed' and l.source_document_id is not null
   and not exists (select 1 from public.lease_intakes i where i.document_id = l.source_document_id);

------------------------------------------------------------------------------
-- 11. Readiness
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-05.tenancy-lifecycle') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
