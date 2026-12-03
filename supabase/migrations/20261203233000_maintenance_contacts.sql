-- Property OS: maintenance contacts (the owner's own tradies and vendors).
--
-- Liam (2026-12-03): "there should also be a existing maintenance contacts
-- database, which should include the person/company, contact methods, how
-- they prefer to be contacted, what maintenance requests they can handle.
-- This should map to make the maintenance agent really simple."
--
-- Shape (docs/channels/maintenance-contacts.md):
--   parties                         who: a person or a company (M1, unchanged)
--   maintenance_contacts            one per party: notes, status, whether
--                                   they cover every property
--   maintenance_contact_methods     how to reach them, in order of preference
--                                   (rank 1 = how they prefer to be
--                                   contacted), and when each one works
--   maintenance_contact_services    what they handle: a request category
--                                   (the same categories the SMS maintenance
--                                   sub-agent sets), which urgencies, and
--                                   their priority for it (1 = first call)
--   property_parties role contractor  which properties they cover (M1), unless
--                                   the contact covers all properties
--
-- The maintenance agent asks one question:
--   agent_maintenance_contacts_for(property, category, urgency)
-- and gets the matching contacts in the order to try them, each with the
-- method to use right now. An empty list means nobody is on file: the agent
-- escalates to the owner.
--
-- Contact details are personal data. The M1 contract deferred contact PII on
-- parties; Liam asked for this table, so the details live here (not on
-- parties), are readable only by the workspace's members (RLS) and the agent
-- runtime (service key, through commands), and never go into audit metadata,
-- domain events, fixtures or seeds. Conventions as in 20261203220000:
-- composite workspace FKs, immutable scope columns, version/updated_at on
-- every change, writes only through commands that record audit + domain
-- event + outbox in the same transaction.

------------------------------------------------------------------------------
-- maintenance_contacts
------------------------------------------------------------------------------
create table public.maintenance_contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  party_id uuid not null,
  -- true: covers every property in the workspace. false: only the
  -- properties it is linked to as a contractor (property_parties).
  all_properties boolean not null default false,
  notes text,
  -- paused: kept on file but not offered (on holiday, not taking work).
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint maintenance_contacts_workspace_id_id_key unique (workspace_id, id),
  constraint maintenance_contacts_party_fkey foreign key (workspace_id, party_id)
    references public.parties (workspace_id, id),
  constraint maintenance_contacts_notes_check check (notes is null or (char_length(notes) between 1 and 2000 and notes = btrim(notes))),
  constraint maintenance_contacts_status_check check (status in ('active', 'paused', 'archived')),
  constraint maintenance_contacts_version_check check (version >= 1)
);
comment on table public.maintenance_contacts is
  'The owner''s maintenance contacts (tradies, vendors, handypeople). Who they are is the party; how to reach them and what they handle are in the child tables.';
create unique index maintenance_contacts_one_per_party_key
  on public.maintenance_contacts (party_id) where status <> 'archived';
create index maintenance_contacts_workspace_idx on public.maintenance_contacts (workspace_id, status);
create trigger maintenance_contacts_prevent_scope_change
  before update on public.maintenance_contacts
  for each row execute function private.prevent_scope_change();
