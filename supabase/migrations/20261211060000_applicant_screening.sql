-- =============================================================================
-- Applicant screening (plan 13, docs/plans/13-applicant-screener.md).
-- Forward-only.
--
-- A general screener: no market's rules are built in. Each property has its
-- own criteria set, which the owner (or we, when setting a landlord up)
-- configures and publishes; published sets are frozen.
--
--   criteria set (draft -> published -> retired)
--   vacancy  -- application link, bound to one published criteria set
--   application (started -> submitted -> decided | incomplete_closed | withdrawn)
--     applicants, documents, consents, facts (draft -> confirmed)
--     evaluations (append-only engine output, computed by src/modules/screening)
--     decision (one, immutable; the owner decides every application)
--     notices (template text shown on the applicant's page)
--
-- Rules the database enforces, whoever calls:
--   - every decision is a signed-in owner or editor's, never automatic;
--   - a denial cites criteria the stored evaluation marked failed, or a fixed
--     non-screening reason; a departure from the recommendation has a reason;
--   - nothing is decided while an accommodation request is open;
--   - facts and criteria never use protected attributes or proxies (names);
--   - applicants reach their own application only through a random token,
--     stored hashed. The applicant functions are the only functions anon may
--     call besides the readiness probe.
-- =============================================================================

grant create on schema private to property_os_command_owner;

-- Applicants are not signed in. The few functions they may call live in
-- their own schema, so anon still gets no usage on private. The schema is
-- not exposed by the Data API; only the public wrappers below are.
create schema applicant_api;
revoke all on schema applicant_api from public;
grant usage, create on schema applicant_api to property_os_command_owner;
grant usage on schema applicant_api to anon, authenticated;

------------------------------------------------------------------------------
-- Helpers
------------------------------------------------------------------------------
-- Fact names (and custom criterion facts) that look like a protected
-- attribute or a proxy. Mirrors isProtectedFactName in src/modules/screening.
create function private.is_protected_fact_name(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_name ~ '(^|_)(age|birth|dob|race|ethnic\w*|colou?r|religio\w*|faith|nation\w*|citizen\w*|immigra\w*|visa|sex|gender|pregnan\w*|marital|married|family|child\w*|kids|disab\w*|health|medical|illness|orientation|lgbt\w*|language|accent|name|surname|zip|postcode|postal|photo|voucher|benefit\w*|welfare|union|politic\w*|criminal|arrest\w*|conviction\w*)(_|$)'
      or p_name ~ '(source_of_income|income_source)'
$$;

create function private.token_hash(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$ select encode(sha256(convert_to(p_token, 'UTF8')), 'hex') $$;

------------------------------------------------------------------------------
-- 1. Criteria sets
------------------------------------------------------------------------------
create table public.screening_criteria_sets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  version_no integer not null,
  status text not null default 'draft',
  criteria jsonb not null,
  published_at timestamptz,
  published_by uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint screening_criteria_sets_workspace_id_id_key unique (workspace_id, id),
  constraint screening_criteria_sets_scope_id_key unique (workspace_id, property_id, id),
  constraint screening_criteria_sets_version_no_key unique (property_id, version_no),
  constraint screening_criteria_sets_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint screening_criteria_sets_status_check check (status in ('draft', 'published', 'retired')),
  constraint screening_criteria_sets_published_check check ((status = 'draft') = (published_at is null)),
  constraint screening_criteria_sets_criteria_check check (
    jsonb_typeof(criteria) = 'object' and jsonb_typeof(criteria -> 'criteria') = 'array'
    and pg_column_size(criteria) <= 32768),
  constraint screening_criteria_sets_version_check check (version >= 1)
);
create unique index screening_criteria_sets_one_draft on public.screening_criteria_sets (property_id) where status = 'draft';
create unique index screening_criteria_sets_one_published on public.screening_criteria_sets (property_id) where status = 'published';

-- Published sets never change; the only move is published -> retired.
create function private.screening_criteria_sets_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status <> 'draft' and (new.criteria is distinct from old.criteria or new.version_no <> old.version_no
     or not (new.status = old.status or (old.status = 'published' and new.status = 'retired'))) then
    perform private.raise_error(422, 'criteria_published_immutable');
  end if;
  return new;
end;
$$;
create trigger screening_criteria_sets_guard before update on public.screening_criteria_sets
  for each row execute function private.screening_criteria_sets_guard();

------------------------------------------------------------------------------
-- 2. Vacancies (the application link)
------------------------------------------------------------------------------
create table public.vacancies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  space_id uuid,
  label text not null,
  monthly_rent_minor bigint not null,
  available_from date not null,
  criteria_set_id uuid not null,
  status text not null default 'open',
  token_hash text not null,
  max_applications integer not null default 100,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint vacancies_workspace_id_id_key unique (workspace_id, id),
  constraint vacancies_scope_id_key unique (workspace_id, property_id, id),
  constraint vacancies_token_hash_key unique (token_hash),
  constraint vacancies_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint vacancies_space_fkey foreign key (workspace_id, property_id, space_id)
    references public.spaces (workspace_id, property_id, id),
  constraint vacancies_criteria_fkey foreign key (workspace_id, property_id, criteria_set_id)
    references public.screening_criteria_sets (workspace_id, property_id, id),
  constraint vacancies_label_check check (private.is_clean_text(label, 1, 120)),
  constraint vacancies_rent_check check (monthly_rent_minor > 0 and monthly_rent_minor < 100000000),
  constraint vacancies_status_check check (status in ('open', 'closed', 'filled')),
  constraint vacancies_token_check check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint vacancies_max_check check (max_applications between 1 and 500),
  constraint vacancies_version_check check (version >= 1)
);

------------------------------------------------------------------------------
-- 3. Applications and what belongs to them
------------------------------------------------------------------------------
create table public.applications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  vacancy_id uuid not null,
  status text not null default 'started',
  token_hash text not null,
  language text not null default 'en',
  contact_phone text,
  contact_email text,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  closed_at timestamptz,
  accommodation_note text,
  accommodation_requested_at timestamptz,
  accommodation_resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint applications_workspace_id_id_key unique (workspace_id, id),
  constraint applications_scope_id_key unique (workspace_id, property_id, id),
  constraint applications_token_hash_key unique (token_hash),
  constraint applications_vacancy_fkey foreign key (workspace_id, property_id, vacancy_id)
    references public.vacancies (workspace_id, property_id, id),
  constraint applications_status_check check (status in ('started', 'submitted', 'decided', 'incomplete_closed', 'withdrawn')),
  constraint applications_token_check check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint applications_language_check check (language in ('en', 'es')),
  constraint applications_phone_check check (contact_phone is null or contact_phone ~ '^\+[1-9][0-9]{6,14}$'),
  constraint applications_email_check check (contact_email is null or (char_length(contact_email) <= 254 and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  constraint applications_contact_check check (contact_phone is not null or contact_email is not null),
  constraint applications_submitted_check check (status = 'started' or status = 'withdrawn' or status = 'incomplete_closed' or submitted_at is not null),
  constraint applications_accommodation_check check (accommodation_note is null or private.is_clean_text(accommodation_note, 1, 2000)),
  constraint applications_version_check check (version >= 1)
);
create index applications_queue_idx on public.applications (vacancy_id, submitted_at) where status = 'submitted';

create table public.applicants (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  application_id uuid not null,
  role text not null,
  full_name text not null,
  created_at timestamptz not null default now(),
  constraint applicants_workspace_id_id_key unique (workspace_id, id),
  constraint applicants_scope_id_key unique (workspace_id, property_id, id),
  constraint applicants_application_fkey foreign key (workspace_id, property_id, application_id)
    references public.applications (workspace_id, property_id, id),
  constraint applicants_role_check check (role in ('primary', 'co_applicant', 'guarantor')),
  constraint applicants_name_check check (private.is_clean_text(full_name, 1, 120))
);
create unique index applicants_one_primary on public.applicants (application_id) where role = 'primary';

create table public.application_documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  application_id uuid not null,
  doc_type text not null,
  object_key text not null,
  file_name text not null,
  media_type text not null,
  byte_size integer not null,
  sha256 text not null,
  state text not null default 'pending_upload',
  created_at timestamptz not null default now(),
  constraint application_documents_workspace_id_id_key unique (workspace_id, id),
  constraint application_documents_object_key_key unique (object_key),
  constraint application_documents_application_fkey foreign key (workspace_id, property_id, application_id)
    references public.applications (workspace_id, property_id, id),
  constraint application_documents_type_check check (doc_type ~ '^[a-z][a-z0-9_]{0,59}$'),
  constraint application_documents_name_check check (private.is_clean_text(file_name, 1, 200)),
  constraint application_documents_media_check check (media_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp')),
  constraint application_documents_size_check check (byte_size between 1 and 10485760),
  constraint application_documents_sha_check check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint application_documents_state_check check (state in ('pending_upload', 'ready'))
);

create table public.application_consents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  application_id uuid not null,
  typed_name text not null,
  consent_text_sha256 text not null,
  agreed_at timestamptz not null default now(),
  constraint application_consents_workspace_id_id_key unique (workspace_id, id),
  constraint application_consents_application_fkey foreign key (workspace_id, property_id, application_id)
    references public.applications (workspace_id, property_id, id),
  constraint application_consents_name_check check (private.is_clean_text(typed_name, 1, 120)),
  constraint application_consents_sha_check check (consent_text_sha256 ~ '^[0-9a-f]{64}$')
);

create table public.application_facts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  application_id uuid not null,
  name text not null,
  value jsonb not null,
  status text not null default 'draft',
  source text not null,
  document_id uuid,
  note text,
  confirmed_by uuid,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint application_facts_workspace_id_id_key unique (workspace_id, id),
  constraint application_facts_name_key unique (application_id, name),
  constraint application_facts_application_fkey foreign key (workspace_id, property_id, application_id)
    references public.applications (workspace_id, property_id, id),
  constraint application_facts_name_check check (name ~ '^[a-z][a-z0-9_]{0,59}$' and not private.is_protected_fact_name(name)),
  constraint application_facts_value_check check (jsonb_typeof(value) in ('number', 'boolean', 'array') and pg_column_size(value) <= 2048),
  constraint application_facts_status_check check (status in ('draft', 'confirmed')),
  constraint application_facts_confirmed_check check ((status = 'confirmed') = (confirmed_by is not null and confirmed_at is not null)),
  constraint application_facts_source_check check (source in ('applicant', 'document', 'owner')),
  constraint application_facts_note_check check (note is null or private.is_clean_text(note, 1, 500)),
  constraint application_facts_version_check check (version >= 1)
);

