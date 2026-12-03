-- Property OS M3 (first slice): documents, private storage lifecycle,
-- evidence, fact proposals, verified facts and fact reviews
-- (infrastructure-contract.md §2 P0-B and §3 storage; workflows.md W1),
-- applied first to leases: an owner uploads a lease, the platform extracts
-- its key terms with page + excerpt evidence, and the owner reviews each
-- value beside its source.
--
-- Builds on M1 (properties, audit/events/outbox, command conventions) and the
-- M2 shapes in 20261203220000 (tenancies, lease_versions with
-- source_document_id). Also stages a small part of M6 early: extraction_runs,
-- a job queue the agent runtime (secret key + model key, never the web app)
-- claims through agent commands. The model never writes to the database.
--
-- Rules kept from the contract:
--   * documents are immutable bytes; object path
--     <workspace>/<property>/<document>/original, never the user's filename;
--     unique property-scoped hash for finalised originals;
--   * lifecycle: reserve (command) -> upload to that exact key (storage policy
--     bound to the pending record and its uploader, no overwrite) -> finalise
--     request (command checks the object exists) -> server-side verification
--     of size, type and SHA-256 by the worker -> ready or rejected. Never
--     ready on upload alone. No malware scanner exists yet: documents record
--     scan_status 'not_scanned', and real files are allowed only in a
--     founder_test workspace (the label is a declaration);
--   * evidence is immutable and tied to the original bytes' hash;
--   * a proposal is not a fact; a verified fact is an immutable revision
--     created only by the owner's review; corrections append a new proposal
--     and a new fact that supersedes the old one; review events are
--     append-only; unknown values stay null, never invented;
--   * extracted values never overwrite verified facts: a differing re-read
--     becomes a pending proposal that names the current fact.
-- Field registry: src/integrations/contracts/lease-terms.ts (code) and
-- private.fact_value_ok (database), kept in step by tests.

------------------------------------------------------------------------------
-- documents
------------------------------------------------------------------------------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  original_name text not null,
  media_type text not null,
  byte_size bigint not null,
  -- Declared by the uploader at reservation; confirmed from the stored bytes
  -- before the document becomes ready.
  sha256 text not null,
  object_key text not null,
  source_kind text not null default 'upload',
  document_kind text not null default 'other',
  ingestion_state text not null default 'pending_upload',
  rejection_code text,
  scan_status text not null default 'not_scanned',
  created_at timestamptz not null default now(),
  created_by uuid,
  finalized_at timestamptz,
  verified_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint documents_workspace_id_id_key unique (workspace_id, id),
  constraint documents_scope_id_key unique (workspace_id, property_id, id),
  constraint documents_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint documents_object_key_key unique (object_key),
  constraint documents_original_name_check check (private.is_clean_text(original_name, 1, 255)),
  constraint documents_media_type_check check (media_type in ('application/pdf', 'text/plain', 'text/markdown')),
  constraint documents_byte_size_check check (byte_size between 1 and 10485760),
  constraint documents_sha_check check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint documents_object_key_check check (object_key = workspace_id::text || '/' || property_id::text || '/' || id::text || '/original'),
  constraint documents_source_kind_check check (source_kind in ('upload')),
  constraint documents_document_kind_check check (document_kind in ('lease', 'other')),
  constraint documents_state_check check (ingestion_state in ('pending_upload', 'verifying', 'ready', 'rejected')),
  constraint documents_rejection_check check ((ingestion_state = 'rejected') = (rejection_code is not null)),
  constraint documents_rejection_code_check check (rejection_code is null or rejection_code ~ '^[a-z][a-z_]{0,59}$'),
  constraint documents_scan_status_check check (scan_status in ('not_scanned', 'clean', 'quarantined')),
  constraint documents_finalized_check check (ingestion_state = 'pending_upload' or finalized_at is not null),
  constraint documents_verified_check check ((ingestion_state = 'ready') = (verified_at is not null)),
  constraint documents_version_check check (version >= 1)
);
-- One finalised original per hash per property; pending reservations may race.
create unique index documents_property_hash_key on public.documents (property_id, sha256)
  where ingestion_state in ('verifying', 'ready');
create index documents_property_idx on public.documents (workspace_id, property_id, created_at desc);
create trigger documents_prevent_scope_change
  before update on public.documents
  for each row execute function private.prevent_scope_change();
create trigger documents_touch
  before update on public.documents
  for each row execute function private.touch_version();

-- The bytes' identity never changes once reserved; only the lifecycle does.
create function private.documents_identity_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.original_name, new.media_type, new.byte_size, new.sha256, new.object_key, new.source_kind, new.created_by, new.created_at)
     is distinct from (old.original_name, old.media_type, old.byte_size, old.sha256, old.object_key, old.source_kind, old.created_by, old.created_at) then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'document', 'table', tg_table_name));
  end if;
  return new;
end;
$$;
revoke all on function private.documents_identity_immutable() from public, anon, authenticated, service_role;
create trigger documents_identity_immutable
  before update on public.documents
  for each row execute function private.documents_identity_immutable();

-- lease_versions.source_document_id (M2 placeholder) now points here.
alter table public.lease_versions
  add constraint lease_versions_source_document_fkey foreign key (workspace_id, property_id, source_document_id)
    references public.documents (workspace_id, property_id, id);

------------------------------------------------------------------------------
-- document_links: what a document supports. Exactly one target, or the
-- property root when both are null.
------------------------------------------------------------------------------
create table public.document_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  document_id uuid not null,
  tenancy_id uuid,
  lease_version_id uuid,
  link_kind text not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  constraint document_links_workspace_id_id_key unique (workspace_id, id),
  constraint document_links_document_fkey foreign key (workspace_id, property_id, document_id)
    references public.documents (workspace_id, property_id, id),
  constraint document_links_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint document_links_lease_fkey foreign key (workspace_id, property_id, lease_version_id)
    references public.lease_versions (workspace_id, property_id, id),
  constraint document_links_one_target_check check (num_nonnulls(tenancy_id, lease_version_id) <= 1),
  constraint document_links_kind_check check (link_kind in ('lease_source', 'supporting'))
);
create unique index document_links_target_key on public.document_links
  (document_id, coalesce(lease_version_id, tenancy_id, property_id), link_kind);
create trigger document_links_append_only
  before update or delete on public.document_links
  for each row execute function private.reject_mutation();