create trigger maintenance_contacts_touch
  before update on public.maintenance_contacts
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- maintenance_contact_methods
------------------------------------------------------------------------------
create table public.maintenance_contact_methods (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  contact_id uuid not null,
  method text not null,
  address text not null,
  -- 1 = how they prefer to be contacted; 2 = next, and so on.
  rank smallint not null,
  -- When this method should be used, in the property's local time.
  -- business_hours: Monday to Friday, 08:00 to 18:00.
  availability text not null default 'any_time',
  label text,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint maintenance_contact_methods_workspace_id_id_key unique (workspace_id, id),
  constraint maintenance_contact_methods_contact_fkey foreign key (workspace_id, contact_id)
    references public.maintenance_contacts (workspace_id, id),
  constraint maintenance_contact_methods_method_check check (method in ('phone_call', 'sms', 'email')),
  constraint maintenance_contact_methods_address_check check (
    case method
      when 'email' then char_length(address) <= 254 and address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
      else address ~ '^\+[1-9][0-9]{6,14}$'
    end),
  constraint maintenance_contact_methods_rank_check check (rank between 1 and 20),
  constraint maintenance_contact_methods_availability_check check (availability in ('any_time', 'business_hours', 'after_hours')),
  constraint maintenance_contact_methods_label_check check (label is null or private.is_clean_text(label, 1, 120)),
  constraint maintenance_contact_methods_status_check check (status in ('active', 'retired')),
  constraint maintenance_contact_methods_version_check check (version >= 1)
);
comment on column public.maintenance_contact_methods.rank is
  '1 = how the contact prefers to be contacted; higher numbers are fallbacks.';
create unique index maintenance_contact_methods_active_key
  on public.maintenance_contact_methods (contact_id, method, address) where status = 'active';
create index maintenance_contact_methods_contact_idx
  on public.maintenance_contact_methods (contact_id, status, rank);
create trigger maintenance_contact_methods_prevent_scope_change
  before update on public.maintenance_contact_methods
  for each row execute function private.prevent_scope_change();
create trigger maintenance_contact_methods_touch
  before update on public.maintenance_contact_methods
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- maintenance_contact_services: what a contact handles.
------------------------------------------------------------------------------
create table public.maintenance_contact_services (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  contact_id uuid not null,
  -- The maintenance_requests categories (SMS maintenance sub-agent, CATEGORIES
  -- in src/intelligence/maintenance/intake.ts).
  category text not null,
  urgencies text[] not null default array['routine', 'urgent', 'emergency'],
  -- 1 = first call for this category; ties are broken by name.
  priority smallint not null default 1,
  notes text,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint maintenance_contact_services_workspace_id_id_key unique (workspace_id, id),
  constraint maintenance_contact_services_contact_fkey foreign key (workspace_id, contact_id)
    references public.maintenance_contacts (workspace_id, id),
  constraint maintenance_contact_services_category_check check (category in (
    'appliance', 'plumbing', 'electrical', 'heating_cooling', 'structure', 'pest', 'safety', 'other')),
  constraint maintenance_contact_services_urgencies_check check (
    cardinality(urgencies) between 1 and 3
    and urgencies <@ array['routine', 'urgent', 'emergency']),
  constraint maintenance_contact_services_priority_check check (priority between 1 and 20),
  constraint maintenance_contact_services_notes_check check (notes is null or (char_length(notes) between 1 and 500 and notes = btrim(notes))),
  constraint maintenance_contact_services_status_check check (status in ('active', 'retired')),
  constraint maintenance_contact_services_version_check check (version >= 1)
);
create unique index maintenance_contact_services_active_key
  on public.maintenance_contact_services (contact_id, category) where status = 'active';
create index maintenance_contact_services_lookup_idx
  on public.maintenance_contact_services (workspace_id, category, status);
create trigger maintenance_contact_services_prevent_scope_change
  before update on public.maintenance_contact_services
  for each row execute function private.prevent_scope_change();