create table public.screening_evaluations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  application_id uuid not null,
  criteria_set_id uuid not null,
  as_of date not null,
  results jsonb not null,
  recommendation text not null,
  summary text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint screening_evaluations_workspace_id_id_key unique (workspace_id, id),
  constraint screening_evaluations_scope_id_key unique (workspace_id, property_id, id),
  constraint screening_evaluations_application_fkey foreign key (workspace_id, property_id, application_id)
    references public.applications (workspace_id, property_id, id),
  constraint screening_evaluations_criteria_fkey foreign key (workspace_id, property_id, criteria_set_id)
    references public.screening_criteria_sets (workspace_id, property_id, id),
  constraint screening_evaluations_results_check check (jsonb_typeof(results) = 'array' and pg_column_size(results) <= 65536),
  constraint screening_evaluations_recommendation_check check (recommendation in ('approve', 'approve_with_conditions', 'deny', 'hold')),
  constraint screening_evaluations_summary_check check (private.is_clean_text(summary, 1, 2000))
);

create table public.screening_decisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  application_id uuid not null,
  evaluation_id uuid not null,
  outcome text not null,
  reason_keys text[] not null default '{}',
  non_screening_reason text,
  conditions text[] not null default '{}',
  departure boolean not null,
  departure_reason text,
  decided_by uuid not null,
  decided_at timestamptz not null default now(),
  constraint screening_decisions_workspace_id_id_key unique (workspace_id, id),
  constraint screening_decisions_application_key unique (application_id),
  constraint screening_decisions_application_fkey foreign key (workspace_id, property_id, application_id)
    references public.applications (workspace_id, property_id, id),
  constraint screening_decisions_evaluation_fkey foreign key (workspace_id, property_id, evaluation_id)
    references public.screening_evaluations (workspace_id, property_id, id),
  constraint screening_decisions_outcome_check check (outcome in ('approve', 'approve_with_conditions', 'deny')),
  constraint screening_decisions_nsr_check check (non_screening_reason is null
    or non_screening_reason in ('home_no_longer_available', 'applicant_withdrew', 'another_applicant_accepted_first')),
  constraint screening_decisions_conditions_check check (conditions <@ array['guarantor', 'extra_deposit', 'rent_in_advance', 'other']::text[]),
  constraint screening_decisions_departure_check check (not departure or non_screening_reason is not null
    or (departure_reason is not null and private.is_clean_text(departure_reason, 10, 1000)))
);