------------------------------------------------------------------------------
-- extraction_runs (M6, staged early): one read of one document.
------------------------------------------------------------------------------
create table public.extraction_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  document_id uuid not null,
  lease_version_id uuid,
  extraction_kind text not null,
  status text not null default 'queued',
  requested_by uuid,
  requested_at timestamptz not null default now(),
  attempts integer not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  worker text,
  extractor_id text,
  extractor_version text,
  model text,
  rule_set_id uuid,
  error_code text,
  warnings jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint extraction_runs_workspace_id_id_key unique (workspace_id, id),
  constraint extraction_runs_scope_id_key unique (workspace_id, property_id, id),
  constraint extraction_runs_document_fkey foreign key (workspace_id, property_id, document_id)
    references public.documents (workspace_id, property_id, id),
  constraint extraction_runs_lease_fkey foreign key (workspace_id, property_id, lease_version_id)
    references public.lease_versions (workspace_id, property_id, id),
  constraint extraction_runs_rule_set_fkey foreign key (workspace_id, property_id, rule_set_id)
    references public.lease_rule_sets (workspace_id, property_id, id),
  constraint extraction_runs_kind_check check (extraction_kind in ('lease')),
  constraint extraction_runs_lease_kind_check check (extraction_kind <> 'lease' or lease_version_id is not null),
  constraint extraction_runs_status_check check (status in ('queued', 'running', 'succeeded', 'failed')),
  constraint extraction_runs_started_check check (status = 'queued' or started_at is not null),
  constraint extraction_runs_finished_check check ((status in ('succeeded', 'failed')) = (finished_at is not null)),
  constraint extraction_runs_attempts_check check (attempts between 0 and 10),
  constraint extraction_runs_worker_check check (worker is null or private.is_clean_text(worker, 1, 80)),
  constraint extraction_runs_extractor_check check ((extractor_id is null or private.is_clean_text(extractor_id, 1, 60))
    and (extractor_version is null or private.is_clean_text(extractor_version, 1, 40))
    and (model is null or private.is_clean_text(model, 1, 80))),
  constraint extraction_runs_error_check check (error_code is null or error_code ~ '^[a-z][a-z_]{0,59}$'),
  constraint extraction_runs_error_status_check check ((status = 'failed') = (error_code is not null)),
  constraint extraction_runs_warnings_check check (jsonb_typeof(warnings) = 'array' and pg_column_size(warnings) <= 8192),
  constraint extraction_runs_version_check check (version >= 1)
);
create unique index extraction_runs_one_open_key on public.extraction_runs (document_id, extraction_kind)
  where status in ('queued', 'running');
create index extraction_runs_queue_idx on public.extraction_runs (requested_at) where status in ('queued', 'running');
create index extraction_runs_document_idx on public.extraction_runs (document_id, requested_at desc);
create trigger extraction_runs_prevent_scope_change
  before update on public.extraction_runs
  for each row execute function private.prevent_scope_change();
create trigger extraction_runs_touch
  before update on public.extraction_runs
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- evidence: an immutable passage of one document's original bytes.
------------------------------------------------------------------------------
create table public.evidence (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  document_id uuid not null,
  locator_kind text not null,
  page_number integer,
  page_end integer,
  text_start integer,
  text_end integer,
  excerpt text not null,
  source_hash text not null,
  extraction_run_id uuid,
  extraction_version text not null,
  created_at timestamptz not null default now(),
  constraint evidence_workspace_id_id_key unique (workspace_id, id),
  constraint evidence_scope_id_key unique (workspace_id, property_id, id),
  constraint evidence_document_fkey foreign key (workspace_id, property_id, document_id)
    references public.documents (workspace_id, property_id, id),
  constraint evidence_run_fkey foreign key (workspace_id, property_id, extraction_run_id)
    references public.extraction_runs (workspace_id, property_id, id),
  constraint evidence_locator_check check (
    (locator_kind = 'page' and page_number >= 1 and (page_end is null or page_end >= page_number) and text_start is null and text_end is null)
    or (locator_kind = 'text_offset' and text_start >= 0 and text_end >= text_start and page_number is null and page_end is null)),
  constraint evidence_excerpt_check check (char_length(excerpt) between 1 and 2000),
  constraint evidence_source_hash_check check (source_hash ~ '^[0-9a-f]{64}$'),
  constraint evidence_extraction_version_check check (private.is_clean_text(extraction_version, 1, 60))
);
create index evidence_document_idx on public.evidence (document_id);
create trigger evidence_append_only
  before update or delete on public.evidence
  for each row execute function private.reject_mutation();

------------------------------------------------------------------------------
-- lease_sections: the lease split into its own sections, each tagged with
-- topics and holding verbatim cited text, so the SMS lease agent reads only
-- the sections for the topic of a question. Immutable; a new extraction run
-- writes a new set.
------------------------------------------------------------------------------
create table public.lease_sections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  lease_version_id uuid not null,
  document_id uuid not null,
  extraction_run_id uuid not null,
  section_key text not null,
  clause text,
  heading text not null,
  topics text[] not null,
  body text not null,
  locators text[] not null,
  source_hash text not null,
  created_at timestamptz not null default now(),
  constraint lease_sections_workspace_id_id_key unique (workspace_id, id),
  constraint lease_sections_lease_fkey foreign key (workspace_id, property_id, lease_version_id)
    references public.lease_versions (workspace_id, property_id, id),
  constraint lease_sections_document_fkey foreign key (workspace_id, property_id, document_id)
    references public.documents (workspace_id, property_id, id),
  constraint lease_sections_run_fkey foreign key (workspace_id, property_id, extraction_run_id)
    references public.extraction_runs (workspace_id, property_id, id),
  constraint lease_sections_key unique (extraction_run_id, section_key),
  constraint lease_sections_key_check check (section_key ~ '^S[0-9]{1,4}$'),
  constraint lease_sections_clause_check check (clause is null or char_length(clause) between 1 and 60),
  constraint lease_sections_heading_check check (char_length(heading) between 1 and 120),
  constraint lease_sections_topics_check check (cardinality(topics) between 1 and 4 and topics <@ array[
    'pets', 'guests_and_occupants', 'subletting_and_assignment', 'alterations_and_decor', 'parking_and_storage',
    'noise_and_conduct', 'smoking', 'rent_and_payments', 'deposit', 'utilities_and_services',
    'repairs_and_maintenance', 'entry_and_access', 'move_out_and_notice', 'insurance_and_liability',
    'shared_spaces', 'other']::text[]),
  constraint lease_sections_body_check check (char_length(body) between 1 and 20000),
  constraint lease_sections_locators_check check (cardinality(locators) between 1 and 20),
  constraint lease_sections_source_hash_check check (source_hash ~ '^[0-9a-f]{64}$')
);
create index lease_sections_topics_idx on public.lease_sections using gin (topics);
create index lease_sections_run_idx on public.lease_sections (extraction_run_id);
create trigger lease_sections_append_only
  before update or delete on public.lease_sections
  for each row execute function private.reject_mutation();

