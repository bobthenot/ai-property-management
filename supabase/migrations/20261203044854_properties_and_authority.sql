-- Property OS M1: properties and authority versions (contract §2 P0-A).
--
-- A property is one independently identified managed property. It owns a
-- tree of spaces (ADR-0012, proposed). Jurisdiction and currency are fixed at
-- creation; correcting them needs a reviewed process. Creating a property
-- never grants legal or operational authority: version 1 of its authority
-- is a learning-only record with no permitted actions.

------------------------------------------------------------------------------
-- properties
------------------------------------------------------------------------------
create table public.properties (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id),
  label text not null,
  address_line1 text,
  address_line2 text,
  locality text,
  region text,
  postal_code text,
  country_code text,
  jurisdiction_code text not null,
  timezone text not null,
  currency text not null,
  management_mode text not null default 'not_recorded',
  usage_mode text not null default 'learning_only',
  external_actions_enabled boolean not null default false,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint properties_workspace_id_id_key unique (workspace_id, id),
  constraint properties_label_check check (private.is_clean_text(label, 1, 120)),
  constraint properties_address_line1_check check (address_line1 is null or private.is_clean_text(address_line1, 1, 200)),
  constraint properties_address_line2_check check (address_line2 is null or private.is_clean_text(address_line2, 1, 200)),
  constraint properties_locality_check check (locality is null or private.is_clean_text(locality, 1, 120)),
  constraint properties_region_check check (region is null or private.is_clean_text(region, 1, 120)),
  constraint properties_postal_code_check check (postal_code is null or postal_code ~ '^[A-Za-z0-9 -]{2,12}$'),
  constraint properties_country_code_check check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  -- ISO 3166-2 subdivision, e.g. AU-NSW, ES-MD.
  constraint properties_jurisdiction_code_check check (jurisdiction_code ~ '^[A-Z]{2}-[A-Z0-9]{1,3}$'),
  constraint properties_currency_check check (currency ~ '^[A-Z]{3}$'),
  constraint properties_management_mode_check check (management_mode in ('self_managed', 'agency_managed', 'not_recorded')),
  constraint properties_usage_mode_check check (usage_mode in ('learning_only', 'pilot', 'operational')),
  constraint properties_status_check check (status in ('active', 'archived')),
  constraint properties_version_check check (version >= 1),
  -- Release gates (ADR-0013 G). Lifting them needs a reviewed migration.
  constraint properties_release_gate_usage check (usage_mode = 'learning_only'),
  constraint properties_release_gate_external_actions check (external_actions_enabled = false)
);
comment on column public.properties.usage_mode is
  'Release gate: learning_only until production, privacy and legal gates are met.';
comment on column public.properties.external_actions_enabled is
  'Release gate: always false. No messages, dispatch, payments or notices.';

create index properties_workspace_idx on public.properties (workspace_id, status);

create function private.properties_validate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not private.is_iana_timezone(new.timezone) then
    perform private.raise_error(422, 'invalid_timezone', jsonb_build_object('field', 'timezone'));
  end if;
  if tg_op = 'UPDATE' then
    if new.jurisdiction_code is distinct from old.jurisdiction_code then
      perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'jurisdiction_code', 'table', tg_table_name));
    end if;
    if new.currency is distinct from old.currency then
      perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'currency', 'table', tg_table_name));
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.properties_validate() from public, anon, authenticated, service_role;
grant execute on function private.properties_validate() to property_os_command_owner;

create trigger properties_validate
  before insert or update on public.properties
  for each row execute function private.properties_validate();
create trigger properties_prevent_scope_change
  before update on public.properties
  for each row execute function private.prevent_scope_change();

-- Audit events can now reference properties within the same workspace.
alter table public.audit_events
  add constraint audit_events_property_fkey
  foreign key (workspace_id, property_id) references public.properties (workspace_id, id);
alter table private.domain_events
  add constraint domain_events_property_fkey
  foreign key (workspace_id, property_id) references public.properties (workspace_id, id);

------------------------------------------------------------------------------
-- authority_versions (append-only)
------------------------------------------------------------------------------
create table public.authority_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  version_no integer not null,
  mode text not null,
  -- Action kinds this authority would permit. Always empty until the
  -- executor, counsel-approved allowlist and approvals exist.
  permitted_actions text[] not null default '{}'::text[],
  effective_from date not null,
  effective_to date,
  verification_status text not null default 'unverified',
  -- FK to documents is added with the document milestone (M3).
  evidence_document_id uuid,
  supersedes_id uuid,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid,
  constraint authority_versions_workspace_id_id_key unique (workspace_id, id),
  constraint authority_versions_scope_id_key unique (workspace_id, property_id, id),
  constraint authority_versions_version_key unique (workspace_id, property_id, version_no),
  constraint authority_versions_supersedes_key unique (supersedes_id),
  constraint authority_versions_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint authority_versions_supersedes_fkey foreign key (workspace_id, property_id, supersedes_id)
    references public.authority_versions (workspace_id, property_id, id),
  constraint authority_versions_version_no_check check (version_no >= 1),
  constraint authority_versions_mode_check check (mode in ('learning_only', 'self_managed', 'agency_managed')),
  constraint authority_versions_dates_check check (effective_to is null or effective_to >= effective_from),
  constraint authority_versions_verification_check check (verification_status in ('unverified', 'verified', 'rejected')),
  constraint authority_versions_verified_evidence_check check (verification_status <> 'verified' or evidence_document_id is not null),
  constraint authority_versions_supersedes_check check ((version_no = 1) = (supersedes_id is null)),
  constraint authority_versions_note_check check (note is null or private.is_clean_text(note, 1, 500)),
  -- Release gate (ADR-0013 G).
  constraint authority_versions_release_gate check (cardinality(permitted_actions) = 0)
);
comment on table public.authority_versions is
  'Append-only management authority history. The current version is the one no other version supersedes.';

create trigger authority_versions_append_only
  before update or delete on public.authority_versions
  for each row execute function private.reject_mutation();

------------------------------------------------------------------------------
-- Grants and RLS
------------------------------------------------------------------------------
alter table public.properties enable row level security;
alter table public.authority_versions enable row level security;

revoke all on table public.properties from public, anon, authenticated, service_role;
revoke all on table public.authority_versions from public, anon, authenticated, service_role;

grant select on table public.properties to authenticated;
grant select on table public.authority_versions to authenticated;
grant select, insert, update on table public.properties to property_os_command_owner;
grant select, insert on table public.authority_versions to property_os_command_owner;

create policy properties_select_member on public.properties
  for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy authority_versions_select_member on public.authority_versions
  for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));

create policy properties_command_owner on public.properties
  for all to property_os_command_owner using (true) with check (true);
create policy authority_versions_command_owner_read on public.authority_versions
  for select to property_os_command_owner using (true);
create policy authority_versions_command_owner_insert on public.authority_versions
  for insert to property_os_command_owner with check (true);