create table public.applicant_notices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  application_id uuid not null,
  kind text not null,
  language text not null,
  body text not null,
  created_at timestamptz not null default now(),
  constraint applicant_notices_workspace_id_id_key unique (workspace_id, id),
  constraint applicant_notices_application_fkey foreign key (workspace_id, property_id, application_id)
    references public.applications (workspace_id, property_id, id),
  constraint applicant_notices_kind_check check (kind in ('approved', 'approved_with_conditions', 'declined', 'home_filled', 'incomplete', 'withdrawn')),
  constraint applicant_notices_language_check check (language in ('en', 'es')),
  constraint applicant_notices_body_check check (private.is_clean_text(body, 1, 4000))
);

create table public.application_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  application_id uuid not null,
  event_type text not null,
  actor_kind text not null,
  actor_user_id uuid,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now(),
  constraint application_events_application_fkey foreign key (workspace_id, property_id, application_id)
    references public.applications (workspace_id, property_id, id),
  constraint application_events_type_check check (event_type ~ '^[a-z_]{1,60}$'),
  constraint application_events_actor_check check (actor_kind in ('applicant', 'user', 'system')),
  constraint application_events_detail_check check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4096)
);
create index application_events_application_idx on public.application_events (application_id, at);

-- Scope and version triggers; append-only tables reject update and delete.
create trigger vacancies_prevent_scope_change before update on public.vacancies for each row execute function private.prevent_scope_change();
create trigger vacancies_touch before update on public.vacancies for each row execute function private.touch_version();
create trigger applications_prevent_scope_change before update on public.applications for each row execute function private.prevent_scope_change();
create trigger applications_touch before update on public.applications for each row execute function private.touch_version();
create trigger application_facts_prevent_scope_change before update on public.application_facts for each row execute function private.prevent_scope_change();
create trigger application_facts_touch before update on public.application_facts for each row execute function private.touch_version();
create trigger screening_criteria_sets_prevent_scope_change before update on public.screening_criteria_sets for each row execute function private.prevent_scope_change();
create trigger screening_criteria_sets_touch before update on public.screening_criteria_sets for each row execute function private.touch_version();
create trigger screening_evaluations_no_update before update or delete on public.screening_evaluations for each row execute function private.reject_mutation();
create trigger screening_decisions_no_update before update or delete on public.screening_decisions for each row execute function private.reject_mutation();
create trigger application_consents_no_update before update or delete on public.application_consents for each row execute function private.reject_mutation();
create trigger applicant_notices_no_update before update or delete on public.applicant_notices for each row execute function private.reject_mutation();
create trigger application_events_no_update before update or delete on public.application_events for each row execute function private.reject_mutation();

do $$
declare
  t text;
begin
  foreach t in array array['screening_criteria_sets', 'vacancies', 'applications', 'applicants', 'application_documents',
    'application_consents', 'application_facts', 'screening_evaluations', 'screening_decisions', 'applicant_notices',
    'application_events'] loop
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
-- Storage: private bucket application-documents. The applicant may upload
-- only to the key of a document they reserved on their own application,
-- while it is pending and for one hour; no overwrite. Members read.
------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('application-documents', 'application-documents', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'])
on conflict (id) do nothing;

create function applicant_api.can_upload_application_object(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.application_documents d
      join public.applications a on a.id = d.application_id
     where d.object_key = p_name and d.state = 'pending_upload'
       and d.created_at > now() - interval '1 hour' and a.status = 'started')
$$;

create function private.can_read_application_object(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.application_documents d
     where d.object_key = p_name and d.state = 'ready'
       and d.workspace_id = any (private.my_workspace_ids()))
$$;

grant usage on schema storage to property_os_command_owner;
grant select on table storage.objects to property_os_command_owner;
create policy application_documents_command_owner_select on storage.objects
  for select to property_os_command_owner using (bucket_id = 'application-documents');
create policy application_documents_applicant_insert on storage.objects
  for insert to anon
  with check (bucket_id = 'application-documents' and applicant_api.can_upload_application_object(name));
create policy application_documents_member_select on storage.objects
  for select to authenticated
  using (bucket_id = 'application-documents' and private.can_read_application_object(name));

------------------------------------------------------------------------------
-- Internal helpers
------------------------------------------------------------------------------
create function private.application_event(p_app public.applications, p_type text, p_actor_kind text, p_actor uuid, p_detail jsonb default '{}'::jsonb)
returns void
language sql
volatile
set search_path = ''
as $$
  insert into public.application_events (workspace_id, property_id, application_id, event_type, actor_kind, actor_user_id, detail)
  values (p_app.workspace_id, p_app.property_id, p_app.id, p_type, p_actor_kind, p_actor, coalesce(p_detail, '{}'::jsonb))
$$;

-- The application for an applicant's token, locked; 404 for an unknown token.
create function private.application_for_token(p_token text)
returns public.applications
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_app public.applications;
begin
  if p_token is null or char_length(p_token) not between 32 and 128 then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'application'));
  end if;
  select * into v_app from public.applications where token_hash = private.token_hash(p_token) for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'application'));
  end if;
  return v_app;
end;
$$;

create function private.require_started(p_app public.applications)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_app.status <> 'started' then
    perform private.raise_error(409, 'application_not_open', jsonb_build_object('state', p_app.status));
  end if;
end;
$$;

-- Custom fact names a criteria set reads, for the protected-name check.
create function private.criteria_custom_facts(p_criteria jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(c ->> 'fact'), '{}') from jsonb_array_elements(p_criteria -> 'criteria') c
   where c ->> 'kind' in ('fact_number', 'fact_yes_no')
$$;

------------------------------------------------------------------------------
-- 4. Owner commands
------------------------------------------------------------------------------
create function private.cmd_save_screening_criteria(p_property_id uuid, p_criteria jsonb, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties := private.authorize_property(p_property_id, 'editor', true);
  v_row public.screening_criteria_sets;
  v_next integer;
begin
  if jsonb_typeof(p_criteria) <> 'object' or jsonb_typeof(p_criteria -> 'criteria') <> 'array' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'criteria'));
  end if;
  if exists (select 1 from unnest(private.criteria_custom_facts(p_criteria)) f where private.is_protected_fact_name(f)) then
    perform private.raise_error(422, 'protected_fact', jsonb_build_object('field', 'criteria'));
  end if;
  select * into v_row from public.screening_criteria_sets where property_id = p_property_id and status = 'draft' for update;
  if found then
    update public.screening_criteria_sets set criteria = p_criteria, updated_by = v_actor where id = v_row.id returning * into v_row;
  else
    select coalesce(max(version_no), 0) + 1 into v_next from public.screening_criteria_sets where property_id = p_property_id;
    insert into public.screening_criteria_sets (workspace_id, property_id, version_no, criteria, created_by, updated_by)
    values (v_property.workspace_id, p_property_id, v_next, p_criteria, v_actor, v_actor)
    returning * into v_row;
  end if;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'screening_criteria.saved', 'screening_criteria_set', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('version_no', v_row.version_no));
  return to_jsonb(v_row);