------------------------------------------------------------------------------
-- Field registry (database side). Keys and value shapes match
-- LEASE_TERMS in src/integrations/contracts/lease-terms.ts.
------------------------------------------------------------------------------
create function private.fact_value_type(p_subject_kind text, p_field_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_subject_kind = 'lease_version' then
    case p_field_key
      when 'tenant_names' then 'names'
      when 'landlord_names' then 'names'
      when 'managing_agent' then 'text'
      when 'premises_address' then 'text'
      when 'term_type' then 'enum'
      when 'lease_start' then 'date'
      when 'lease_end' then 'date'
      when 'rent_amount' then 'money'
      when 'rent_frequency' then 'enum'
      when 'rent_due_day' then 'day'
      when 'payment_methods' then 'text'
      when 'grace_period_days' then 'integer'
      when 'late_fee' then 'text'
      when 'late_fee_amount' then 'money'
      when 'security_deposit' then 'money'
    end
  end
$$;

create function private.fact_value_ok(p_field_key text, p_value_type text, p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value is null then true
    when p_value_type = 'names' then
      jsonb_typeof(p_value) = 'array' and jsonb_array_length(p_value) between 1 and 12
      and not exists (select 1 from jsonb_array_elements(p_value) e
                       where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') not between 1 and 120)
    when p_value_type = 'money' then
      jsonb_typeof(p_value) = 'object'
      and (select count(*) from jsonb_object_keys(p_value)) = 2
      and jsonb_typeof(p_value -> 'amount_minor') = 'number'
      and (p_value ->> 'amount_minor') ~ '^[1-9][0-9]{0,9}$'
      and (p_value ->> 'currency') ~ '^[A-Z]{3}$'
    when p_value_type = 'date' then
      jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^(19[89][0-9]|20[0-9]{2}|2100)-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
    when p_value_type = 'integer' then
      jsonb_typeof(p_value) = 'number' and (p_value #>> '{}') ~ '^[0-9]{1,2}$' and (p_value #>> '{}')::integer <= 60
    when p_value_type = 'day' then
      jsonb_typeof(p_value) = 'string'
      and (p_value #>> '{}') ~ '^([1-9]|[12][0-9]|3[01]|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$'
    when p_value_type = 'enum' and p_field_key = 'term_type' then p_value in ('"fixed"'::jsonb, '"periodic"'::jsonb)
    when p_value_type = 'enum' and p_field_key = 'rent_frequency' then
      p_value in ('"weekly"'::jsonb, '"fortnightly"'::jsonb, '"monthly"'::jsonb)
    when p_value_type = 'text' then jsonb_typeof(p_value) = 'string' and char_length(p_value #>> '{}') between 1 and 500
    else false
  end
$$;

------------------------------------------------------------------------------
-- fact_proposals: a candidate value for one field of one subject. A draft
-- is not a fact. Values never change after creation; only the status does.
------------------------------------------------------------------------------
create table public.fact_proposals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  subject_kind text not null,
  lease_version_id uuid,
  field_key text not null,
  value_type text not null,
  value_json jsonb,
  -- What the source says: found (value + evidence), unclear, not_stated.
  extraction_status text not null,
  note text,
  effective_from date,
  effective_to date,
  status text not null default 'pending',
  actor_kind text not null,
  proposed_by uuid,
  extraction_run_id uuid,
  -- The verified fact this proposal would replace, when one existed.
  expected_current_fact_id uuid,
  -- For an owner's correction: the proposal it corrects.
  corrects_proposal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint fact_proposals_workspace_id_id_key unique (workspace_id, id),
  constraint fact_proposals_scope_id_key unique (workspace_id, property_id, id),
  constraint fact_proposals_lease_fkey foreign key (workspace_id, property_id, lease_version_id)
    references public.lease_versions (workspace_id, property_id, id),
  constraint fact_proposals_run_fkey foreign key (workspace_id, property_id, extraction_run_id)
    references public.extraction_runs (workspace_id, property_id, id),
  constraint fact_proposals_corrects_fkey foreign key (workspace_id, property_id, corrects_proposal_id)
    references public.fact_proposals (workspace_id, property_id, id),
  constraint fact_proposals_subject_check check (subject_kind = 'lease_version' and lease_version_id is not null),
  constraint fact_proposals_field_check check (value_type = private.fact_value_type(subject_kind, field_key)),
  constraint fact_proposals_value_check check (private.fact_value_ok(field_key, value_type, value_json)),
  constraint fact_proposals_found_check check ((extraction_status = 'found') = (value_json is not null)),
  constraint fact_proposals_extraction_status_check check (extraction_status in ('found', 'unclear', 'not_stated')),
  constraint fact_proposals_note_check check (note is null or char_length(note) between 1 and 600),
  constraint fact_proposals_dates_check check (effective_to is null or effective_from is null or effective_to >= effective_from),
  -- pending: awaiting review. agrees: a re-read that matches the current
  -- verified fact (recorded, not a verification). verified / rejected /
  -- confirmed_absent: the owner decided. superseded: a newer proposal for
  -- the same field replaced it before review.
  constraint fact_proposals_status_check check (status in ('pending', 'agrees', 'verified', 'rejected', 'confirmed_absent', 'superseded')),
  constraint fact_proposals_actor_check check ((actor_kind = 'system' and extraction_run_id is not null)
    or (actor_kind = 'user' and proposed_by is not null)),
  constraint fact_proposals_version_check check (version >= 1)
);
create index fact_proposals_subject_idx on public.fact_proposals (lease_version_id, field_key, created_at desc);
create index fact_proposals_pending_idx on public.fact_proposals (workspace_id, property_id) where status = 'pending';
create trigger fact_proposals_prevent_scope_change
  before update on public.fact_proposals
  for each row execute function private.prevent_scope_change();
create trigger fact_proposals_touch
  before update on public.fact_proposals
  for each row execute function private.touch_version();

create function private.fact_proposals_status_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.subject_kind, new.lease_version_id, new.field_key, new.value_type, new.value_json, new.extraction_status,
      new.note, new.effective_from, new.effective_to, new.actor_kind, new.proposed_by, new.extraction_run_id,
      new.expected_current_fact_id, new.corrects_proposal_id)
     is distinct from
     (old.subject_kind, old.lease_version_id, old.field_key, old.value_type, old.value_json, old.extraction_status,
      old.note, old.effective_from, old.effective_to, old.actor_kind, old.proposed_by, old.extraction_run_id,
      old.expected_current_fact_id, old.corrects_proposal_id) then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'proposal', 'table', tg_table_name));
  end if;
  return new;
end;
$$;
revoke all on function private.fact_proposals_status_only() from public, anon, authenticated, service_role;
create trigger fact_proposals_status_only
  before update on public.fact_proposals
  for each row execute function private.fact_proposals_status_only();

create table public.fact_proposal_evidence (
  workspace_id uuid not null,
  property_id uuid not null,
  proposal_id uuid not null,
  evidence_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (proposal_id, evidence_id),
  constraint fact_proposal_evidence_proposal_fkey foreign key (workspace_id, property_id, proposal_id)
    references public.fact_proposals (workspace_id, property_id, id),
  constraint fact_proposal_evidence_evidence_fkey foreign key (workspace_id, property_id, evidence_id)
    references public.evidence (workspace_id, property_id, id)
);
create trigger fact_proposal_evidence_append_only
  before update or delete on public.fact_proposal_evidence
  for each row execute function private.reject_mutation();

------------------------------------------------------------------------------
-- verified_facts: immutable verified revisions. Only the status moves
-- (current -> superseded / retracted), through review commands.
------------------------------------------------------------------------------
create table public.verified_facts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  proposal_id uuid not null,
  subject_kind text not null,
  lease_version_id uuid,
  field_key text not null,
  value_type text not null,
  value_json jsonb not null,
  effective_from date,
  effective_to date,
  verified_by uuid not null,
  verified_at timestamptz not null default now(),
  supersedes_id uuid,
  status text not null default 'current',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint verified_facts_workspace_id_id_key unique (workspace_id, id),
  constraint verified_facts_scope_id_key unique (workspace_id, property_id, id),
  constraint verified_facts_proposal_key unique (proposal_id),
  constraint verified_facts_proposal_fkey foreign key (workspace_id, property_id, proposal_id)
    references public.fact_proposals (workspace_id, property_id, id),
  constraint verified_facts_lease_fkey foreign key (workspace_id, property_id, lease_version_id)
    references public.lease_versions (workspace_id, property_id, id),
  constraint verified_facts_supersedes_fkey foreign key (workspace_id, property_id, supersedes_id)
    references public.verified_facts (workspace_id, property_id, id),
  constraint verified_facts_subject_check check (subject_kind = 'lease_version' and lease_version_id is not null),
  constraint verified_facts_field_check check (value_type = private.fact_value_type(subject_kind, field_key)),
  constraint verified_facts_value_check check (private.fact_value_ok(field_key, value_type, value_json)),
  constraint verified_facts_dates_check check (effective_to is null or effective_from is null or effective_to >= effective_from),
  constraint verified_facts_status_check check (status in ('current', 'superseded', 'retracted')),
  constraint verified_facts_version_check check (version >= 1)
);
-- One current fact per subject and field (lease terms have no sub-periods yet).
create unique index verified_facts_current_key on public.verified_facts (lease_version_id, field_key) where status = 'current';
create trigger verified_facts_prevent_scope_change
  before update on public.verified_facts
  for each row execute function private.prevent_scope_change();
create trigger verified_facts_touch
  before update on public.verified_facts
  for each row execute function private.touch_version();

create function private.verified_facts_status_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.proposal_id, new.subject_kind, new.lease_version_id, new.field_key, new.value_type, new.value_json,
      new.effective_from, new.effective_to, new.verified_by, new.verified_at, new.supersedes_id)
     is distinct from
     (old.proposal_id, old.subject_kind, old.lease_version_id, old.field_key, old.value_type, old.value_json,
      old.effective_from, old.effective_to, old.verified_by, old.verified_at, old.supersedes_id) then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'fact', 'table', tg_table_name));
  end if;
  if old.status <> 'current' then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'status', 'table', tg_table_name));
  end if;
  return new;
