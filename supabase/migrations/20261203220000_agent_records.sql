-- Property OS: agent records (channels, conversations, consent, safety,
-- legal, maintenance intake) and the first M2 lease shapes.
--
-- Liam (2026-12-03): "All data should be stored and pulled from supabase."
-- The SMS agent stack (PR #4 and stacked #10-#14) kept messages, consent,
-- sessions, safety incidents, legal cases, maintenance intake and lease rules
-- in memory or in local files. This migration gives each of them a table that
-- follows the M0/M1 conventions (docs/platform/database.md):
--   * every row carries workspace_id and property_id, with composite foreign
--     keys so nothing can point across workspaces or properties;
--   * id, workspace_id, property_id, created_at, created_by are immutable;
--   * mutable rows carry version / updated_at; append-only rows reject
--     UPDATE, DELETE and TRUNCATE;
--   * members read through RLS; nobody writes directly. Writes go through
--     the agent commands in the next migration (service key only), each of
--     which writes audit + domain event + outbox in the same transaction.
--
-- Tenancies and lease versions follow the M2 shapes in
-- infrastructure-contract.md §2 P0-B (tenancies, lease_versions). The lease
-- file itself goes in the private `lease-documents` storage bucket; the full
-- M3 document lifecycle (documents, evidence, fact proposals) is still to
-- come, so lease_versions keeps the file's hash and object key directly and
-- leaves source_document_id for M3. Lease rules are extracted facts with
-- verbatim evidence, "proposed" until the owner verifies them.
--
-- Real lease content and real messages may be stored here only in a
-- workspace declared 'founder_test' (see the classification change below).
-- They never go into git, fixtures or seeds.

------------------------------------------------------------------------------
-- Workspace classification: founder_test
--
-- A workspace may now also be declared 'founder_test': the founders' own
-- test conversations (their own phones) and the one test lease a founder
-- provided. No third-party tenant data. Still a label, not content
-- inspection. Liam (2026-12-03) chose to allow it on the local stack and on
-- hosted staging; applying it to staging waits for Sol's agreement, because
-- it lifts the synthetic-only gate (ADR-0013 G, security-gates.md).
------------------------------------------------------------------------------
alter table public.workspaces drop constraint workspaces_data_classification_gate;
alter table public.workspaces add constraint workspaces_data_classification_gate
  check (data_classification in ('synthetic', 'deidentified', 'founder_test'));
comment on column public.workspaces.data_classification is
  'Declared classification (synthetic, deidentified or founder_test). A label, not content inspection. founder_test: the founders'' own test messages and founder-provided test documents only (Liam, 2026-12-03).';

------------------------------------------------------------------------------
-- Shared trigger: bump version and updated_at on every update.
------------------------------------------------------------------------------
create function private.touch_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.touch_version() from public, anon, authenticated, service_role;

------------------------------------------------------------------------------
-- channel_endpoints: a platform address (an SMS number, an inbox) that
-- belongs to one property. The adapter never picks a workspace from a number
-- alone: an endpoint is registered explicitly, per provider.
------------------------------------------------------------------------------
create table public.channel_endpoints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  channel text not null,
  provider text not null,
  address text not null,
  label text,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint channel_endpoints_workspace_id_id_key unique (workspace_id, id),
  constraint channel_endpoints_scope_id_key unique (workspace_id, property_id, id),
  constraint channel_endpoints_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint channel_endpoints_channel_check check (channel in ('sms', 'email', 'voicemail')),
  constraint channel_endpoints_provider_check check (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  constraint channel_endpoints_address_check check (private.is_clean_text(address, 3, 254)),
  constraint channel_endpoints_label_check check (label is null or private.is_clean_text(label, 1, 120)),
  constraint channel_endpoints_status_check check (status in ('active', 'retired')),
  constraint channel_endpoints_version_check check (version >= 1)
);
create unique index channel_endpoints_active_address_key
  on public.channel_endpoints (provider, channel, address) where status = 'active';
create trigger channel_endpoints_prevent_scope_change
  before update on public.channel_endpoints
  for each row execute function private.prevent_scope_change();
create trigger channel_endpoints_touch
  before update on public.channel_endpoints
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- channel_contacts: an outside address (a phone number) seen or registered
-- for a property, and its role. Contact details live here, not on parties
-- (parties stay display-only, as in M1). party_id links one when known.
------------------------------------------------------------------------------
create table public.channel_contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  channel text not null,
  address text not null,
  role text not null default 'unverified',
  party_id uuid,
  label text,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint channel_contacts_workspace_id_id_key unique (workspace_id, id),
  constraint channel_contacts_scope_id_key unique (workspace_id, property_id, id),
  constraint channel_contacts_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint channel_contacts_party_fkey foreign key (workspace_id, party_id)
    references public.parties (workspace_id, id),
  constraint channel_contacts_channel_check check (channel in ('sms', 'email', 'voicemail')),
  constraint channel_contacts_address_check check (private.is_clean_text(address, 3, 254)),
  -- tenant: verified occupant. unverified: anyone who wrote in.
  -- owner / backup: who alerts go to. urgent_tradie: auto-dispatch target.
  constraint channel_contacts_role_check check (role in ('tenant', 'unverified', 'owner', 'backup', 'urgent_tradie')),
  constraint channel_contacts_label_check check (label is null or private.is_clean_text(label, 1, 120)),
  constraint channel_contacts_status_check check (status in ('active', 'retired')),
  constraint channel_contacts_version_check check (version >= 1)
);
create unique index channel_contacts_active_key
  on public.channel_contacts (workspace_id, property_id, channel, address, role) where status = 'active';