end;
$$;

create function private.cmd_publish_screening_criteria(p_set_id uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.screening_criteria_sets;
begin
  select * into v_row from public.screening_criteria_sets where id = p_set_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'screening_criteria_set'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  select * into v_row from public.screening_criteria_sets where id = p_set_id for update;
  if v_row.status <> 'draft' then
    perform private.raise_error(409, 'criteria_not_draft');
  end if;
  if jsonb_array_length(v_row.criteria -> 'criteria') = 0 then
    perform private.raise_error(422, 'criteria_empty');
  end if;
  update public.screening_criteria_sets set status = 'retired', updated_by = v_actor
   where property_id = v_row.property_id and status = 'published';
  update public.screening_criteria_sets set status = 'published', published_at = now(), published_by = v_actor, updated_by = v_actor
   where id = v_row.id returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'screening_criteria.published', 'screening_criteria_set', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('version_no', v_row.version_no));
  return to_jsonb(v_row);
end;
$$;

create function private.cmd_open_vacancy(
  p_property_id uuid, p_space_id uuid, p_label text, p_monthly_rent_minor bigint, p_available_from date,
  p_token_hash text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties := private.authorize_property(p_property_id, 'editor', true);
  v_set public.screening_criteria_sets;
  v_row public.vacancies;
begin
  select * into v_set from public.screening_criteria_sets where property_id = p_property_id and status = 'published';
  if not found then
    perform private.raise_error(409, 'no_published_criteria');
  end if;
  insert into public.vacancies (workspace_id, property_id, space_id, label, monthly_rent_minor, available_from,
    criteria_set_id, token_hash, created_by, updated_by)
  values (v_property.workspace_id, p_property_id, p_space_id, p_label, p_monthly_rent_minor, p_available_from,
    v_set.id, p_token_hash, v_actor, v_actor)
  returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'vacancy.opened', 'vacancy', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('criteria_set_id', v_set.id));
  return to_jsonb(v_row) - 'token_hash';
end;
$$;

create function private.cmd_close_vacancy(p_vacancy_id uuid, p_status text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.vacancies;
  v_app public.applications;
begin
  select * into v_row from public.vacancies where id = p_vacancy_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'vacancy'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  if p_status not in ('closed', 'filled') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'status'));
  end if;
  select * into v_row from public.vacancies where id = p_vacancy_id for update;
  if v_row.status <> 'open' then
    perform private.raise_error(409, 'vacancy_not_open');
  end if;
  update public.vacancies set status = p_status, updated_by = v_actor where id = v_row.id returning * into v_row;
  -- Everyone still waiting is told the home is no longer available (same text for all).
  for v_app in select * from public.applications where vacancy_id = v_row.id and status in ('started', 'submitted') for update loop
    update public.applications set status = 'incomplete_closed', closed_at = now(), updated_by = v_actor where id = v_app.id;
    insert into public.applicant_notices (workspace_id, property_id, application_id, kind, language, body)
    values (v_app.workspace_id, v_app.property_id, v_app.id, 'home_filled', v_app.language,
      case when v_app.language = 'es'
        then 'Gracias por tu solicitud. Esta vivienda ya no está disponible, así que la solicitud se ha cerrado.'
        else 'Thanks for applying. This home is no longer available, so your application has been closed.' end);
    perform private.application_event(v_app, 'closed_home_filled', 'user', v_actor);
  end loop;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'vacancy.closed', 'vacancy', v_row.id, v_row.version, p_correlation_id, jsonb_build_object('status', p_status));
  return to_jsonb(v_row) - 'token_hash';
end;
$$;

-- Owner sets or confirms a fact (value from a document, a reference call, or the applicant's answer).
create function private.cmd_set_application_fact(
  p_application_id uuid, p_name text, p_value jsonb, p_confirm boolean, p_note text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_app public.applications;
  v_row public.application_facts;
begin
  select * into v_app from public.applications where id = p_application_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'application'));
  end if;
  perform private.authorize_property(v_app.property_id, 'editor', true);
  select * into v_app from public.applications where id = p_application_id for update;
  if v_app.status <> 'submitted' then
    perform private.raise_error(409, 'application_not_submitted', jsonb_build_object('state', v_app.status));
  end if;
  if private.is_protected_fact_name(coalesce(p_name, '')) then
    perform private.raise_error(422, 'protected_fact', jsonb_build_object('field', 'name'));
  end if;
  insert into public.application_facts (workspace_id, property_id, application_id, name, value, status, source, note,
    confirmed_by, confirmed_at, updated_by)
  values (v_app.workspace_id, v_app.property_id, v_app.id, p_name, p_value,
    case when p_confirm then 'confirmed' else 'draft' end, 'owner', nullif(p_note, ''),
    case when p_confirm then v_actor end, case when p_confirm then now() end, v_actor)
  on conflict (application_id, name) do update
    set value = excluded.value, status = excluded.status, note = excluded.note,
        source = case when public.application_facts.value = excluded.value then public.application_facts.source else 'owner' end,
        confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, updated_by = v_actor
  returning * into v_row;
  perform private.application_event(v_app, case when p_confirm then 'fact_confirmed' else 'fact_set' end, 'user', v_actor,
    jsonb_build_object('name', p_name));
  perform private.record_change(v_app.workspace_id, v_app.property_id, 'user', v_actor,
    'application.fact_set', 'application', v_app.id, v_app.version, p_correlation_id,
    jsonb_build_object('name', p_name, 'confirmed', coalesce(p_confirm, false)));
  return to_jsonb(v_row);
end;
$$;

-- Stores the engine's output (computed by src/modules/screening from the
-- application's confirmed facts and the vacancy's criteria set).
create function private.cmd_record_screening_evaluation(
  p_application_id uuid, p_as_of date, p_results jsonb, p_recommendation text, p_summary text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_app public.applications;
  v_vacancy public.vacancies;
  v_row public.screening_evaluations;
begin
  select * into v_app from public.applications where id = p_application_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'application'));
  end if;
  perform private.authorize_property(v_app.property_id, 'editor', true);
  select * into v_app from public.applications where id = p_application_id for update;
  if v_app.status <> 'submitted' then
    perform private.raise_error(409, 'application_not_submitted', jsonb_build_object('state', v_app.status));
  end if;
  select * into v_vacancy from public.vacancies where id = v_app.vacancy_id;
  insert into public.screening_evaluations (workspace_id, property_id, application_id, criteria_set_id, as_of, results,
    recommendation, summary, created_by)
  values (v_app.workspace_id, v_app.property_id, v_app.id, v_vacancy.criteria_set_id, p_as_of, p_results,
    p_recommendation, p_summary, v_actor)
  returning * into v_row;
  perform private.application_event(v_app, 'evaluated', 'user', v_actor,
    jsonb_build_object('evaluation_id', v_row.id, 'recommendation', v_row.recommendation));
  perform private.record_change(v_app.workspace_id, v_app.property_id, 'user', v_actor,
    'application.evaluated', 'application', v_app.id, v_app.version, p_correlation_id,
    jsonb_build_object('evaluation_id', v_row.id, 'recommendation', v_row.recommendation));
  return to_jsonb(v_row);