end;
$$;
revoke all on function private.verified_facts_status_only() from public, anon, authenticated, service_role;
create trigger verified_facts_status_only
  before update on public.verified_facts
  for each row execute function private.verified_facts_status_only();

create table public.fact_review_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  proposal_id uuid not null,
  decision text not null,
  actor_user_id uuid not null,
  reason text,
  prior_fact_id uuid,
  verified_fact_id uuid,
  occurred_at timestamptz not null default now(),
  constraint fact_review_events_proposal_fkey foreign key (workspace_id, property_id, proposal_id)
    references public.fact_proposals (workspace_id, property_id, id),
  constraint fact_review_events_prior_fkey foreign key (workspace_id, property_id, prior_fact_id)
    references public.verified_facts (workspace_id, property_id, id),
  constraint fact_review_events_fact_fkey foreign key (workspace_id, property_id, verified_fact_id)
    references public.verified_facts (workspace_id, property_id, id),
  constraint fact_review_events_decision_check check (decision in ('verified', 'corrected', 'rejected', 'confirmed_absent')),
  constraint fact_review_events_fact_check check ((decision in ('verified', 'corrected')) = (verified_fact_id is not null)),
  constraint fact_review_events_reason_check check (reason is null or private.is_clean_text(reason, 1, 500))
);
create index fact_review_events_proposal_idx on public.fact_review_events (proposal_id, occurred_at);
create trigger fact_review_events_append_only
  before update or delete on public.fact_review_events
  for each row execute function private.reject_mutation();
create trigger fact_review_events_no_truncate
  before truncate on public.fact_review_events
  for each statement execute function private.reject_mutation();

------------------------------------------------------------------------------
-- Grants and RLS: members read, the command owner writes, nobody else.
------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'documents', 'document_links', 'extraction_runs', 'evidence', 'fact_proposals',
    'fact_proposal_evidence', 'verified_facts', 'fact_review_events', 'lease_sections'
  ] loop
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
revoke all on function private.fact_value_type(text, text) from public, anon, authenticated, service_role;
revoke all on function private.fact_value_ok(text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function private.fact_value_type(text, text) to property_os_command_owner;
grant execute on function private.fact_value_ok(text, text, jsonb) to property_os_command_owner;
grant execute on function private.documents_identity_immutable() to property_os_command_owner;
grant execute on function private.fact_proposals_status_only() to property_os_command_owner;
grant execute on function private.verified_facts_status_only() to property_os_command_owner;
-- finalise checks that the uploaded object exists (name and size only).
grant usage on schema storage to property_os_command_owner;
grant select on table storage.objects to property_os_command_owner;
create policy property_documents_command_owner_select on storage.objects
  for select to property_os_command_owner
  using (bucket_id = 'property-documents');

------------------------------------------------------------------------------
-- Storage: private bucket property-documents. A member may upload only to
-- the key of a document they reserved, while it is pending and for one
-- hour; no overwrite (no update/delete policy). Any member may read a ready
-- document of their workspace (the app hands out short-lived signed URLs).
------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('property-documents', 'property-documents', false, 10485760,
  array['application/pdf', 'text/plain', 'text/markdown'])
on conflict (id) do nothing;

create function private.can_upload_document_object(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.documents d
     where d.object_key = p_name
       and d.ingestion_state = 'pending_upload'
       and d.created_by = private.request_user_id()
       and d.created_at > now() - interval '1 hour'
       and d.workspace_id = any (private.my_workspace_ids()))
$$;

create function private.can_read_document_object(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.documents d
     where d.object_key = p_name
       and d.ingestion_state = 'ready'
       and d.workspace_id = any (private.my_workspace_ids()))
$$;
grant create on schema private to property_os_command_owner;
alter function private.can_upload_document_object(text) owner to property_os_command_owner;
alter function private.can_read_document_object(text) owner to property_os_command_owner;
revoke create on schema private from property_os_command_owner;
revoke all on function private.can_upload_document_object(text) from public, anon, authenticated, service_role;
revoke all on function private.can_read_document_object(text) from public, anon, authenticated, service_role;
grant execute on function private.can_upload_document_object(text) to authenticated;
grant execute on function private.can_read_document_object(text) to authenticated;

create policy property_documents_member_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'property-documents' and private.can_upload_document_object(name));
create policy property_documents_member_select on storage.objects
  for select to authenticated
  using (bucket_id = 'property-documents' and private.can_read_document_object(name));