create index channel_contacts_address_idx on public.channel_contacts (property_id, channel, address);
create trigger channel_contacts_prevent_scope_change
  before update on public.channel_contacts
  for each row execute function private.prevent_scope_change();
create trigger channel_contacts_touch
  before update on public.channel_contacts
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- conversations: one open thread per endpoint and outside address. The
-- agents' working state (recent turns, which sub-agent has the thread, each
-- sub-agent's own field) is agent_state, saved with an expected version so
-- two webhook deliveries cannot overwrite each other.
------------------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  endpoint_id uuid not null,
  contact_address text not null,
  channel text not null,
  status text not null default 'open',
  last_responder text,
  agent_state jsonb not null default '{}'::jsonb,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint conversations_workspace_id_id_key unique (workspace_id, id),
  constraint conversations_scope_id_key unique (workspace_id, property_id, id),
  constraint conversations_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint conversations_endpoint_fkey foreign key (workspace_id, property_id, endpoint_id)
    references public.channel_endpoints (workspace_id, property_id, id),
  constraint conversations_channel_check check (channel in ('sms', 'email', 'voicemail')),
  constraint conversations_contact_address_check check (private.is_clean_text(contact_address, 3, 254)),
  constraint conversations_status_check check (status in ('open', 'closed')),
  constraint conversations_closed_check check ((status = 'closed') = (closed_at is not null)),
  constraint conversations_last_responder_check check (last_responder is null or last_responder ~ '^[a-z_]{1,30}$'),
  constraint conversations_agent_state_check check (jsonb_typeof(agent_state) = 'object' and pg_column_size(agent_state) <= 65536),
  constraint conversations_version_check check (version >= 1)
);
create unique index conversations_one_open_key
  on public.conversations (endpoint_id, contact_address) where status = 'open';
create index conversations_property_idx on public.conversations (workspace_id, property_id, updated_at desc);
create trigger conversations_prevent_scope_change
  before update on public.conversations
  for each row execute function private.prevent_scope_change();
