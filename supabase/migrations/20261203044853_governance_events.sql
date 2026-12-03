-- Property OS M1 governance: audit events, domain events, outbox, idempotency.
--
-- Contract §2 P0-A and §6; architecture.md §7.
--   * audit_events: append-only, readable by members, never writable by them.
--     Holds references and enumerations only (no free text, documents,
--     contacts or transcripts).
--   * private.domain_events: versioned event envelope (schema v1). Immutable.
--   * private.outbox: one row per (event, enabled consumer), written in the
--     same transaction as the domain change. No external consumer is enabled.
--   * private.command_idempotency: replay protection for retried create
--     commands, bound to workspace, actor, command and request hash.

------------------------------------------------------------------------------
-- audit_events
------------------------------------------------------------------------------
create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  workspace_id uuid not null references public.workspaces (id),
  -- Composite FK to properties is added with the properties table.
  property_id uuid,
  actor_kind text not null,
  actor_user_id uuid,
  event_type text not null,
  entity_type text not null,
  entity_id uuid not null,
  entity_version integer,
  correlation_id uuid not null,
  occurred_at timestamptz not null default now(),
  safe_metadata jsonb not null default '{}'::jsonb,
  constraint audit_events_seq_key unique (seq),
  constraint audit_events_actor_kind_check check (actor_kind in ('user', 'system', 'admin_operation')),
  constraint audit_events_actor_check check (actor_kind <> 'user' or actor_user_id is not null),
  constraint audit_events_event_type_check check (event_type ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$'),
  constraint audit_events_entity_type_check check (entity_type ~ '^[a-z][a-z_]*$'),
  constraint audit_events_metadata_check check (jsonb_typeof(safe_metadata) = 'object' and pg_column_size(safe_metadata) <= 4096)
);
comment on table public.audit_events is
  'Append-only accountable activity. References and enumerations only; no personal or document text.';

create index audit_events_workspace_seq_idx on public.audit_events (workspace_id, seq desc);
create index audit_events_property_seq_idx on public.audit_events (workspace_id, property_id, seq desc) where property_id is not null;
create index audit_events_entity_idx on public.audit_events (entity_type, entity_id);

create trigger audit_events_append_only
  before update or delete on public.audit_events
  for each row execute function private.reject_mutation();
create trigger audit_events_no_truncate
  before truncate on public.audit_events
  for each statement execute function private.reject_mutation();

------------------------------------------------------------------------------
-- private.domain_events (envelope v1)
------------------------------------------------------------------------------
create table private.domain_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  event_type text not null,
  schema_version integer not null default 1,
  workspace_id uuid not null references public.workspaces (id),
  property_id uuid,
  aggregate_type text not null,
  aggregate_id uuid not null,
  aggregate_version integer,
  actor_kind text not null,
  actor_id uuid,
  correlation_id uuid not null,
  causation_id uuid,
  idempotency_key text,
  payload jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  constraint domain_events_seq_key unique (seq),
  -- Dedupe scope: one event per type and idempotency key in a workspace.
  constraint domain_events_dedupe_key unique (workspace_id, event_type, idempotency_key),
  constraint domain_events_schema_version_check check (schema_version >= 1),
  constraint domain_events_actor_kind_check check (actor_kind in ('user', 'system', 'admin_operation')),
  constraint domain_events_event_type_check check (event_type ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$'),
  constraint domain_events_payload_check check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 4096)
);
comment on table private.domain_events is 'Immutable domain event envelopes (schema v1). References only.';

create index domain_events_aggregate_idx on private.domain_events (aggregate_type, aggregate_id, aggregate_version);

create trigger domain_events_append_only
  before update or delete on private.domain_events
  for each row execute function private.reject_mutation();
create trigger domain_events_no_truncate
  before truncate on private.domain_events
  for each statement execute function private.reject_mutation();

------------------------------------------------------------------------------
-- private.event_consumers and private.outbox
------------------------------------------------------------------------------
create table private.event_consumers (
  consumer_key text primary key,
  enabled boolean not null default false,
  -- Null means every event type.
  event_types text[],
  external_effects boolean not null default false,
  description text not null,
  -- Release gate (ADR-0013 G): no consumer with external effects may be
  -- enabled until a reviewed migration and decision record allow it.
  constraint event_consumers_external_gate check (not (enabled and external_effects))
);

insert into private.event_consumers (consumer_key, enabled, event_types, external_effects, description) values
  ('internal.event_log', true, null, false,
   'Internal no-op consumer that exercises the outbox contract. No external effects.'),
  ('integrations.channels', false, null, true,
   'Reserved for communication adapters (PRs #3-6). Disabled until founders approve live channels.');