create trigger maintenance_contact_services_touch
  before update on public.maintenance_contact_services
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- Grants and RLS: members read, the command owner writes, nobody else.
------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['maintenance_contacts', 'maintenance_contact_methods', 'maintenance_contact_services'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('grant select, insert, update on table public.%I to property_os_command_owner', t);
    execute format('create policy %I on public.%I for select to authenticated using (workspace_id = any ((select private.my_workspace_ids())::uuid[]))',
      t || '_select_member', t);
    execute format('create policy %I on public.%I for all to property_os_command_owner using (true) with check (true)',
      t || '_command_owner', t);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Helpers
------------------------------------------------------------------------------
-- Is "business hours" (Monday to Friday, 08:00-18:00) true at p_at in p_timezone?
create function private.is_business_hours(p_at timestamptz, p_timezone text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select extract(isodow from (p_at at time zone p_timezone)) between 1 and 5
     and (p_at at time zone p_timezone)::time >= time '08:00'
     and (p_at at time zone p_timezone)::time < time '18:00'
$$;

-- One contact as the agents see it: who, notes, every active method in
-- preference order, every active service, and the properties it covers.
create function private.maintenance_contact_json(p_contact_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'contactId', c.id,
    'partyId', p.id,
    'name', p.display_name,
    'kind', p.kind,
    'status', c.status,
    'version', c.version,
    'allProperties', c.all_properties,
    'notes', c.notes,
    'methods', coalesce((
      select jsonb_agg(jsonb_build_object('method', m.method, 'address', m.address, 'rank', m.rank,
          'availability', m.availability, 'label', m.label) order by m.rank, m.method, m.address)
        from public.maintenance_contact_methods m
       where m.contact_id = c.id and m.status = 'active'), '[]'::jsonb),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object('category', s.category, 'urgencies', to_jsonb(s.urgencies),
          'priority', s.priority, 'notes', s.notes) order by s.category)
        from public.maintenance_contact_services s
       where s.contact_id = c.id and s.status = 'active'), '[]'::jsonb),
    'propertyIds', coalesce((
      select jsonb_agg(pp.property_id order by pp.property_id)
        from public.property_parties pp
       where pp.party_id = c.party_id and pp.role = 'contractor' and pp.status = 'active'), '[]'::jsonb))
  from public.maintenance_contacts c
  join public.parties p on p.id = c.party_id
  where c.id = p_contact_id
$$;