------------------------------------------------------------------------------
-- Helpers
------------------------------------------------------------------------------
create function private.queue_extraction(p_document public.documents, p_lease_version_id uuid, p_actor uuid, p_correlation_id uuid)
returns public.extraction_runs
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_run public.extraction_runs;
begin
  select * into v_run from public.extraction_runs
   where document_id = p_document.id and extraction_kind = 'lease' and status in ('queued', 'running');
  if found then
    return v_run;
  end if;
  insert into public.extraction_runs (workspace_id, property_id, document_id, lease_version_id, extraction_kind,
    requested_by, updated_by)
  values (p_document.workspace_id, p_document.property_id, p_document.id, p_lease_version_id, 'lease', p_actor, p_actor)
  returning * into v_run;
  perform private.record_change(v_run.workspace_id, v_run.property_id,
    case when p_actor is null then 'system' else 'user' end, p_actor,
    'extraction.queued', 'extraction_run', v_run.id, v_run.version, p_correlation_id,
    jsonb_build_object('document_id', p_document.id, 'lease_version_id', p_lease_version_id));
  return v_run;
end;
$$;

-- Loads a proposal for review and authorises the caller (editor and up).
create function private.authorize_proposal(p_proposal_id uuid, p_expected_version integer)
returns public.fact_proposals
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_row public.fact_proposals;
begin
  perform private.require_expected_version(p_expected_version);
  select * into v_row from public.fact_proposals where id = p_proposal_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'fact_proposal'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor');
  select * into v_row from public.fact_proposals where id = p_proposal_id for update;
  if v_row.version <> p_expected_version then
    perform private.raise_version_conflict('fact_proposal', p_proposal_id, v_row.version);
  end if;
  if v_row.status not in ('pending', 'agrees') then
    perform private.raise_error(409, 'already_reviewed', jsonb_build_object('status', v_row.status));
  end if;
  return v_row;
end;
$$;

-- Creates the verified revision for a proposal, superseding the current fact
-- for the same subject and field. Returns the new fact.
create function private.verify_proposal(p_proposal public.fact_proposals, p_actor uuid, p_correlation_id uuid)
returns public.verified_facts
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_prior public.verified_facts;
  v_fact public.verified_facts;
begin
  if p_proposal.value_json is null then
    perform private.raise_error(422, 'value_required', jsonb_build_object('field', 'value'));
  end if;
  if not exists (select 1 from public.fact_proposal_evidence e where e.proposal_id = p_proposal.id) then
    perform private.raise_error(422, 'evidence_required', jsonb_build_object('field', 'evidence'));
  end if;
  select * into v_prior from public.verified_facts
   where lease_version_id = p_proposal.lease_version_id and field_key = p_proposal.field_key and status = 'current'
   for update;
  if v_prior.id is not null then
    update public.verified_facts set status = 'superseded', updated_by = p_actor where id = v_prior.id;
  end if;
  insert into public.verified_facts (workspace_id, property_id, proposal_id, subject_kind, lease_version_id, field_key,
    value_type, value_json, effective_from, effective_to, verified_by, supersedes_id, updated_by)
  values (p_proposal.workspace_id, p_proposal.property_id, p_proposal.id, p_proposal.subject_kind, p_proposal.lease_version_id,
    p_proposal.field_key, p_proposal.value_type, p_proposal.value_json, p_proposal.effective_from, p_proposal.effective_to,
    p_actor, v_prior.id, p_actor)
  returning * into v_fact;
  -- Other open proposals for the same field are settled by this decision.
  update public.fact_proposals set status = 'superseded', updated_by = p_actor
   where lease_version_id = p_proposal.lease_version_id and field_key = p_proposal.field_key
     and id <> p_proposal.id and status in ('pending', 'agrees');
  -- References only: no values in audit or events.
  perform private.record_change(v_fact.workspace_id, v_fact.property_id, 'user', p_actor,
    'fact.verified', 'verified_fact', v_fact.id, v_fact.version, p_correlation_id,
    jsonb_build_object('subject_kind', v_fact.subject_kind, 'lease_version_id', v_fact.lease_version_id,
      'field_key', v_fact.field_key, 'proposal_id', p_proposal.id, 'supersedes_id', v_prior.id));
  return v_fact;
end;
$$;

------------------------------------------------------------------------------
-- Member commands
------------------------------------------------------------------------------
-- Step 1: reserve a document (and, for a lease, its lease version). Returns
-- the key to upload to, or the existing ready document with the same bytes.
create function private.cmd_reserve_lease_document(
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
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'editor');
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

-- Step 2 (after the upload): the object must exist at the reserved key with
-- the declared size. Records the lease version and queues verification and
-- extraction. Verification of the bytes happens in the worker.
create function private.cmd_finalize_lease_document(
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
  select (o.metadata ->> 'size')::bigint into v_size from storage.objects o
   where o.bucket_id = 'property-documents' and o.name = v_doc.object_key;
  if v_size is null then
    perform private.raise_error(409, 'upload_missing');
  end if;
  if v_size <> v_doc.byte_size then
    perform private.raise_error(422, 'upload_size_mismatch');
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

-- Reads a ready lease document again (after a failure or a better extractor).
create function private.cmd_request_lease_extraction(p_document_id uuid, p_correlation_id uuid)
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
  select * into v_lease from public.lease_versions where source_document_id = v_doc.id and status <> 'superseded';
  if v_lease.id is null then
    perform private.raise_error(409, 'lease_superseded');
  end if;
  return private.queue_extraction(v_doc, v_lease.id, v_actor, p_correlation_id);
end;
$$;

-- The owner's decision on one proposal:
--   verify            confirm the value shown (needs evidence);
--   correct           record the owner's own value, citing the same evidence,
--                     and verify it (a new proposal; the original is kept);
--   reject            the value is wrong and the owner gives none;
--   confirm_absent    the lease really does not state it.
create function private.cmd_review_fact_proposal(
  p_proposal_id uuid,
  p_expected_version integer,
  p_decision text,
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
  v_proposal public.fact_proposals;
  v_correction public.fact_proposals;
  v_prior uuid;
  v_fact public.verified_facts;
  v_decision text;
  v_state text; v_constraint text; v_column text;
begin
  v_proposal := private.authorize_proposal(p_proposal_id, p_expected_version);
  if p_decision is null or p_decision not in ('verify', 'correct', 'reject', 'confirm_absent') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'decision'));
  end if;
  if p_reason is not null and not private.is_clean_text(p_reason, 1, 500) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'reason'));
  end if;
  select id into v_prior from public.verified_facts
   where lease_version_id = v_proposal.lease_version_id and field_key = v_proposal.field_key and status = 'current';

  if p_decision = 'verify' then
    v_fact := private.verify_proposal(v_proposal, v_actor, p_correlation_id);
    update public.fact_proposals set status = 'verified', updated_by = v_actor where id = v_proposal.id
    returning * into v_proposal;
    v_decision := 'verified';

  elsif p_decision = 'correct' then
    if p_value is null or p_value = 'null'::jsonb
       or not private.fact_value_ok(v_proposal.field_key, v_proposal.value_type, p_value) then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'value'));
    end if;
    begin
      insert into public.fact_proposals (workspace_id, property_id, subject_kind, lease_version_id, field_key, value_type,
        value_json, extraction_status, note, status, actor_kind, proposed_by, expected_current_fact_id,
        corrects_proposal_id, updated_by)
      values (v_proposal.workspace_id, v_proposal.property_id, v_proposal.subject_kind, v_proposal.lease_version_id,
        v_proposal.field_key, v_proposal.value_type, p_value, 'found', null, 'pending', 'user', v_actor, v_prior,
        v_proposal.id, v_actor)
      returning * into v_correction;
      insert into public.fact_proposal_evidence (workspace_id, property_id, proposal_id, evidence_id)
      select v_correction.workspace_id, v_correction.property_id, v_correction.id, e.evidence_id
        from public.fact_proposal_evidence e where e.proposal_id = v_proposal.id;
    exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.raise_constraint_error(v_state, v_constraint, v_column);
    end;
    v_fact := private.verify_proposal(v_correction, v_actor, p_correlation_id);
    update public.fact_proposals set status = 'verified', updated_by = v_actor where id = v_correction.id;
    update public.fact_proposals set status = 'rejected', updated_by = v_actor where id = v_proposal.id
    returning * into v_proposal;
    v_decision := 'corrected';

  elsif p_decision = 'reject' then
    update public.fact_proposals set status = 'rejected', updated_by = v_actor where id = v_proposal.id
    returning * into v_proposal;
    v_decision := 'rejected';

  else
    if v_proposal.extraction_status = 'found' then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'decision'));
    end if;
    update public.fact_proposals set status = 'confirmed_absent', updated_by = v_actor where id = v_proposal.id
    returning * into v_proposal;
    v_decision := 'confirmed_absent';
  end if;

  insert into public.fact_review_events (workspace_id, property_id, proposal_id, decision, actor_user_id, reason,
    prior_fact_id, verified_fact_id)
  values (v_proposal.workspace_id, v_proposal.property_id, v_proposal.id, v_decision, v_actor, p_reason, v_prior, v_fact.id);
  perform private.record_change(v_proposal.workspace_id, v_proposal.property_id, 'user', v_actor,
    'fact_proposal.reviewed', 'fact_proposal', v_proposal.id, v_proposal.version, p_correlation_id,
    jsonb_build_object('field_key', v_proposal.field_key, 'decision', v_decision, 'verified_fact_id', v_fact.id));
  return jsonb_build_object('proposal', to_jsonb(v_proposal), 'fact', to_jsonb(v_fact));