create table private.outbox (
  id bigint generated always as identity primary key,
  event_id uuid not null references private.domain_events (id),
  consumer_key text not null references private.event_consumers (consumer_key),
  status text not null default 'pending',
  available_at timestamptz not null default now(),
  attempts integer not null default 0,
  lease_until timestamptz,
  leased_by text,
  last_error_code text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint outbox_event_consumer_key unique (event_id, consumer_key),
  constraint outbox_status_check check (status in ('pending', 'leased', 'done', 'dead')),
  constraint outbox_attempts_check check (attempts >= 0),
  constraint outbox_lease_check check (status <> 'leased' or (lease_until is not null and leased_by is not null)),
  constraint outbox_error_code_check check (last_error_code is null or last_error_code ~ '^[a-z0-9_.]{1,64}$')
);
create index outbox_claimable_idx on private.outbox (consumer_key, available_at, id) where status in ('pending', 'leased');

------------------------------------------------------------------------------
-- private.command_idempotency
------------------------------------------------------------------------------
create table private.command_idempotency (
  workspace_id uuid not null references public.workspaces (id),
  actor_user_id uuid not null,
  command text not null,
  idempotency_key text not null,
  request_hash text not null,
  -- Null while the first request is in flight (same transaction).
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (workspace_id, actor_user_id, command, idempotency_key),
  constraint command_idempotency_key_check check (idempotency_key ~ '^[A-Za-z0-9_.:-]{8,128}$')
);