create trigger conversations_touch
  before update on public.conversations
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- messages: every inbound and outbound message, append-only. Inbound bodies
-- are stored after redaction (the adapter removes card and bank numbers).
-- The raw provider payload goes to private.message_raw_payloads, which no
-- member can read.
------------------------------------------------------------------------------
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  workspace_id uuid not null,
  property_id uuid not null,
  conversation_id uuid not null,
  direction text not null,
  channel text not null,
  provider text not null,
  -- Inbound: the provider's id. Outbound: null (each part has its own).
  provider_message_id text,
  -- Outbound: the platform's own id (OutboundMessage.id).
  platform_message_id text,
  from_address text not null,
  to_address text not null,
  body text not null,
  media jsonb not null default '[]'::jsonb,
  redacted text[] not null default '{}',
  purpose text,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint messages_seq_key unique (seq),
  constraint messages_workspace_id_id_key unique (workspace_id, id),
  constraint messages_scope_id_key unique (workspace_id, property_id, id),
  constraint messages_conversation_fkey foreign key (workspace_id, property_id, conversation_id)
    references public.conversations (workspace_id, property_id, id),
  constraint messages_direction_check check (direction in ('inbound', 'outbound')),
  constraint messages_channel_check check (channel in ('sms', 'email', 'voicemail')),
  constraint messages_provider_check check (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  constraint messages_provider_message_id_check check (provider_message_id is null or private.is_clean_text(provider_message_id, 1, 200)),
  constraint messages_platform_message_id_check check (platform_message_id is null or private.is_clean_text(platform_message_id, 1, 200)),
  constraint messages_inbound_id_check check (direction <> 'inbound' or provider_message_id is not null),
  constraint messages_outbound_id_check check (direction <> 'outbound' or platform_message_id is not null),
  constraint messages_addresses_check check (char_length(from_address) between 1 and 254 and char_length(to_address) between 1 and 254),
  constraint messages_body_check check (char_length(body) <= 20000),
  constraint messages_media_check check (jsonb_typeof(media) = 'array' and pg_column_size(media) <= 16384),
  constraint messages_purpose_check check (purpose is null or purpose in (
    'reply', 'safety', 'keyword_confirmation', 'one_time_code', 'transactional', 'proactive', 'landlord'))
);
create unique index messages_inbound_provider_key
  on public.messages (provider, provider_message_id) where direction = 'inbound';
create unique index messages_outbound_platform_key
  on public.messages (workspace_id, platform_message_id) where direction = 'outbound';
create index messages_conversation_idx on public.messages (conversation_id, seq);
create trigger messages_append_only
  before update or delete on public.messages
  for each row execute function private.reject_mutation();
create trigger messages_no_truncate
  before truncate on public.messages
  for each statement execute function private.reject_mutation();

create table private.message_raw_payloads (
  message_id uuid primary key references public.messages (id),
  workspace_id uuid not null references public.workspaces (id),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  constraint message_raw_payloads_size_check check (pg_column_size(payload) <= 131072)
);
create trigger message_raw_payloads_append_only
  before update or delete on private.message_raw_payloads
  for each row execute function private.reject_mutation();

-- Webhook retry guard: first sighting of a provider message id wins.
create table private.inbound_receipts (
  provider text not null,
  provider_message_id text not null,
  endpoint_id uuid not null references public.channel_endpoints (id),
  seen_at timestamptz not null default now(),
  primary key (provider, provider_message_id)
);

------------------------------------------------------------------------------
-- message_parts: what an outbound message was actually sent as (SMS
-- segments), with the provider's id and delivery status for each part.
------------------------------------------------------------------------------
create table public.message_parts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  message_id uuid not null,
  part_no integer not null,
  body text not null,
  provider_message_id text,
  send_error text,
  delivery_status text not null default 'unknown',
  delivery_error_code text,
  delivery_updated_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint message_parts_workspace_id_id_key unique (workspace_id, id),
  constraint message_parts_message_fkey foreign key (workspace_id, property_id, message_id)
    references public.messages (workspace_id, property_id, id),
  constraint message_parts_part_key unique (message_id, part_no),
  constraint message_parts_part_no_check check (part_no between 1 and 50),
  constraint message_parts_body_check check (char_length(body) <= 2000),
  constraint message_parts_provider_message_id_check check (provider_message_id is null or private.is_clean_text(provider_message_id, 1, 200)),
  constraint message_parts_send_error_check check (send_error is null or char_length(send_error) <= 500),
  constraint message_parts_delivery_status_check check (delivery_status in ('queued', 'sent', 'delivered', 'failed', 'unknown')),
  constraint message_parts_delivery_error_code_check check (delivery_error_code is null or char_length(delivery_error_code) <= 64),
  constraint message_parts_version_check check (version >= 1)
);
create index message_parts_provider_idx on public.message_parts (provider_message_id) where provider_message_id is not null;
create trigger message_parts_prevent_scope_change
  before update on public.message_parts
  for each row execute function private.prevent_scope_change();