end;
$$;

-- The owner's verdict on lease rules (member twin of agent_review_lease_rules).
create function private.cmd_review_lease_rules(
  p_rule_set_id uuid,
  p_rule_keys text[],
  p_status text,
  p_correlation_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_set public.lease_rule_sets;
  v_count integer;
begin
  select * into v_set from public.lease_rule_sets where id = p_rule_set_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_rule_set'));
  end if;
  perform private.authorize_property(v_set.property_id, 'editor');
  if p_status is null or p_status not in ('proposed', 'verified', 'rejected') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'verification_status'));
  end if;
  if p_rule_keys is null or cardinality(p_rule_keys) = 0 or cardinality(p_rule_keys) > 500 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'rule_keys'));
  end if;
  if exists (select 1 from unnest(p_rule_keys) k
              where not exists (select 1 from public.lease_rules r where r.rule_set_id = p_rule_set_id and r.rule_key = k)) then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'rule_keys'));
  end if;
  with changed as (
    update public.lease_rules
       set verification_status = p_status,
           reviewed_at = case when p_status = 'proposed' then null else now() end,
           reviewed_by_label = case when p_status = 'proposed' then null else v_actor::text end,
           updated_by = v_actor
     where rule_set_id = p_rule_set_id and rule_key = any (p_rule_keys) and verification_status <> p_status
    returning 1)
  select count(*) into v_count from changed;
  if v_count > 0 then
    perform private.record_change(v_set.workspace_id, v_set.property_id, 'user', v_actor,
      'lease_rules.reviewed', 'lease_rule_set', v_set.id, null, p_correlation_id,
      jsonb_build_object('status', p_status, 'rules', v_count));
  end if;
  return v_count;
end;
$$;

------------------------------------------------------------------------------
-- Agent commands (service_role only): the extraction worker.
------------------------------------------------------------------------------
-- Claims the oldest queued run (or one stuck running for 30 minutes; runs
-- out of attempts fail). Returns the run with its document and lease, or null.
create function private.agent_claim_extraction(p_worker text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.extraction_runs;
  v_doc public.documents;
  v_lease public.lease_versions;
  v_property public.properties;
  v_failed public.extraction_runs;
begin
  perform private.require_agent_operation();
  for v_failed in
    update public.extraction_runs set status = 'failed', finished_at = now(), error_code = 'too_many_attempts'
     where status = 'running' and started_at < now() - interval '30 minutes' and attempts >= 3
    returning *
  loop
    perform private.record_change(v_failed.workspace_id, v_failed.property_id, 'system', null,
      'extraction.failed', 'extraction_run', v_failed.id, v_failed.version, null,
      jsonb_build_object('error_code', 'too_many_attempts'));
  end loop;
  select * into v_run from public.extraction_runs
   where status = 'queued' or (status = 'running' and started_at < now() - interval '30 minutes')
   order by requested_at limit 1
   for update skip locked;
  if not found then
    return null;
  end if;
  update public.extraction_runs
     set status = 'running', started_at = now(), attempts = attempts + 1,
         worker = left(btrim(coalesce(nullif(p_worker, ''), 'worker')), 80)
   where id = v_run.id returning * into v_run;
  select * into v_doc from public.documents where id = v_run.document_id;
  select * into v_lease from public.lease_versions where id = v_run.lease_version_id;
  select * into v_property from public.properties where id = v_run.property_id;
  perform private.record_change(v_run.workspace_id, v_run.property_id, 'system', null,
    'extraction.started', 'extraction_run', v_run.id, v_run.version, null, jsonb_build_object('attempt', v_run.attempts));
  return jsonb_build_object('run', to_jsonb(v_run), 'document', to_jsonb(v_doc), 'lease_version', to_jsonb(v_lease),
    'property', jsonb_build_object('id', v_property.id, 'currency', v_property.currency, 'status', v_property.status));
end;
$$;

-- The worker's verdict on the stored bytes (size, type, SHA-256 checked
-- server-side). ready, or rejected with a reason. Idempotent.
create function private.agent_verify_document(p_document_id uuid, p_ok boolean, p_rejection_code text)
returns public.documents
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents;
begin
  perform private.require_agent_operation();
  select * into v_doc from public.documents where id = p_document_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'document'));
  end if;
  if v_doc.ingestion_state = 'ready' and p_ok then
    return v_doc;
  end if;
  if v_doc.ingestion_state <> 'verifying' then
    perform private.raise_error(409, 'document_not_verifying', jsonb_build_object('state', v_doc.ingestion_state));
  end if;
  if not p_ok and (p_rejection_code is null or p_rejection_code !~ '^[a-z][a-z_]{0,59}$') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'rejection_code'));
  end if;
  update public.documents
     set ingestion_state = case when p_ok then 'ready' else 'rejected' end,
         rejection_code = case when p_ok then null else p_rejection_code end,
         verified_at = case when p_ok then now() else null end
   where id = v_doc.id returning * into v_doc;
  perform private.record_change(v_doc.workspace_id, v_doc.property_id, 'system', null,
    case when p_ok then 'document.ready' else 'document.rejected' end, 'document', v_doc.id, v_doc.version, null,
    jsonb_build_object('rejection_code', v_doc.rejection_code, 'scan_status', v_doc.scan_status));
  return v_doc;