------------------------------------------------------------------------------
-- record_change: the single path for audit + domain event + outbox.
-- Called only from SECURITY DEFINER commands, inside their transaction, so a
-- failed command leaves no orphan audit, event or outbox row.
------------------------------------------------------------------------------
create function private.record_change(
  p_workspace_id uuid,
  p_property_id uuid,
  p_actor_kind text,
  p_actor_user_id uuid,
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_entity_version integer,
  p_correlation_id uuid,
  p_metadata jsonb default '{}'::jsonb,
  p_causation_id uuid default null,
  p_idempotency_key text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id uuid;
  v_correlation uuid := coalesce(p_correlation_id, gen_random_uuid());
begin
  insert into public.audit_events (
    workspace_id, property_id, actor_kind, actor_user_id, event_type,
    entity_type, entity_id, entity_version, correlation_id, safe_metadata
  ) values (
    p_workspace_id, p_property_id, p_actor_kind, p_actor_user_id, p_event_type,
    p_entity_type, p_entity_id, p_entity_version, v_correlation, coalesce(p_metadata, '{}'::jsonb)
  );

  insert into private.domain_events (
    event_type, schema_version, workspace_id, property_id, aggregate_type, aggregate_id,
    aggregate_version, actor_kind, actor_id, correlation_id, causation_id, idempotency_key, payload
  ) values (
    p_event_type, 1, p_workspace_id, p_property_id, p_entity_type, p_entity_id,
    p_entity_version, p_actor_kind, p_actor_user_id, v_correlation, p_causation_id, p_idempotency_key,
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_event_id;

  insert into private.outbox (event_id, consumer_key)
  select v_event_id, c.consumer_key
  from private.event_consumers c
  where c.enabled
    and not c.external_effects
    and (c.event_types is null or p_event_type = any (c.event_types));

  return v_event_id;
end;
$$;

------------------------------------------------------------------------------
-- Idempotency helpers
------------------------------------------------------------------------------
-- Returns the stored response for a replay, null for a first request.
-- Raises 422 when the same key is reused with a different request.
create function private.idempotency_begin(
  p_workspace_id uuid,
  p_actor uuid,
  p_command text,
  p_key text,
  p_request jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := md5(coalesce(p_request, '{}'::jsonb)::text);
  v_existing record;
begin
  if p_key is null then
    return null;
  end if;
  if p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' then
    perform private.raise_error(422, 'invalid_idempotency_key');
  end if;

  insert into private.command_idempotency (workspace_id, actor_user_id, command, idempotency_key, request_hash)
  values (p_workspace_id, p_actor, p_command, p_key, v_hash)
  on conflict do nothing;
  if found then
    return null;
  end if;

  select request_hash, response into v_existing
  from private.command_idempotency
  where workspace_id = p_workspace_id and actor_user_id = p_actor
    and command = p_command and idempotency_key = p_key;

  if v_existing.request_hash <> v_hash then
    perform private.raise_error(422, 'idempotency_key_reused');
  end if;
  if v_existing.response is null then
    perform private.raise_error(409, 'request_in_progress');
  end if;
  return v_existing.response;
end;
$$;

create function private.idempotency_finish(
  p_workspace_id uuid,
  p_actor uuid,
  p_command text,
  p_key text,
  p_response jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.command_idempotency
     set response = p_response
   where workspace_id = p_workspace_id and actor_user_id = p_actor
     and command = p_command and idempotency_key = p_key
$$;

------------------------------------------------------------------------------
-- Outbox worker contract (future worker; no runtime consumes it in M1).
-- Claims with FOR UPDATE SKIP LOCKED; at-least-once delivery; bounded
-- attempts then dead-letter for human inspection.
------------------------------------------------------------------------------
create function private.claim_outbox(
  p_consumer_key text,
  p_worker text,
  p_limit integer default 10,
  p_lease_seconds integer default 60
)
returns setof private.outbox
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_limit not between 1 and 100 or p_lease_seconds not between 5 and 900 then
    perform private.raise_error(422, 'invalid_claim_parameters');
  end if;
  return query
  update private.outbox o
     set status = 'leased',
         lease_until = now() + make_interval(secs => p_lease_seconds),
         leased_by = p_worker,
         attempts = o.attempts + 1
   where o.id in (
     select c.id
     from private.outbox c
     where c.consumer_key = p_consumer_key
       and ((c.status = 'pending' and c.available_at <= now())
         or (c.status = 'leased' and c.lease_until < now()))
     order by c.available_at, c.id
     limit p_limit
     for update skip locked
   )
  returning o.*;
end;
$$;

create function private.complete_outbox(p_outbox_id bigint, p_worker text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.outbox
     set status = 'done', completed_at = now(), lease_until = null
   where id = p_outbox_id and status = 'leased' and leased_by = p_worker;
  return found;
end;
$$;

create function private.fail_outbox(
  p_outbox_id bigint,
  p_worker text,
  p_error_code text,
  p_retry_after_seconds integer default 60,
  p_max_attempts integer default 5
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  update private.outbox
     set status = case when attempts >= p_max_attempts then 'dead' else 'pending' end,
         available_at = now() + make_interval(secs => greatest(p_retry_after_seconds, 1)),
         lease_until = null,
         last_error_code = p_error_code
   where id = p_outbox_id and status = 'leased' and leased_by = p_worker
  returning status into v_status;
  return v_status;
end;
$$;

------------------------------------------------------------------------------
-- Grants and RLS
------------------------------------------------------------------------------
alter table public.audit_events enable row level security;
alter table private.domain_events enable row level security;
alter table private.event_consumers enable row level security;
alter table private.outbox enable row level security;
alter table private.command_idempotency enable row level security;

revoke all on table public.audit_events from public, anon, authenticated, service_role;
revoke all on table private.domain_events from public, anon, authenticated, service_role;
revoke all on table private.event_consumers from public, anon, authenticated, service_role;
revoke all on table private.outbox from public, anon, authenticated, service_role;
revoke all on table private.command_idempotency from public, anon, authenticated, service_role;

grant select on table public.audit_events to authenticated;
grant select, insert on table public.audit_events to property_os_command_owner;
grant select, insert on table private.domain_events to property_os_command_owner;
grant select on table private.event_consumers to property_os_command_owner;
grant select, insert, update on table private.outbox to property_os_command_owner;
grant select, insert, update on table private.command_idempotency to property_os_command_owner;

create policy audit_events_select_member on public.audit_events
  for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy audit_events_command_owner_read on public.audit_events
  for select to property_os_command_owner using (true);
create policy audit_events_command_owner_insert on public.audit_events
  for insert to property_os_command_owner with check (true);

create policy domain_events_command_owner_read on private.domain_events
  for select to property_os_command_owner using (true);
create policy domain_events_command_owner_insert on private.domain_events
  for insert to property_os_command_owner with check (true);
create policy event_consumers_command_owner on private.event_consumers
  for select to property_os_command_owner using (true);
create policy outbox_command_owner on private.outbox
  for all to property_os_command_owner using (true) with check (true);
create policy command_idempotency_command_owner on private.command_idempotency
  for all to property_os_command_owner using (true) with check (true);

grant create on schema private to property_os_command_owner;
alter function private.record_change(uuid, uuid, text, uuid, text, text, uuid, integer, uuid, jsonb, uuid, text) owner to property_os_command_owner;
alter function private.idempotency_begin(uuid, uuid, text, text, jsonb) owner to property_os_command_owner;
alter function private.idempotency_finish(uuid, uuid, text, text, jsonb) owner to property_os_command_owner;
alter function private.claim_outbox(text, text, integer, integer) owner to property_os_command_owner;
alter function private.complete_outbox(bigint, text) owner to property_os_command_owner;
alter function private.fail_outbox(bigint, text, text, integer, integer) owner to property_os_command_owner;
revoke create on schema private from property_os_command_owner;

revoke all on function private.record_change(uuid, uuid, text, uuid, text, text, uuid, integer, uuid, jsonb, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.idempotency_begin(uuid, uuid, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.idempotency_finish(uuid, uuid, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.claim_outbox(text, text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function private.complete_outbox(bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.fail_outbox(bigint, text, text, integer, integer) from public, anon, authenticated, service_role;

grant execute on function private.claim_outbox(text, text, integer, integer) to property_os_worker;
grant execute on function private.complete_outbox(bigint, text) to property_os_worker;
grant execute on function private.fail_outbox(bigint, text, text, integer, integer) to property_os_worker;