create trigger message_parts_touch
  before update on public.message_parts
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- sms_consent_events: consent per outside address per platform number.
-- Append-only; the latest event decides the status. Proof of consent must
-- outlive the tenancy, so nothing is ever removed.
------------------------------------------------------------------------------
create table public.sms_consent_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  workspace_id uuid not null,
  property_id uuid not null,
  endpoint_id uuid not null,
  contact_address text not null,
  status text not null,
  method text not null,
  source_message_id text,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint sms_consent_events_seq_key unique (seq),
  constraint sms_consent_events_workspace_id_id_key unique (workspace_id, id),
  constraint sms_consent_events_endpoint_fkey foreign key (workspace_id, property_id, endpoint_id)
    references public.channel_endpoints (workspace_id, property_id, id),
  constraint sms_consent_events_address_check check (private.is_clean_text(contact_address, 3, 254)),
  constraint sms_consent_events_status_check check (status in ('opted_in', 'opted_out')),
  constraint sms_consent_events_method_check check (method in ('first_reply', 'keyword', 'landlord_recorded')),
  constraint sms_consent_events_source_check check (source_message_id is null or private.is_clean_text(source_message_id, 1, 200))
);
create index sms_consent_events_lookup_idx on public.sms_consent_events (endpoint_id, contact_address, occurred_at, seq);
create trigger sms_consent_events_append_only
  before update or delete on public.sms_consent_events
  for each row execute function private.reject_mutation();
create trigger sms_consent_events_no_truncate
  before truncate on public.sms_consent_events
  for each statement execute function private.reject_mutation();

------------------------------------------------------------------------------
-- review_flags: things a person should look at (a possible opt-out in other
-- words, a failed delivery, a message from an unknown number).
------------------------------------------------------------------------------
create table public.review_flags (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  endpoint_id uuid not null,
  contact_address text not null,
  reason text not null,
  provider_message_id text,
  status text not null default 'open',
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint review_flags_workspace_id_id_key unique (workspace_id, id),
  constraint review_flags_endpoint_fkey foreign key (workspace_id, property_id, endpoint_id)
    references public.channel_endpoints (workspace_id, property_id, id),
  constraint review_flags_address_check check (char_length(contact_address) between 1 and 254),
  constraint review_flags_reason_check check (private.is_clean_text(reason, 1, 500)),
  constraint review_flags_provider_message_id_check check (provider_message_id is null or private.is_clean_text(provider_message_id, 1, 200)),
  constraint review_flags_status_check check (status in ('open', 'resolved')),
  constraint review_flags_resolved_check check ((status = 'resolved') = (resolved_at is not null)),
  constraint review_flags_version_check check (version >= 1)
);
create index review_flags_open_idx on public.review_flags (workspace_id, property_id, created_at) where status = 'open';
create trigger review_flags_prevent_scope_change
  before update on public.review_flags
  for each row execute function private.prevent_scope_change();
create trigger review_flags_touch
  before update on public.review_flags
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- property_agent_settings: per-property agent settings that were env vars
-- (safety escalation policy, whether auto-dispatch is on). Contacts for
-- alerts are channel_contacts with role owner / backup / urgent_tradie.
------------------------------------------------------------------------------
create table public.property_agent_settings (
  workspace_id uuid not null,
  property_id uuid not null,
  safety_policy jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  primary key (workspace_id, property_id),
  constraint property_agent_settings_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint property_agent_settings_policy_check check (jsonb_typeof(safety_policy) = 'object' and pg_column_size(safety_policy) <= 4096),
  constraint property_agent_settings_version_check check (version >= 1)
);
create trigger property_agent_settings_prevent_scope_change
  before update on public.property_agent_settings
  for each row execute function private.prevent_scope_change();