end;
$$;

-- Saves a finished lease run: evidence rows, one proposal per term
-- (leaseTermsV1.terms) linked to its evidence, and the rule set id.
-- A term matching the current verified fact is recorded as 'agrees'; a
-- differing one stays 'pending' naming the current fact; older pending
-- proposals for the same field are superseded.
create function private.agent_finish_lease_extraction(
  p_run_id uuid, p_rule_set_id uuid, p_extracted_by jsonb, p_terms jsonb, p_sections jsonb, p_warnings jsonb)
returns public.extraction_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.extraction_runs;
  v_doc public.documents;
  v_term jsonb;
  v_ev jsonb;
  v_value jsonb;
  v_fact public.verified_facts;
  v_proposal public.fact_proposals;
  v_evidence_id uuid;
  v_page text;
  v_version text := left(coalesce(p_extracted_by ->> 'agentId', 'extractor') || '@' || coalesce(p_extracted_by ->> 'agentVersion', '0'), 60);
  v_state text; v_constraint text; v_column text;
begin
  perform private.require_agent_operation();
  select * into v_run from public.extraction_runs where id = p_run_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'extraction_run'));
  end if;
  if v_run.status <> 'running' then
    perform private.raise_error(409, 'run_not_running', jsonb_build_object('status', v_run.status));
  end if;
  select * into v_doc from public.documents where id = v_run.document_id;
  if v_doc.ingestion_state <> 'ready' then
    perform private.raise_error(409, 'document_not_ready');
  end if;
  if jsonb_typeof(p_terms) <> 'array' or jsonb_array_length(p_terms) > 50 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'terms'));
  end if;
  if jsonb_typeof(coalesce(p_sections, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_sections, '[]'::jsonb)) > 400 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'sections'));
  end if;

  begin
    insert into public.lease_sections (workspace_id, property_id, lease_version_id, document_id, extraction_run_id,
      section_key, clause, heading, topics, body, locators, source_hash)
    select v_run.workspace_id, v_run.property_id, v_run.lease_version_id, v_doc.id, v_run.id,
      x ->> 'key', x ->> 'clause', x ->> 'heading',
      array(select jsonb_array_elements_text(x -> 'topics')), x ->> 'text',
      array(select jsonb_array_elements_text(x -> 'locators')), v_doc.sha256
      from jsonb_array_elements(coalesce(p_sections, '[]'::jsonb)) x;
    for v_term in select * from jsonb_array_elements(p_terms) loop
      v_value := case when v_term -> 'value' = 'null'::jsonb then null else v_term -> 'value' end;
      select * into v_fact from public.verified_facts
       where lease_version_id = v_run.lease_version_id and field_key = v_term ->> 'key' and status = 'current';
      update public.fact_proposals set status = 'superseded'
       where lease_version_id = v_run.lease_version_id and field_key = v_term ->> 'key' and status in ('pending', 'agrees');
      insert into public.fact_proposals (workspace_id, property_id, subject_kind, lease_version_id, field_key, value_type,
        value_json, extraction_status, note, status, actor_kind, extraction_run_id, expected_current_fact_id)
      values (v_run.workspace_id, v_run.property_id, 'lease_version', v_run.lease_version_id, v_term ->> 'key',
        private.fact_value_type('lease_version', v_term ->> 'key'), v_value, v_term ->> 'status',
        left(nullif(v_term ->> 'note', ''), 600),
        case when v_fact.id is not null and v_fact.value_json = v_value then 'agrees' else 'pending' end,
        'system', v_run.id, v_fact.id)
      returning * into v_proposal;
      for v_ev in select * from jsonb_array_elements(coalesce(v_term -> 'evidence', '[]'::jsonb)) loop
        v_page := substring(v_ev ->> 'locator' from '^pp?\. ([0-9]+)');
        insert into public.evidence (workspace_id, property_id, document_id, locator_kind, page_number, page_end,
          text_start, text_end, excerpt, source_hash, extraction_run_id, extraction_version)
        values (v_run.workspace_id, v_run.property_id, v_doc.id,
          case when v_page is not null then 'page' else 'text_offset' end,
          v_page::integer,
          nullif(substring(v_ev ->> 'locator' from '^pp\. [0-9]+-([0-9]+)'), '')::integer,
          case when v_page is null then coalesce(substring(v_ev ->> 'locator' from '^chars ([0-9]+)')::integer, 0) end,
          case when v_page is null then coalesce(substring(v_ev ->> 'locator' from '^chars [0-9]+-([0-9]+)')::integer,
            coalesce(substring(v_ev ->> 'locator' from '^chars ([0-9]+)')::integer, 0)) end,
          left(v_ev ->> 'excerpt', 2000), v_doc.sha256, v_run.id, v_version)
        returning id into v_evidence_id;
        insert into public.fact_proposal_evidence (workspace_id, property_id, proposal_id, evidence_id)
        values (v_run.workspace_id, v_run.property_id, v_proposal.id, v_evidence_id);
      end loop;
    end loop;
    update public.extraction_runs
       set status = 'succeeded', finished_at = now(), rule_set_id = p_rule_set_id,
           extractor_id = p_extracted_by ->> 'agentId', extractor_version = p_extracted_by ->> 'agentVersion',
           model = p_extracted_by ->> 'model', warnings = coalesce(p_warnings, '[]'::jsonb)
     where id = v_run.id returning * into v_run;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_run.workspace_id, v_run.property_id, 'system', null,
    'extraction.succeeded', 'extraction_run', v_run.id, v_run.version, null,
    jsonb_build_object('document_id', v_doc.id, 'lease_version_id', v_run.lease_version_id, 'rule_set_id', p_rule_set_id,
      'terms', jsonb_array_length(p_terms), 'sections', jsonb_array_length(coalesce(p_sections, '[]'::jsonb)), 'warnings', jsonb_array_length(v_run.warnings)));
  return v_run;
end;
$$;

create function private.agent_fail_extraction(p_run_id uuid, p_error_code text)
returns public.extraction_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.extraction_runs;
begin
  perform private.require_agent_operation();
  if p_error_code is null or p_error_code !~ '^[a-z][a-z_]{0,59}$' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'error_code'));
  end if;
  update public.extraction_runs set status = 'failed', finished_at = now(), error_code = p_error_code
   where id = p_run_id and status = 'running' returning * into v_run;
  if not found then
    perform private.raise_error(409, 'run_not_running');
  end if;
  perform private.record_change(v_run.workspace_id, v_run.property_id, 'system', null,
    'extraction.failed', 'extraction_run', v_run.id, v_run.version, null, jsonb_build_object('error_code', p_error_code));
  return v_run;