end;
$$;

create function private.cmd_resolve_accommodation(p_application_id uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_app public.applications;
begin
  select * into v_app from public.applications where id = p_application_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'application'));
  end if;
  perform private.authorize_property(v_app.property_id, 'editor', true);
  update public.applications set accommodation_resolved_at = now(), updated_by = v_actor
   where id = p_application_id and accommodation_requested_at is not null and accommodation_resolved_at is null
  returning * into v_app;
  if not found then
    perform private.raise_error(409, 'no_open_accommodation_request');
  end if;
  perform private.application_event(v_app, 'accommodation_handled', 'user', v_actor);
  perform private.record_change(v_app.workspace_id, v_app.property_id, 'user', v_actor,
    'application.accommodation_handled', 'application', v_app.id, v_app.version, p_correlation_id);
  return to_jsonb(v_app) - 'token_hash';
end;
$$;

-- The owner's decision. Re-checks the rules of src/modules/screening/decision.ts
-- against the stored evaluation, so no client can skip them.
create function private.cmd_decide_application(
  p_application_id uuid, p_evaluation_id uuid, p_outcome text, p_reason_keys text[], p_non_screening_reason text,
  p_conditions text[], p_departure_reason text, p_notice_body text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_app public.applications;
  v_eval public.screening_evaluations;
  v_latest uuid;
  v_failed text[];
  v_offered text[];
  v_pending boolean;
  v_expected text;
  v_departure boolean;
  v_row public.screening_decisions;
  v_reason text := nullif(btrim(coalesce(p_departure_reason, '')), '');
begin
  select * into v_app from public.applications where id = p_application_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'application'));
  end if;
  perform private.authorize_property(v_app.property_id, 'editor', true);
  select * into v_app from public.applications where id = p_application_id for update;
  if v_app.status <> 'submitted' then
    perform private.raise_error(409, 'application_not_submitted', jsonb_build_object('state', v_app.status));
  end if;
  if v_app.accommodation_requested_at is not null and v_app.accommodation_resolved_at is null then
    perform private.raise_error(409, 'accommodation_request_open');
  end if;
  select * into v_eval from public.screening_evaluations where id = p_evaluation_id and application_id = v_app.id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'screening_evaluation'));
  end if;
  -- Decide on the latest evaluation only; facts may have changed since an older one.
  select id into v_latest from public.screening_evaluations where application_id = v_app.id order by created_at desc, id desc limit 1;
  if v_latest <> v_eval.id then
    perform private.raise_error(409, 'evaluation_out_of_date');
  end if;
  if exists (select 1 from public.application_facts f where f.application_id = v_app.id
              and f.updated_at > v_eval.created_at) then
    perform private.raise_error(409, 'evaluation_out_of_date');
  end if;

  select coalesce(array_agg(r ->> 'key'), '{}') into v_failed from jsonb_array_elements(v_eval.results) r where r ->> 'result' = 'fail';
  select exists (select 1 from jsonb_array_elements(v_eval.results) r where r ->> 'result' = 'needs_review') into v_pending;
  select coalesce(array_agg(c ->> 'kind'), '{}') into v_offered
    from public.screening_criteria_sets s, jsonb_array_elements(coalesce(s.criteria -> 'conditions', '[]'::jsonb)) c
   where s.id = v_eval.criteria_set_id;

  p_reason_keys := coalesce(p_reason_keys, '{}');
  p_conditions := coalesce(p_conditions, '{}');
  if p_outcome not in ('approve', 'approve_with_conditions', 'deny') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'outcome'));
  end if;
  if not p_reason_keys <@ v_failed then
    perform private.raise_error(422, 'reason_not_a_failed_criterion');
  end if;
  if p_outcome = 'deny' and p_non_screening_reason is null and cardinality(p_reason_keys) = 0 then
    perform private.raise_error(422, 'denial_needs_failed_criterion');
  end if;
  if p_outcome = 'approve_with_conditions' then
    if cardinality(p_conditions) = 0 then
      perform private.raise_error(422, 'conditions_required');
    end if;
    if not p_conditions <@ v_offered then
      perform private.raise_error(422, 'condition_not_offered');
    end if;
  elsif cardinality(p_conditions) > 0 then
    perform private.raise_error(422, 'conditions_only_with_conditional_approval');
  end if;
  if v_pending and not (p_outcome = 'deny' and p_non_screening_reason is not null) then
    perform private.raise_error(409, 'facts_need_review');
  end if;
  v_expected := case v_eval.recommendation when 'hold' then null else v_eval.recommendation end;
  v_departure := p_non_screening_reason is null and (v_expected is null or v_expected <> p_outcome);
  if v_departure and (v_reason is null or char_length(v_reason) < 10) then
    perform private.raise_error(422, 'departure_reason_required');
  end if;

  insert into public.screening_decisions (workspace_id, property_id, application_id, evaluation_id, outcome, reason_keys,
    non_screening_reason, conditions, departure, departure_reason, decided_by)
  values (v_app.workspace_id, v_app.property_id, v_app.id, v_eval.id, p_outcome, p_reason_keys,
    p_non_screening_reason, p_conditions, v_departure, v_reason, v_actor)
  returning * into v_row;
  update public.applications set status = 'decided', closed_at = now(), updated_by = v_actor where id = v_app.id;
  insert into public.applicant_notices (workspace_id, property_id, application_id, kind, language, body)
  values (v_app.workspace_id, v_app.property_id, v_app.id,
    case p_outcome when 'approve' then 'approved' when 'approve_with_conditions' then 'approved_with_conditions' else 'declined' end,
    v_app.language, p_notice_body);
  perform private.application_event(v_app, 'decided', 'user', v_actor,
    jsonb_build_object('decision_id', v_row.id, 'outcome', p_outcome, 'departure', v_departure));
  perform private.record_change(v_app.workspace_id, v_app.property_id, 'user', v_actor,
    'application.decided', 'application', v_app.id, v_app.version + 1, p_correlation_id,
    jsonb_build_object('outcome', p_outcome, 'departure', v_departure));
  return to_jsonb(v_row);