create trigger property_agent_settings_touch
  before update on public.property_agent_settings
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- safety_incidents (workflow W6): one open incident per outside address.
-- Escalation bookkeeping is typed; every text and alert attempt is an
-- append-only safety_incident_events row.
------------------------------------------------------------------------------
create table public.safety_incidents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  conversation_id uuid,
  contact_address text not null,
  kinds text[] not null default '{}',
  signals text[] not null default '{}',
  status text not null default 'open',
  opened_at timestamptz not null,
  last_tenant_text_at timestamptz not null,
  acknowledged_at timestamptz,
  closed_at timestamptz,
  owner_realerted boolean not null default false,
  backup_alerted boolean not null default false,
  rounds integer not null default 0,
  last_round_at timestamptz,
  dispatched boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint safety_incidents_workspace_id_id_key unique (workspace_id, id),
  constraint safety_incidents_scope_id_key unique (workspace_id, property_id, id),
  constraint safety_incidents_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint safety_incidents_conversation_fkey foreign key (workspace_id, property_id, conversation_id)
    references public.conversations (workspace_id, property_id, id),
  constraint safety_incidents_address_check check (char_length(contact_address) between 1 and 254),
  constraint safety_incidents_kinds_check check (cardinality(kinds) <= 20 and kinds <@ array[
    'self_harm', 'violence', 'violence_or_self_harm', 'fire_or_smoke', 'gas', 'carbon_monoxide',
    'electrical', 'flooding', 'no_heat_in_cold', 'other_danger']::text[]),
  constraint safety_incidents_signals_check check (cardinality(signals) <= 50),
  constraint safety_incidents_status_check check (status in ('open', 'acknowledged', 'closed')),
  constraint safety_incidents_closed_check check ((status = 'closed') = (closed_at is not null)),
  constraint safety_incidents_rounds_check check (rounds between 0 and 1000),
  constraint safety_incidents_version_check check (version >= 1)
);
create unique index safety_incidents_one_open_key
  on public.safety_incidents (workspace_id, property_id, contact_address) where status <> 'closed';
create trigger safety_incidents_prevent_scope_change
  before update on public.safety_incidents
  for each row execute function private.prevent_scope_change();
create trigger safety_incidents_touch
  before update on public.safety_incidents
  for each row execute function private.touch_version();

create table public.safety_incident_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  workspace_id uuid not null,
  property_id uuid not null,
  incident_id uuid not null,
  event_type text not null,
  -- tenant_text: the tenant's words. alert: recipient, event, kind, text,
  -- sent, reason. acknowledged / closed: who and a note.
  payload jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint safety_incident_events_seq_key unique (seq),
  constraint safety_incident_events_incident_fkey foreign key (workspace_id, property_id, incident_id)
    references public.safety_incidents (workspace_id, property_id, id),
  constraint safety_incident_events_type_check check (event_type in ('opened', 'tenant_text', 'alert', 'acknowledged', 'closed', 'dispatch')),
  constraint safety_incident_events_payload_check check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 16384)
);
create index safety_incident_events_incident_idx on public.safety_incident_events (incident_id, seq);
create trigger safety_incident_events_append_only
  before update or delete on public.safety_incident_events
  for each row execute function private.reject_mutation();
create trigger safety_incident_events_no_truncate
  before truncate on public.safety_incident_events
  for each statement execute function private.reject_mutation();

------------------------------------------------------------------------------
-- legal_cases: legal and accommodation contacts. Every case is protected
-- activity (the Compliance agent's retaliation guard reads it). The events
-- are the record; the case row is their projection, kept by the command.
------------------------------------------------------------------------------
create table public.legal_cases (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  conversation_id uuid,
  contact_address text not null,
  categories text[] not null default '{}',
  sensitive boolean not null default false,
  protected_activity boolean not null default true,
  status text not null default 'open',
  opened_at timestamptz not null,
  owner_alerted_at timestamptz,
  owner_acknowledged_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint legal_cases_workspace_id_id_key unique (workspace_id, id),
  constraint legal_cases_scope_id_key unique (workspace_id, property_id, id),
  constraint legal_cases_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint legal_cases_conversation_fkey foreign key (workspace_id, property_id, conversation_id)
    references public.conversations (workspace_id, property_id, id),
  constraint legal_cases_address_check check (char_length(contact_address) between 1 and 254),
  constraint legal_cases_categories_check check (cardinality(categories) <= 20
    and array_to_string(categories, ',') ~ '^([a-z_]{1,40}(,[a-z_]{1,40})*)?$'),
  constraint legal_cases_protected_check check (protected_activity),
  constraint legal_cases_status_check check (status in ('open', 'acknowledged', 'closed')),
  constraint legal_cases_closed_check check ((status = 'closed') = (closed_at is not null)),
  constraint legal_cases_version_check check (version >= 1)
);
create index legal_cases_contact_idx on public.legal_cases (workspace_id, property_id, contact_address, opened_at);
create trigger legal_cases_prevent_scope_change
  before update on public.legal_cases
  for each row execute function private.prevent_scope_change();
create trigger legal_cases_touch
  before update on public.legal_cases
  for each row execute function private.touch_version();

create table public.legal_case_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  workspace_id uuid not null,
  property_id uuid not null,
  case_id uuid not null,
  event_type text not null,
  -- The event as the legal sub-agent wrote it (LegalCaseEvent).
  payload jsonb not null,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint legal_case_events_seq_key unique (seq),
  constraint legal_case_events_case_fkey foreign key (workspace_id, property_id, case_id)
    references public.legal_cases (workspace_id, property_id, id),
  constraint legal_case_events_type_check check (event_type in (
    'opened', 'tenant_message', 'reply_sent', 'related_repair', 'owner_alert', 'owner_acknowledged', 'closed')),
  constraint legal_case_events_payload_check check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 32768)
);
create index legal_case_events_case_idx on public.legal_case_events (case_id, seq);
create trigger legal_case_events_append_only
  before update or delete on public.legal_case_events
  for each row execute function private.reject_mutation();