------------------------------------------------------------------------------
-- agent_save_maintenance_contact: add or change one contact, all at once.
--
-- p_contact (MaintenanceContactInput in src/intelligence/maintenance/contacts.ts):
--   { contactId?, name, kind?, status?, allProperties?, notes?,
--     propertyIds?: [uuid], methods: [{method, address, availability?, label?}],
--     services: [{category, urgencies?, priority?, notes?}] }
-- methods are listed in order of preference: the first is rank 1.
-- Without contactId, an existing contact with the same name (case-insensitive)
-- in the workspace is updated, so an import can be run again safely.
-- With contactId, p_expected_version must match (409 otherwise).
-- Methods, services and property links not in the input are retired/ended.
------------------------------------------------------------------------------
create function private.agent_save_maintenance_contact(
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
    update public.property_parties set status = 'ended', effective_to = coalesce(effective_to, current_date),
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
      values (p_workspace_id, v_pid, v_party.id, 'contractor', current_date)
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
-- agent_maintenance_contacts: every contact in a workspace that is not
-- archived (for the CLI and for review), ordered by name.
------------------------------------------------------------------------------
create function private.agent_maintenance_contacts(p_workspace_id uuid, p_include_archived boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_operation();
  if not exists (select 1 from public.workspaces where id = p_workspace_id) then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'workspace'));
  end if;
  return coalesce((
    select jsonb_agg(private.maintenance_contact_json(c.id) order by lower(p.display_name), c.id)
      from public.maintenance_contacts c
      join public.parties p on p.id = c.party_id
     where c.workspace_id = p_workspace_id and (p_include_archived or c.status <> 'archived')), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- agent_maintenance_contacts_for: who to contact for one request.
--
-- Matches active contacts that cover the property (all properties, or an
-- active contractor link in effect today), with an active service for the
-- category that includes the urgency. Ordered by service priority, then
-- name. Each result carries `contactNow`: the most preferred method whose
-- availability fits p_at in the property's time zone (null if none does;
-- `methods` still lists them all).
------------------------------------------------------------------------------
create function private.agent_maintenance_contacts_for(
  p_property_id uuid, p_category text, p_urgency text, p_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_at timestamptz := coalesce(p_at, now());
  v_today date := (coalesce(p_at, now()) at time zone v_property.timezone)::date;
  v_business boolean := private.is_business_hours(coalesce(p_at, now()), v_property.timezone);
begin
  if p_category is null or p_category not in ('appliance', 'plumbing', 'electrical', 'heating_cooling', 'structure', 'pest', 'safety', 'other') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'category'));
  end if;
  if p_urgency is null or p_urgency not in ('routine', 'urgent', 'emergency') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'urgency'));
  end if;
  return coalesce((
    select jsonb_agg(x.doc order by x.priority, lower(x.name), x.id)
      from (
        select c.id, s.priority, p.display_name as name,
               private.maintenance_contact_json(c.id)
                 || jsonb_build_object(
                      'priority', s.priority,
                      'urgencies', to_jsonb(s.urgencies),
                      'serviceNotes', s.notes,
                      'contactNow', (
                        select jsonb_build_object('method', m.method, 'address', m.address, 'label', m.label,
                                 'availability', m.availability)
                          from public.maintenance_contact_methods m
                         where m.contact_id = c.id and m.status = 'active'
                           and (m.availability = 'any_time'
                                or (m.availability = 'business_hours' and v_business)
                                or (m.availability = 'after_hours' and not v_business))
                         order by m.rank, m.method, m.address
                         limit 1)) as doc
          from public.maintenance_contact_services s
          join public.maintenance_contacts c on c.id = s.contact_id
          join public.parties p on p.id = c.party_id
         where s.workspace_id = v_property.workspace_id
           and s.status = 'active' and s.category = p_category and p_urgency = any (s.urgencies)
           and c.status = 'active' and p.status = 'active'
           and (c.all_properties or exists (
                 select 1 from public.property_parties pp
                  where pp.party_id = c.party_id and pp.property_id = p_property_id
                    and pp.role = 'contractor' and pp.status = 'active'
                    and (pp.effective_from is null or pp.effective_from <= v_today)
                    and (pp.effective_to is null or pp.effective_to >= v_today)))
      ) x), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- Ownership, privileges and public wrappers (service_role only).
------------------------------------------------------------------------------
revoke all on function private.is_business_hours(timestamptz, text) from public, anon, authenticated, service_role;
grant execute on function private.is_business_hours(timestamptz, text) to property_os_command_owner;
revoke all on function private.maintenance_contact_json(uuid) from public, anon, authenticated, service_role;
grant execute on function private.maintenance_contact_json(uuid) to property_os_command_owner;

grant create on schema private to property_os_command_owner;
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.agent_save_maintenance_contact(uuid, jsonb, integer)',
    'private.agent_maintenance_contacts(uuid, boolean)',
    'private.agent_maintenance_contacts_for(uuid, text, text, timestamptz)'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;
revoke create on schema private from property_os_command_owner;

create function public.agent_save_maintenance_contact(p_workspace_id uuid, p_contact jsonb, p_expected_version integer default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_save_maintenance_contact(p_workspace_id, p_contact, p_expected_version) $$;
create function public.agent_maintenance_contacts(p_workspace_id uuid, p_include_archived boolean default false)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_maintenance_contacts(p_workspace_id, p_include_archived) $$;
create function public.agent_maintenance_contacts_for(p_property_id uuid, p_category text, p_urgency text, p_at timestamptz default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_maintenance_contacts_for(p_property_id, p_category, p_urgency, p_at) $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.agent_save_maintenance_contact(uuid, jsonb, integer)',
    'public.agent_maintenance_contacts(uuid, boolean)',
    'public.agent_maintenance_contacts_for(uuid, text, text, timestamptz)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Readiness probe: must live in the newest migration (see
-- 20261203044859 and scripts/check-schema-marker.ts). Taken over from the
-- previous newest migration; contract bumped for maintenance contacts.
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-03.m1-maintenance-contacts')
$$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