end;
$$;

------------------------------------------------------------------------------
-- 5. Applicant functions (anon). Every one is gated by a random token.
------------------------------------------------------------------------------
-- The public vacancy page: label, rent, date and the published criteria.
create function applicant_api.applicant_vacancy(p_vacancy_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.vacancies;
begin
  if p_vacancy_token is null or char_length(p_vacancy_token) not between 32 and 128 then
    return null;
  end if;
  select * into v_row from public.vacancies where token_hash = private.token_hash(p_vacancy_token);
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'label', v_row.label, 'status', v_row.status, 'monthlyRentMinor', v_row.monthly_rent_minor,
    'availableFrom', v_row.available_from,
    'property', (select jsonb_build_object('label', p.label, 'currency', p.currency, 'locality', p.locality)
                   from public.properties p where p.id = v_row.property_id),
    'criteria', (select s.criteria from public.screening_criteria_sets s where s.id = v_row.criteria_set_id));
end;
$$;

create function applicant_api.applicant_start(
  p_vacancy_token text, p_application_token text, p_full_name text, p_phone text, p_email text, p_language text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vacancy public.vacancies;
  v_app public.applications;
begin
  if p_vacancy_token is null or char_length(p_vacancy_token) not between 32 and 128
     or p_application_token is null or char_length(p_application_token) not between 32 and 128 then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'vacancy'));
  end if;
  select * into v_vacancy from public.vacancies where token_hash = private.token_hash(p_vacancy_token) for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'vacancy'));
  end if;
  if v_vacancy.status <> 'open' then
    perform private.raise_error(409, 'vacancy_not_open');
  end if;
  if (select count(*) from public.applications a where a.vacancy_id = v_vacancy.id) >= v_vacancy.max_applications then
    perform private.raise_error(409, 'vacancy_full');
  end if;
  insert into public.applications (workspace_id, property_id, vacancy_id, token_hash, language, contact_phone, contact_email)
  values (v_vacancy.workspace_id, v_vacancy.property_id, v_vacancy.id, private.token_hash(p_application_token),
    coalesce(nullif(p_language, ''), 'en'), nullif(p_phone, ''), nullif(lower(p_email), ''))
  returning * into v_app;
  insert into public.applicants (workspace_id, property_id, application_id, role, full_name)
  values (v_app.workspace_id, v_app.property_id, v_app.id, 'primary', p_full_name);
  perform private.application_event(v_app, 'started', 'applicant', null);
  return jsonb_build_object('id', v_app.id, 'status', v_app.status);
end;
$$;

-- What the applicant sees: their own answers, documents and notices. No
-- owner notes, evaluations or other applicants' data.
create function applicant_api.applicant_view(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.applications := private.application_for_token(p_token);
begin
  return jsonb_build_object(
    'id', v_app.id, 'status', v_app.status, 'language', v_app.language,
    'submittedAt', v_app.submitted_at,
    'accommodationRequested', v_app.accommodation_requested_at is not null,
    'vacancy', (select jsonb_build_object('label', v.label, 'monthlyRentMinor', v.monthly_rent_minor, 'availableFrom', v.available_from,
        'criteria', s.criteria, 'currency', p.currency, 'propertyLabel', p.label)
      from public.vacancies v join public.screening_criteria_sets s on s.id = v.criteria_set_id
      join public.properties p on p.id = v.property_id where v.id = v_app.vacancy_id),
    'applicants', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'role', a.role, 'fullName', a.full_name) order by a.created_at)
      from public.applicants a where a.application_id = v_app.id), '[]'::jsonb),
    'answers', coalesce((select jsonb_object_agg(f.name, f.value) from public.application_facts f
      where f.application_id = v_app.id and f.source = 'applicant'), '{}'::jsonb),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'docType', d.doc_type, 'fileName', d.file_name) order by d.created_at)
      from public.application_documents d where d.application_id = v_app.id and d.state = 'ready'), '[]'::jsonb),
    'consented', exists (select 1 from public.application_consents c where c.application_id = v_app.id),
    'notices', coalesce((select jsonb_agg(jsonb_build_object('kind', n.kind, 'body', n.body, 'at', n.created_at) order by n.created_at)
      from public.applicant_notices n where n.application_id = v_app.id), '[]'::jsonb));
end;
$$;

-- The applicant's own answers, as draft facts (the owner confirms them).
-- Only the facts the vacancy's criteria read are accepted.
create function applicant_api.applicant_save_answers(p_token text, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.applications := private.application_for_token(p_token);
  v_criteria jsonb;
  v_allowed text[];
  k text;
  v jsonb;
begin
  perform private.require_started(v_app);
  if jsonb_typeof(p_answers) <> 'object' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'answers'));
  end if;
  select s.criteria into v_criteria from public.vacancies vac join public.screening_criteria_sets s on s.id = vac.criteria_set_id
   where vac.id = v_app.vacancy_id;
  v_allowed := array['household_monthly_income', 'rental_history_months', 'eviction_order_dates', 'positive_references', 'occupants']
    || private.criteria_custom_facts(v_criteria);
  for k, v in select * from jsonb_each(p_answers) loop
    if not k = any (v_allowed) then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', k));
    end if;
    insert into public.application_facts (workspace_id, property_id, application_id, name, value, status, source)
    values (v_app.workspace_id, v_app.property_id, v_app.id, k, v, 'draft', 'applicant')
    on conflict (application_id, name) do update set value = excluded.value, status = 'draft', source = 'applicant',
      confirmed_by = null, confirmed_at = null;
  end loop;
  perform private.application_event(v_app, 'answers_saved', 'applicant', null);
  return applicant_api.applicant_view(p_token);
end;
$$;

create function applicant_api.applicant_add_person(p_token text, p_role text, p_full_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.applications := private.application_for_token(p_token);
begin
  perform private.require_started(v_app);
  if p_role not in ('co_applicant', 'guarantor') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'role'));
  end if;
  if (select count(*) from public.applicants a where a.application_id = v_app.id) >= 8 then
    perform private.raise_error(409, 'too_many_people');
  end if;
  insert into public.applicants (workspace_id, property_id, application_id, role, full_name)
  values (v_app.workspace_id, v_app.property_id, v_app.id, p_role, p_full_name);
  perform private.application_event(v_app, 'person_added', 'applicant', null, jsonb_build_object('role', p_role));
  return applicant_api.applicant_view(p_token);
end;
$$;