create trigger legal_case_events_no_truncate
  before truncate on public.legal_case_events
  for each statement execute function private.reject_mutation();

------------------------------------------------------------------------------
-- maintenance_requests: a repair being collected over a conversation, before
-- it becomes a case (P1-A). Code decides completeness and urgency; the
-- typed columns are what the owner sorts by, details holds the rest of
-- MaintenanceIntake (access, pets, times, photos, signals).
------------------------------------------------------------------------------
create table public.maintenance_requests (
  id uuid primary key,
  workspace_id uuid not null,
  property_id uuid not null,
  conversation_id uuid,
  contact_address text not null,
  status text not null default 'collecting',
  proposal_version integer not null default 0,
  category text not null default 'other',
  urgency text not null default 'routine',
  summary text not null default '',
  language text not null default 'en',
  space_ids uuid[] not null default '{}',
  asset_ids uuid[] not null default '{}',
  details jsonb not null default '{}'::jsonb,
  opened_at timestamptz not null,
  logged_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint maintenance_requests_workspace_id_id_key unique (workspace_id, id),
  constraint maintenance_requests_scope_id_key unique (workspace_id, property_id, id),
  constraint maintenance_requests_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint maintenance_requests_conversation_fkey foreign key (workspace_id, property_id, conversation_id)
    references public.conversations (workspace_id, property_id, id),
  constraint maintenance_requests_address_check check (char_length(contact_address) between 1 and 254),
  constraint maintenance_requests_status_check check (status in ('collecting', 'logged', 'expired')),
  constraint maintenance_requests_logged_check check (status <> 'logged' or logged_at is not null),
  constraint maintenance_requests_proposal_version_check check (proposal_version >= 0),
  constraint maintenance_requests_category_check check (category in (
    'appliance', 'plumbing', 'electrical', 'heating_cooling', 'structure', 'pest', 'safety', 'other')),
  constraint maintenance_requests_urgency_check check (urgency in ('routine', 'urgent', 'emergency')),
  constraint maintenance_requests_summary_check check (char_length(summary) <= 2000),
  constraint maintenance_requests_language_check check (language ~ '^[a-z]{2}$'),
  constraint maintenance_requests_details_check check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 16384),
  constraint maintenance_requests_version_check check (version >= 1)
);
create index maintenance_requests_property_idx on public.maintenance_requests (workspace_id, property_id, status, opened_at desc);
create trigger maintenance_requests_prevent_scope_change
  before update on public.maintenance_requests
  for each row execute function private.prevent_scope_change();
create trigger maintenance_requests_touch
  before update on public.maintenance_requests
  for each row execute function private.touch_version();

-- Each maintenanceProposalV1 revision sent for a request, append-only.
create table public.maintenance_proposals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  request_id uuid not null,
  proposal_version integer not null,
  proposal jsonb not null,
  created_at timestamptz not null default now(),
  constraint maintenance_proposals_request_fkey foreign key (workspace_id, property_id, request_id)
    references public.maintenance_requests (workspace_id, property_id, id),
  constraint maintenance_proposals_version_key unique (request_id, proposal_version),
  constraint maintenance_proposals_version_check check (proposal_version >= 1),
  constraint maintenance_proposals_proposal_check check (jsonb_typeof(proposal) = 'object' and pg_column_size(proposal) <= 32768)
);
create trigger maintenance_proposals_append_only
  before update or delete on public.maintenance_proposals
  for each row execute function private.reject_mutation();