end;
$$;

-- The live lease's terms for agents: verified facts first, then what is
-- still waiting for review. Agents act only on 'verified'.
create function private.agent_lease_terms(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease public.lease_versions;
begin
  perform private.agent_property(p_property_id);
  select * into v_lease from public.lease_versions
   where property_id = p_property_id and status <> 'superseded' order by created_at desc limit 1;
  if v_lease.id is null then return null; end if;
  return jsonb_build_object(
    'propertyId', p_property_id,
    'leaseVersionId', v_lease.id,
    'verified', coalesce((select jsonb_object_agg(f.field_key, f.value_json)
       from public.verified_facts f where f.lease_version_id = v_lease.id and f.status = 'current'), '{}'::jsonb),
    'pendingReview', coalesce((select jsonb_agg(distinct p.field_key)
       from public.fact_proposals p where p.lease_version_id = v_lease.id and p.status = 'pending'), '[]'::jsonb));
end;
$$;

-- The live lease's sections from its newest successful run, optionally only
-- those tagged with one topic, in lease order. Null if there are none.
create function private.agent_lease_sections(p_property_id uuid, p_topic text)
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
  select * into v_lease from public.lease_versions
   where property_id = p_property_id and status <> 'superseded' order by created_at desc limit 1;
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

------------------------------------------------------------------------------
-- Ownership and grants
------------------------------------------------------------------------------
grant create on schema private to property_os_command_owner;
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.queue_extraction(public.documents, uuid, uuid, uuid)',
    'private.authorize_proposal(uuid, integer)',
    'private.verify_proposal(public.fact_proposals, uuid, uuid)',
    'private.cmd_reserve_lease_document(uuid, text, text, bigint, text, text, uuid)',
    'private.cmd_finalize_lease_document(uuid, text, text, uuid)',
    'private.cmd_request_lease_extraction(uuid, uuid)',
    'private.cmd_review_fact_proposal(uuid, integer, text, jsonb, text, uuid)',
    'private.cmd_review_lease_rules(uuid, text[], text, uuid)',
    'private.agent_claim_extraction(text)',
    'private.agent_verify_document(uuid, boolean, text)',
    'private.agent_finish_lease_extraction(uuid, uuid, jsonb, jsonb, jsonb, jsonb)',
    'private.agent_fail_extraction(uuid, text)',
    'private.agent_lease_terms(uuid)',
    'private.agent_lease_sections(uuid, text)'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end
$$;
revoke create on schema private from property_os_command_owner;

do $$
declare
  f text;
begin
  foreach f in array array[
    'private.cmd_reserve_lease_document(uuid, text, text, bigint, text, text, uuid)',
    'private.cmd_finalize_lease_document(uuid, text, text, uuid)',
    'private.cmd_request_lease_extraction(uuid, uuid)',
    'private.cmd_review_fact_proposal(uuid, integer, text, jsonb, text, uuid)',
    'private.cmd_review_lease_rules(uuid, text[], text, uuid)'
  ] loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'private.agent_claim_extraction(text)',
    'private.agent_verify_document(uuid, boolean, text)',
    'private.agent_finish_lease_extraction(uuid, uuid, jsonb, jsonb, jsonb, jsonb)',
    'private.agent_fail_extraction(uuid, text)',
    'private.agent_lease_terms(uuid)',
    'private.agent_lease_sections(uuid, text)'
  ] loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;

-- Public wrappers (the Data API surface).
create function public.reserve_lease_document(
  p_property_id uuid, p_original_name text, p_media_type text, p_byte_size bigint, p_sha256 text, p_tenancy_label text,
  p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_reserve_lease_document(p_property_id, p_original_name, p_media_type, p_byte_size, p_sha256, p_tenancy_label, p_correlation_id) $$;
create function public.finalize_lease_document(p_document_id uuid, p_tenancy_label text, p_title text default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_finalize_lease_document(p_document_id, p_tenancy_label, p_title, p_correlation_id) $$;
create function public.request_lease_extraction(p_document_id uuid, p_correlation_id uuid default null)
returns public.extraction_runs language sql security invoker set search_path = ''
as $$ select * from private.cmd_request_lease_extraction(p_document_id, p_correlation_id) $$;
create function public.review_fact_proposal(p_proposal_id uuid, p_expected_version integer, p_decision text,
  p_value jsonb default null, p_reason text default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_review_fact_proposal(p_proposal_id, p_expected_version, p_decision, p_value, p_reason, p_correlation_id) $$;
create function public.review_lease_rules(p_rule_set_id uuid, p_rule_keys text[], p_status text, p_correlation_id uuid default null)
returns integer language sql security invoker set search_path = ''
as $$ select private.cmd_review_lease_rules(p_rule_set_id, p_rule_keys, p_status, p_correlation_id) $$;

create function public.agent_claim_extraction(p_worker text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_claim_extraction(p_worker) $$;
create function public.agent_verify_document(p_document_id uuid, p_ok boolean, p_rejection_code text default null)
returns public.documents language sql security invoker set search_path = ''
as $$ select * from private.agent_verify_document(p_document_id, p_ok, p_rejection_code) $$;
create function public.agent_finish_lease_extraction(p_run_id uuid, p_rule_set_id uuid, p_extracted_by jsonb, p_terms jsonb,
  p_sections jsonb default '[]'::jsonb, p_warnings jsonb default '[]'::jsonb)
returns public.extraction_runs language sql security invoker set search_path = ''
as $$ select * from private.agent_finish_lease_extraction(p_run_id, p_rule_set_id, p_extracted_by, p_terms, p_sections, p_warnings) $$;
create function public.agent_lease_sections(p_property_id uuid, p_topic text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_lease_sections(p_property_id, p_topic) $$;
create function public.agent_fail_extraction(p_run_id uuid, p_error_code text)
returns public.extraction_runs language sql security invoker set search_path = ''
as $$ select * from private.agent_fail_extraction(p_run_id, p_error_code) $$;
create function public.agent_lease_terms(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_lease_terms(p_property_id) $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.reserve_lease_document(uuid, text, text, bigint, text, text, uuid)',
    'public.finalize_lease_document(uuid, text, text, uuid)',
    'public.request_lease_extraction(uuid, uuid)',
    'public.review_fact_proposal(uuid, integer, text, jsonb, text, uuid)',
    'public.review_lease_rules(uuid, text[], text, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'public.agent_claim_extraction(text)',
    'public.agent_verify_document(uuid, boolean, text)',
    'public.agent_finish_lease_extraction(uuid, uuid, jsonb, jsonb, jsonb, jsonb)',
    'public.agent_fail_extraction(uuid, text)',
    'public.agent_lease_terms(uuid)',
    'public.agent_lease_sections(uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Readiness probe: must live in the newest migration (see
-- scripts/check-schema-marker.ts). Contract bumped for M3 documents and facts.
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-03.m3-documents-facts')
$$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