create function applicant_api.applicant_reserve_document(
  p_token text, p_doc_type text, p_file_name text, p_media_type text, p_byte_size integer, p_sha256 text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.applications := private.application_for_token(p_token);
  v_id uuid := gen_random_uuid();
  v_row public.application_documents;
begin
  perform private.require_started(v_app);
  if (select count(*) from public.application_documents d where d.application_id = v_app.id) >= 30 then
    perform private.raise_error(409, 'too_many_documents');
  end if;
  insert into public.application_documents (id, workspace_id, property_id, application_id, doc_type, object_key, file_name,
    media_type, byte_size, sha256)
  values (v_id, v_app.workspace_id, v_app.property_id, v_app.id, p_doc_type,
    v_app.workspace_id || '/' || v_app.id || '/' || v_id, p_file_name, p_media_type, p_byte_size, p_sha256)
  returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'objectKey', v_row.object_key);
end;
$$;

create function applicant_api.applicant_finalize_document(p_token text, p_document_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.applications := private.application_for_token(p_token);
  v_doc public.application_documents;
  v_size bigint;
begin
  perform private.require_started(v_app);
  select * into v_doc from public.application_documents where id = p_document_id and application_id = v_app.id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'application_document'));
  end if;
  if v_doc.state = 'ready' then
    return applicant_api.applicant_view(p_token);
  end if;
  select (o.metadata ->> 'size')::bigint into v_size from storage.objects o
   where o.bucket_id = 'application-documents' and o.name = v_doc.object_key;
  if v_size is null or v_size <> v_doc.byte_size then
    perform private.raise_error(409, 'upload_missing');
  end if;
  update public.application_documents set state = 'ready' where id = v_doc.id;
  perform private.application_event(v_app, 'document_added', 'applicant', null, jsonb_build_object('doc_type', v_doc.doc_type));
  return applicant_api.applicant_view(p_token);
end;
$$;