create trigger maintenance_proposals_no_truncate
  before truncate on public.maintenance_proposals
  for each statement execute function private.reject_mutation();

------------------------------------------------------------------------------
-- tenancies and lease_versions (M2, contract §2 P0-B). Participants, space
-- rights and occupancy come with the rest of M2.
------------------------------------------------------------------------------
create table public.tenancies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  label text not null,
  status text not null default 'draft',
  start_on date,
  end_on date,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint tenancies_workspace_id_id_key unique (workspace_id, id),
  constraint tenancies_scope_id_key unique (workspace_id, property_id, id),
  constraint tenancies_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint tenancies_label_check check (private.is_clean_text(label, 1, 120)),
  constraint tenancies_status_check check (status in ('draft', 'active', 'ended')),
  constraint tenancies_dates_check check (end_on is null or start_on is null or end_on >= start_on),
  constraint tenancies_version_check check (version >= 1)
);
create trigger tenancies_prevent_scope_change
  before update on public.tenancies
  for each row execute function private.prevent_scope_change();
create trigger tenancies_touch
  before update on public.tenancies
  for each row execute function private.touch_version();

create table public.lease_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid not null,
  version_no integer not null,
  title text not null,
  status text not null default 'proposed',
  effective_from date,
  effective_to date,
  -- The lease file: SHA-256 of its bytes, so a changed file is a new
  -- version, and its key in the private lease-documents bucket.
  source_sha256 text not null,
  source_object_key text,
  source_media_type text,
  source_byte_size bigint,
  -- M3 documents table; null until it exists.
  source_document_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint lease_versions_workspace_id_id_key unique (workspace_id, id),
  constraint lease_versions_scope_id_key unique (workspace_id, property_id, id),
  constraint lease_versions_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint lease_versions_version_key unique (tenancy_id, version_no),
  constraint lease_versions_source_key unique (property_id, source_sha256),
  constraint lease_versions_version_no_check check (version_no >= 1),
  constraint lease_versions_title_check check (private.is_clean_text(title, 1, 200)),
  constraint lease_versions_status_check check (status in ('proposed', 'verified', 'superseded')),
  constraint lease_versions_dates_check check (effective_to is null or effective_from is null or effective_to >= effective_from),
  constraint lease_versions_sha_check check (source_sha256 ~ '^[0-9a-f]{64}$'),
  constraint lease_versions_object_key_check check (source_object_key is null or source_object_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f]{64}(\.[a-z0-9]{1,8})?$'),
  constraint lease_versions_media_type_check check (source_media_type is null or source_media_type ~ '^[a-z]+/[a-z0-9.+-]+$'),
  constraint lease_versions_byte_size_check check (source_byte_size is null or source_byte_size between 1 and 52428800),
  constraint lease_versions_version_check check (version >= 1)
);
-- No two live versions of one tenancy.
create unique index lease_versions_one_live_key
  on public.lease_versions (tenancy_id) where status <> 'superseded';
create trigger lease_versions_prevent_scope_change
  before update on public.lease_versions
  for each row execute function private.prevent_scope_change();
create trigger lease_versions_touch
  before update on public.lease_versions
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- lease_rule_sets / lease_rules: one extraction run over a lease version,
-- and the rules it found (leaseRulesV1). Each rule cites verbatim evidence.
-- Only the owner's review changes a rule, and only its verification status.
------------------------------------------------------------------------------
create table public.lease_rule_sets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  lease_version_id uuid not null,
  extractor_id text not null,
  extractor_version text not null,
  model text not null,
  extracted_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint lease_rule_sets_workspace_id_id_key unique (workspace_id, id),
  constraint lease_rule_sets_scope_id_key unique (workspace_id, property_id, id),
  constraint lease_rule_sets_lease_fkey foreign key (workspace_id, property_id, lease_version_id)
    references public.lease_versions (workspace_id, property_id, id),
  constraint lease_rule_sets_extractor_check check (private.is_clean_text(extractor_id, 1, 60)
    and private.is_clean_text(extractor_version, 1, 40) and private.is_clean_text(model, 1, 80))
);
create index lease_rule_sets_lease_idx on public.lease_rule_sets (lease_version_id, extracted_at desc);
create trigger lease_rule_sets_append_only
  before update or delete on public.lease_rule_sets
  for each row execute function private.reject_mutation();