create function applicant_api.applicant_consent(p_token text, p_typed_name text, p_consent_text_sha256 text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.applications := private.application_for_token(p_token);
begin
  perform private.require_started(v_app);
  insert into public.application_consents (workspace_id, property_id, application_id, typed_name, consent_text_sha256)
  values (v_app.workspace_id, v_app.property_id, v_app.id, p_typed_name, p_consent_text_sha256);
  perform private.application_event(v_app, 'consented', 'applicant', null);
  return applicant_api.applicant_view(p_token);
end;
$$;

-- Submit: everything the criteria set requires must be there. Queue order is submitted_at.
create function applicant_api.applicant_submit(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.applications := private.application_for_token(p_token);
  v_criteria jsonb;
  v_missing text[];
begin
  perform private.require_started(v_app);
  select s.criteria into v_criteria from public.vacancies vac join public.screening_criteria_sets s on s.id = vac.criteria_set_id
   where vac.id = v_app.vacancy_id;
  select coalesce(array_agg(d), '{}') into v_missing
    from jsonb_array_elements_text(coalesce(v_criteria -> 'requiredDocuments', '[]'::jsonb)) d
   where not exists (select 1 from public.application_documents x where x.application_id = v_app.id and x.doc_type = d and x.state = 'ready');
  if not exists (select 1 from public.application_consents c where c.application_id = v_app.id) then
    v_missing := v_missing || array['consent'];
  end if;
  if cardinality(v_missing) > 0 then
    perform private.raise_error(422, 'application_incomplete', jsonb_build_object('missing', to_jsonb(v_missing)));
  end if;
  update public.applications set status = 'submitted', submitted_at = now() where id = v_app.id returning * into v_app;
  perform private.application_event(v_app, 'submitted', 'applicant', null);
  return applicant_api.applicant_view(p_token);
end;
$$;

create function applicant_api.applicant_withdraw(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.applications := private.application_for_token(p_token);
begin
  if v_app.status not in ('started', 'submitted') then
    perform private.raise_error(409, 'application_not_open', jsonb_build_object('state', v_app.status));
  end if;
  update public.applications set status = 'withdrawn', closed_at = now() where id = v_app.id returning * into v_app;
  insert into public.applicant_notices (workspace_id, property_id, application_id, kind, language, body)
  values (v_app.workspace_id, v_app.property_id, v_app.id, 'withdrawn', v_app.language,
    case when v_app.language = 'es' then 'Has retirado tu solicitud.' else 'You have withdrawn your application.' end);
  perform private.application_event(v_app, 'withdrawn', 'applicant', null);
  return applicant_api.applicant_view(p_token);
end;
$$;

-- Any request for a change because of a disability or health condition, in
-- the applicant's words. It pauses the decision until the owner handles it.
create function applicant_api.applicant_request_accommodation(p_token text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.applications := private.application_for_token(p_token);
begin
  if v_app.status not in ('started', 'submitted') then
    perform private.raise_error(409, 'application_not_open', jsonb_build_object('state', v_app.status));
  end if;
  update public.applications set accommodation_note = p_note, accommodation_requested_at = now(), accommodation_resolved_at = null
   where id = v_app.id returning * into v_app;
  perform private.application_event(v_app, 'accommodation_requested', 'applicant', null);
  return applicant_api.applicant_view(p_token);
end;
$$;

------------------------------------------------------------------------------
-- 6. Ownership, grants, public wrappers
------------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.is_protected_fact_name(text)', 'private.token_hash(text)', 'private.screening_criteria_sets_guard()',
    'applicant_api.can_upload_application_object(text)', 'private.can_read_application_object(text)',
    'private.application_event(public.applications, text, text, uuid, jsonb)', 'private.application_for_token(text)',
    'private.require_started(public.applications)', 'private.criteria_custom_facts(jsonb)',
    'private.cmd_save_screening_criteria(uuid, jsonb, uuid)', 'private.cmd_publish_screening_criteria(uuid, uuid)',
    'private.cmd_open_vacancy(uuid, uuid, text, bigint, date, text, uuid)', 'private.cmd_close_vacancy(uuid, text, uuid)',
    'private.cmd_set_application_fact(uuid, text, jsonb, boolean, text, uuid)',
    'private.cmd_record_screening_evaluation(uuid, date, jsonb, text, text, uuid)',
    'private.cmd_resolve_accommodation(uuid, uuid)',
    'private.cmd_decide_application(uuid, uuid, text, text[], text, text[], text, text, uuid)',
    'applicant_api.applicant_vacancy(text)', 'applicant_api.applicant_start(text, text, text, text, text, text)',
    'applicant_api.applicant_view(text)', 'applicant_api.applicant_save_answers(text, jsonb)', 'applicant_api.applicant_add_person(text, text, text)',
    'applicant_api.applicant_reserve_document(text, text, text, text, integer, text)', 'applicant_api.applicant_finalize_document(text, uuid)',
    'applicant_api.applicant_consent(text, text, text)', 'applicant_api.applicant_submit(text)', 'applicant_api.applicant_withdraw(text)',
    'applicant_api.applicant_request_accommodation(text, text)'] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end
$$;
grant execute on function private.is_protected_fact_name(text) to property_os_command_owner;
grant execute on function applicant_api.can_upload_application_object(text) to anon;
grant execute on function private.can_read_application_object(text) to authenticated;
grant execute on function private.cmd_save_screening_criteria(uuid, jsonb, uuid) to authenticated;
grant execute on function private.cmd_publish_screening_criteria(uuid, uuid) to authenticated;
grant execute on function private.cmd_open_vacancy(uuid, uuid, text, bigint, date, text, uuid) to authenticated;
grant execute on function private.cmd_close_vacancy(uuid, text, uuid) to authenticated;
grant execute on function private.cmd_set_application_fact(uuid, text, jsonb, boolean, text, uuid) to authenticated;
grant execute on function private.cmd_record_screening_evaluation(uuid, date, jsonb, text, text, uuid) to authenticated;
grant execute on function private.cmd_resolve_accommodation(uuid, uuid) to authenticated;
grant execute on function private.cmd_decide_application(uuid, uuid, text, text[], text, text[], text, text, uuid) to authenticated;
grant execute on function applicant_api.applicant_vacancy(text) to anon, authenticated;
grant execute on function applicant_api.applicant_start(text, text, text, text, text, text) to anon, authenticated;
grant execute on function applicant_api.applicant_view(text) to anon, authenticated;
grant execute on function applicant_api.applicant_save_answers(text, jsonb) to anon, authenticated;
grant execute on function applicant_api.applicant_add_person(text, text, text) to anon, authenticated;
grant execute on function applicant_api.applicant_reserve_document(text, text, text, text, integer, text) to anon, authenticated;
grant execute on function applicant_api.applicant_finalize_document(text, uuid) to anon, authenticated;
grant execute on function applicant_api.applicant_consent(text, text, text) to anon, authenticated;
grant execute on function applicant_api.applicant_submit(text) to anon, authenticated;
grant execute on function applicant_api.applicant_withdraw(text) to anon, authenticated;
grant execute on function applicant_api.applicant_request_accommodation(text, text) to anon, authenticated;
revoke create on schema private from property_os_command_owner;
revoke create on schema applicant_api from property_os_command_owner;

create function public.save_screening_criteria(p_property_id uuid, p_criteria jsonb, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_save_screening_criteria(p_property_id, p_criteria, p_correlation_id) $$;
create function public.publish_screening_criteria(p_set_id uuid, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_publish_screening_criteria(p_set_id, p_correlation_id) $$;
create function public.open_vacancy(p_property_id uuid, p_space_id uuid, p_label text, p_monthly_rent_minor bigint,
  p_available_from date, p_token_hash text, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_open_vacancy(p_property_id, p_space_id, p_label, p_monthly_rent_minor, p_available_from, p_token_hash, p_correlation_id) $$;
create function public.close_vacancy(p_vacancy_id uuid, p_status text, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_close_vacancy(p_vacancy_id, p_status, p_correlation_id) $$;
create function public.set_application_fact(p_application_id uuid, p_name text, p_value jsonb, p_confirm boolean,
  p_note text default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_set_application_fact(p_application_id, p_name, p_value, p_confirm, p_note, p_correlation_id) $$;
create function public.record_screening_evaluation(p_application_id uuid, p_as_of date, p_results jsonb, p_recommendation text,
  p_summary text, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_record_screening_evaluation(p_application_id, p_as_of, p_results, p_recommendation, p_summary, p_correlation_id) $$;
create function public.resolve_accommodation(p_application_id uuid, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_resolve_accommodation(p_application_id, p_correlation_id) $$;
create function public.decide_application(p_application_id uuid, p_evaluation_id uuid, p_outcome text, p_reason_keys text[],
  p_non_screening_reason text, p_conditions text[], p_departure_reason text, p_notice_body text, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_decide_application(p_application_id, p_evaluation_id, p_outcome, p_reason_keys, p_non_screening_reason,
  p_conditions, p_departure_reason, p_notice_body, p_correlation_id) $$;

create function public.applicant_vacancy(p_vacancy_token text)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_vacancy(p_vacancy_token) $$;
create function public.applicant_start(p_vacancy_token text, p_application_token text, p_full_name text, p_phone text,
  p_email text, p_language text)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_start(p_vacancy_token, p_application_token, p_full_name, p_phone, p_email, p_language) $$;
create function public.applicant_view(p_token text)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_view(p_token) $$;
create function public.applicant_save_answers(p_token text, p_answers jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_save_answers(p_token, p_answers) $$;
create function public.applicant_add_person(p_token text, p_role text, p_full_name text)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_add_person(p_token, p_role, p_full_name) $$;
create function public.applicant_reserve_document(p_token text, p_doc_type text, p_file_name text, p_media_type text,
  p_byte_size integer, p_sha256 text)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_reserve_document(p_token, p_doc_type, p_file_name, p_media_type, p_byte_size, p_sha256) $$;
create function public.applicant_finalize_document(p_token text, p_document_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_finalize_document(p_token, p_document_id) $$;
create function public.applicant_consent(p_token text, p_typed_name text, p_consent_text_sha256 text)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_consent(p_token, p_typed_name, p_consent_text_sha256) $$;
create function public.applicant_submit(p_token text)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_submit(p_token) $$;
create function public.applicant_withdraw(p_token text)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_withdraw(p_token) $$;
create function public.applicant_request_accommodation(p_token text, p_note text)
returns jsonb language sql security invoker set search_path = ''
as $$ select applicant_api.applicant_request_accommodation(p_token, p_note) $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.save_screening_criteria(uuid, jsonb, uuid)', 'public.publish_screening_criteria(uuid, uuid)',
    'public.open_vacancy(uuid, uuid, text, bigint, date, text, uuid)', 'public.close_vacancy(uuid, text, uuid)',
    'public.set_application_fact(uuid, text, jsonb, boolean, text, uuid)',
    'public.record_screening_evaluation(uuid, date, jsonb, text, text, uuid)', 'public.resolve_accommodation(uuid, uuid)',
    'public.decide_application(uuid, uuid, text, text[], text, text[], text, text, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'public.applicant_vacancy(text)', 'public.applicant_start(text, text, text, text, text, text)', 'public.applicant_view(text)',
    'public.applicant_save_answers(text, jsonb)', 'public.applicant_add_person(text, text, text)',
    'public.applicant_reserve_document(text, text, text, text, integer, text)', 'public.applicant_finalize_document(text, uuid)',
    'public.applicant_consent(text, text, text)', 'public.applicant_submit(text)', 'public.applicant_withdraw(text)',
    'public.applicant_request_accommodation(text, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Schema contract version
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-11.applicant-screening') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