create table public.lease_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  rule_set_id uuid not null,
  rule_key text not null,
  topic text not null,
  clause text,
  effect text not null,
  statement text not null,
  evidence jsonb not null,
  verification_status text not null default 'proposed',
  reviewed_at timestamptz,
  reviewed_by_label text,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint lease_rules_workspace_id_id_key unique (workspace_id, id),
  constraint lease_rules_set_fkey foreign key (workspace_id, property_id, rule_set_id)
    references public.lease_rule_sets (workspace_id, property_id, id),
  constraint lease_rules_key unique (rule_set_id, rule_key),
  constraint lease_rules_rule_key_check check (rule_key ~ '^R[0-9]{1,4}$'),
  constraint lease_rules_topic_check check (topic in (
    'pets', 'guests_and_occupants', 'subletting_and_assignment', 'alterations_and_decor', 'parking_and_storage',
    'noise_and_conduct', 'smoking', 'rent_and_payments', 'deposit', 'utilities_and_services',
    'repairs_and_maintenance', 'entry_and_access', 'move_out_and_notice', 'insurance_and_liability',
    'shared_spaces', 'other')),
  constraint lease_rules_clause_check check (clause is null or char_length(clause) between 1 and 60),
  constraint lease_rules_effect_check check (effect in ('allowed', 'not_allowed', 'needs_consent', 'required', 'info')),
  constraint lease_rules_statement_check check (char_length(statement) between 1 and 500),
  constraint lease_rules_evidence_check check (jsonb_typeof(evidence) = 'array'
    and jsonb_array_length(evidence) between 1 and 5 and pg_column_size(evidence) <= 16384),
  constraint lease_rules_status_check check (verification_status in ('proposed', 'verified', 'rejected')),
  constraint lease_rules_reviewed_check check ((verification_status = 'proposed') = (reviewed_at is null)),
  constraint lease_rules_reviewer_check check (reviewed_by_label is null or private.is_clean_text(reviewed_by_label, 1, 80)),
  constraint lease_rules_version_check check (version >= 1)
);
create trigger lease_rules_prevent_scope_change
  before update on public.lease_rules
  for each row execute function private.prevent_scope_change();
create trigger lease_rules_touch
  before update on public.lease_rules
  for each row execute function private.touch_version();

-- Only the review fields of a rule may change.
create function private.lease_rules_review_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.rule_set_id, new.rule_key, new.topic, new.clause, new.effect, new.statement, new.evidence)
     is distinct from (old.rule_set_id, old.rule_key, old.topic, old.clause, old.effect, old.statement, old.evidence) then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'rule', 'table', tg_table_name));
  end if;
  return new;
end;
$$;
revoke all on function private.lease_rules_review_only() from public, anon, authenticated, service_role;
create trigger lease_rules_review_only
  before update on public.lease_rules
  for each row execute function private.lease_rules_review_only();

------------------------------------------------------------------------------
-- Private storage bucket for lease files. No storage policies: members and
-- anon cannot list or read it; the agent runtime (service key) can.
------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lease-documents', 'lease-documents', false, 52428800,
  array['application/pdf', 'text/plain', 'text/markdown'])
on conflict (id) do nothing;

------------------------------------------------------------------------------
-- Grants and RLS: members read, the command owner writes, nobody else.
------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'channel_endpoints', 'channel_contacts', 'conversations', 'messages', 'message_parts',
    'sms_consent_events', 'review_flags', 'property_agent_settings', 'safety_incidents',
    'safety_incident_events', 'legal_cases', 'legal_case_events', 'maintenance_requests',
    'maintenance_proposals', 'tenancies', 'lease_versions', 'lease_rule_sets', 'lease_rules'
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

  foreach t in array array['message_raw_payloads', 'inbound_receipts'] loop
    execute format('alter table private.%I enable row level security', t);
    execute format('revoke all on table private.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert on table private.%I to property_os_command_owner', t);
    execute format('create policy %I on private.%I for all to property_os_command_owner using (true) with check (true)',
      t || '_command_owner', t);
  end loop;
end
$$;

grant execute on function private.touch_version() to property_os_command_owner;
grant execute on function private.lease_rules_review_only() to property_os_command_owner;
