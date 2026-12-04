-- =============================================================================
-- Phase 2: maintenance cases and ONE outbound-action approval lifecycle.
-- Forward-only.
--
-- outbound_actions is the single record of anything that would leave the
-- platform (a contractor dispatch, a message to a contractor or tenant):
--
--   proposed -> awaiting_approval -> approved -> executing -> confirmed
--                       |               |            \-> failed
--                       |               |             \-> unknown -> confirmed | failed
--                       |               +-> revoked | expired
--                       +-> rejected | expired
--
-- The exact payload is stored with its SHA-256; an approval binds to that
-- hash, an actor, a time and an expiry. The executor (agent runtime) must
-- present the same hash to begin, and an action can begin at most once:
-- an interrupted execution becomes "unknown" and is reconciled, never
-- silently retried. Approval is enforced here, in the database, not in a
-- user interface. Live channels stay disabled in code
-- (LIVE_CHANNELS_RELEASED = false); fake providers execute in development.
--
-- Liam's maintenance_dispatches now always start awaiting_owner and move to
-- sent only while their approved action is executing or confirmed.
--
-- maintenance_cases sit above logged maintenance_requests (linked, never
-- copied). Repair status, responsibility, cost (quotes and expenses) and
-- occupant impact are separate; impact is derived from tenancies when read,
-- and occupancy never establishes liability.
-- =============================================================================

grant create on schema private to property_os_command_owner;

------------------------------------------------------------------------------
-- 1. outbound_actions
------------------------------------------------------------------------------
create table public.outbound_actions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  kind text not null,
  subject_kind text not null,
  subject_id uuid not null,
  -- The exact action: channel, recipient reference and text. Immutable.
  payload jsonb not null,
  payload_sha256 text not null,
  summary text not null,
  status text not null default 'awaiting_approval',
  proposed_by_kind text not null,
  proposed_by uuid,
  proposed_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  expires_at timestamptz not null,
  -- The key the executor passes to the provider, so a retried send cannot
  -- produce a second message.
  execution_key uuid not null default gen_random_uuid(),
  execution_started_at timestamptz,
  outcome_at timestamptz,
  provider text,
  provider_ref text,
  delivery_evidence jsonb,
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint outbound_actions_workspace_id_id_key unique (workspace_id, id),
  constraint outbound_actions_scope_id_key unique (workspace_id, property_id, id),
  constraint outbound_actions_execution_key_key unique (execution_key),
  constraint outbound_actions_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint outbound_actions_kind_check check (kind in ('contractor_dispatch', 'contractor_message', 'tenant_message')),
  constraint outbound_actions_subject_check check (subject_kind in ('maintenance_dispatch', 'maintenance_case', 'conversation')),
  constraint outbound_actions_payload_check check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 16384),
  constraint outbound_actions_sha_check check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  constraint outbound_actions_summary_check check (private.is_clean_text(summary, 1, 300)),
  constraint outbound_actions_status_check check (status in ('proposed', 'awaiting_approval', 'approved', 'rejected', 'revoked',
    'expired', 'executing', 'confirmed', 'failed', 'unknown')),
  constraint outbound_actions_proposer_check check ((proposed_by_kind = 'agent' and proposed_by is null)
    or (proposed_by_kind = 'user' and proposed_by is not null)),
  constraint outbound_actions_decided_check check (
    status in ('proposed', 'awaiting_approval', 'expired') or (decided_by is not null and decided_at is not null)),
  constraint outbound_actions_note_check check (decision_note is null or private.is_clean_text(decision_note, 1, 500)),
  constraint outbound_actions_version_check check (version >= 1)
);
create index outbound_actions_open_idx on public.outbound_actions (workspace_id, status) where status in ('awaiting_approval', 'approved', 'executing', 'unknown');
create unique index outbound_actions_one_open_per_subject on public.outbound_actions (subject_kind, subject_id, kind)
  where status in ('proposed', 'awaiting_approval', 'approved', 'executing', 'unknown');

-- Defence in depth: whoever writes, the payload never changes and the status
-- moves only along the lifecycle.
create function private.outbound_actions_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.kind, new.subject_kind, new.subject_id, new.payload, new.payload_sha256, new.proposed_by_kind, new.proposed_by,
      new.proposed_at, new.execution_key, new.workspace_id, new.property_id)
     is distinct from
     (old.kind, old.subject_kind, old.subject_id, old.payload, old.payload_sha256, old.proposed_by_kind, old.proposed_by,
      old.proposed_at, old.execution_key, old.workspace_id, old.property_id) then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'outbound_action'));
  end if;
  if new.status <> old.status and not (
       (old.status = 'proposed' and new.status in ('awaiting_approval', 'expired'))
    or (old.status = 'awaiting_approval' and new.status in ('approved', 'rejected', 'expired'))
    or (old.status = 'approved' and new.status in ('executing', 'revoked', 'expired'))
    or (old.status = 'executing' and new.status in ('confirmed', 'failed', 'unknown'))
    or (old.status = 'unknown' and new.status in ('confirmed', 'failed'))) then
    perform private.raise_error(409, 'invalid_transition', jsonb_build_object('state', old.status, 'field', new.status));
  end if;
  return new;
end;
$$;
create trigger outbound_actions_guard
  before update on public.outbound_actions
  for each row execute function private.outbound_actions_guard();
create trigger outbound_actions_touch
  before update on public.outbound_actions
  for each row execute function private.touch_version();
create trigger outbound_actions_no_delete
  before delete on public.outbound_actions
  for each row execute function private.reject_mutation();

create function private.payload_sha256(p_payload jsonb)
returns text
language sql
immutable
set search_path = ''
as $$ select encode(sha256(convert_to(p_payload::text, 'UTF8')), 'hex') $$;

-- Lazily expires open actions past their expiry (called before decisions).
create function private.expire_outbound_action(p_action public.outbound_actions)
returns public.outbound_actions
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_row public.outbound_actions := p_action;
begin
  if v_row.status in ('proposed', 'awaiting_approval', 'approved') and v_row.expires_at <= now() then
    update public.outbound_actions set status = 'expired' where id = v_row.id returning * into v_row;
    perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
      'action.expired', 'outbound_action', v_row.id, v_row.version, null, jsonb_build_object('kind', v_row.kind));
    if v_row.subject_kind = 'maintenance_dispatch' then
      update public.maintenance_dispatches set status = 'cancelled', deadline_at = null
       where id = v_row.subject_id and status = 'awaiting_owner';
    end if;
  end if;
  return v_row;
end;
$$;

------------------------------------------------------------------------------
-- 2. Member decisions (owner or admin)
------------------------------------------------------------------------------
create function private.cmd_decide_outbound_action(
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
  if p_decision is null or p_decision not in ('approve', 'reject', 'revoke') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'decision'));
  end if;
  if p_expected_version is distinct from v_row.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'outbound_action', 'current_version', v_row.version));
  end if;
  v_row := private.expire_outbound_action(v_row);
  if v_row.status = 'expired' then
    perform private.raise_error(409, 'action_expired');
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

------------------------------------------------------------------------------
-- 3. Agent runtime: propose, begin, finish, reconcile
------------------------------------------------------------------------------
create function private.agent_propose_outbound_action(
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

-- Starts execution. Refused unless approved, unexpired, with the same
-- payload hash. An action begins at most once.
create function private.agent_begin_outbound_action(p_action_id uuid, p_payload_sha256 text, p_provider text)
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
  if v_row.status <> 'approved' then
    perform private.raise_error(409, 'action_not_approved', jsonb_build_object('state', v_row.status));
  end if;
  if p_payload_sha256 is distinct from v_row.payload_sha256 then
    perform private.raise_error(409, 'payload_changed');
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

-- Records the outcome: confirmed (with delivery evidence), failed, or
-- unknown (the provider did not say). Unknown is reconciled later.
create function private.agent_finish_outbound_action(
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
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'action.delivery_updated', 'outbound_action', v_row.id, v_row.version, null,
    jsonb_build_object('kind', v_row.kind, 'outcome', v_row.status));
  return to_jsonb(v_row);
end;
$$;

create function private.agent_approved_outbound_actions(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.decided_at)
                     from public.outbound_actions a
                    where a.property_id = p_property_id and a.status = 'approved' and a.expires_at > now()), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- 4. Dispatches: never sent without an approved, executing action
------------------------------------------------------------------------------
create or replace function private.agent_open_dispatch(p_property_id uuid, p_request_id uuid, p_dispatch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_req public.maintenance_requests;
  v_row public.maintenance_dispatches;
  v_status text := p_dispatch ->> 'status';
  v_state text; v_constraint text; v_column text;
begin
  select * into v_req from public.maintenance_requests where id = p_request_id and property_id = p_property_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_request'));
  end if;
  if v_req.status <> 'logged' then
    perform private.raise_error(409, 'request_not_logged');
  end if;
  -- Phase 2: an attempt starts awaiting the owner. 'sent' happens only
  -- through an approved outbound action (agent_update_dispatch).
  if v_status is null or v_status not in ('awaiting_owner', 'failed') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'status'));
  end if;
  if exists (select 1 from public.maintenance_dispatches where request_id = p_request_id and status in ('awaiting_owner', 'sent')) then
    perform private.raise_error(409, 'dispatch_open');
  end if;
  begin
    insert into public.maintenance_dispatches (workspace_id, property_id, request_id, attempt_no, contact_id, contact_name,
      method, address, status, reply_code, token_hash, deadline_at, sent_at)
    values (v_property.workspace_id, p_property_id, p_request_id, (p_dispatch ->> 'attemptNo')::smallint,
      nullif(p_dispatch ->> 'contactId', '')::uuid, btrim(p_dispatch ->> 'contactName'), p_dispatch ->> 'method',
      btrim(p_dispatch ->> 'address'), v_status, p_dispatch ->> 'replyCode', nullif(p_dispatch ->> 'tokenHash', ''),
      (p_dispatch ->> 'deadlineAt')::timestamptz, null)
    returning * into v_row;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation
                 or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.append_dispatch_event(v_row, 'created', '{}'::jsonb);
  perform private.append_dispatch_event(v_row, case v_status when 'failed' then 'send_failed' else 'approval_requested' end,
    coalesce(p_dispatch -> 'detail', '{}'::jsonb));
  return private.maintenance_dispatch_json(v_row.id);
end;
$$;

create or replace function private.agent_update_dispatch(
  p_dispatch_id uuid, p_expected_version integer, p_status text, p_event text,
  p_detail jsonb default '{}'::jsonb, p_deadline_at timestamptz default null, p_visit jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.maintenance_dispatches;
  v_status text;
begin
  perform private.require_agent_operation();
  select * into v_row from public.maintenance_dispatches where id = p_dispatch_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_dispatch'));
  end if;
  perform private.agent_property(v_row.property_id);
  perform private.require_expected_version(p_expected_version);
  if v_row.version <> p_expected_version then
    perform private.raise_version_conflict('maintenance_dispatch', v_row.id, v_row.version);
  end if;
  v_status := coalesce(p_status, v_row.status);
  if v_status <> v_row.status and not (
       (v_row.status = 'awaiting_owner' and v_status in ('sent', 'owner_declined', 'cancelled', 'failed'))
    or (v_row.status = 'sent' and v_status in ('accepted', 'declined', 'timed_out', 'failed', 'cancelled'))
    or (v_row.status = 'accepted' and v_status in ('scheduled', 'cancelled'))
    or (v_row.status = 'scheduled' and v_status = 'cancelled')) then
    perform private.raise_error(409, 'invalid_transition', jsonb_build_object('from', v_row.status, 'to', v_status));
  end if;
  -- Phase 2: the owner's approval is checked here, not trusted from the caller.
  if v_row.status = 'awaiting_owner' and v_status = 'sent' and not exists (
       select 1 from public.outbound_actions a
        where a.subject_kind = 'maintenance_dispatch' and a.subject_id = v_row.id
          and a.kind = 'contractor_dispatch' and a.status in ('executing', 'confirmed')) then
    perform private.raise_error(409, 'owner_approval_required');
  end if;
  if v_row.status = 'awaiting_owner' and v_status = 'owner_declined' and not exists (
       select 1 from public.outbound_actions a
        where a.subject_kind = 'maintenance_dispatch' and a.subject_id = v_row.id and a.status = 'rejected') then
    perform private.raise_error(409, 'owner_decision_required');
  end if;
  if p_visit is not null and v_status <> 'scheduled' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'visit'));
  end if;
  begin
    update public.maintenance_dispatches
       set status = v_status,
           sent_at = case when v_status = 'sent' and sent_at is null then now() else sent_at end,
           responded_at = case when v_status in ('accepted', 'declined', 'owner_declined') and responded_at is null then now() else responded_at end,
           deadline_at = case when v_status in ('accepted', 'scheduled', 'declined', 'timed_out', 'cancelled', 'owner_declined') and p_deadline_at is null
                              then null else coalesce(p_deadline_at, deadline_at) end,
           visit_start = coalesce((p_visit ->> 'start')::timestamptz, visit_start),
           visit_end = coalesce((p_visit ->> 'end')::timestamptz, visit_end),
           notice_hours = coalesce((p_visit ->> 'noticeHours')::smallint, notice_hours)
     where id = v_row.id
    returning * into v_row;
  exception when check_violation or invalid_text_representation or invalid_datetime_format or numeric_value_out_of_range then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'visit'));
  end;
  if p_event is not null then
    perform private.append_dispatch_event(v_row, p_event, p_detail);
  end if;
  return private.maintenance_dispatch_json(v_row.id);
end;
$$;

------------------------------------------------------------------------------
-- 5. Maintenance cases
------------------------------------------------------------------------------
create table public.maintenance_cases (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  title text not null,
  category text not null,
  urgency text not null,
  space_ids uuid[] not null default '{}',
  location_certainty text not null,
  repair_status text not null default 'reported',
  completed_on date,
  -- Who pays / whose fault: recorded separately from the repair, never
  -- decided by a model, never inferred from occupancy.
  responsibility_status text not null default 'not_assessed',
  responsibility_party text,
  responsibility_note text,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint maintenance_cases_workspace_id_id_key unique (workspace_id, id),
  constraint maintenance_cases_scope_id_key unique (workspace_id, property_id, id),
  constraint maintenance_cases_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint maintenance_cases_title_check check (private.is_clean_text(title, 1, 200)),
  constraint maintenance_cases_category_check check (category in ('appliance', 'plumbing', 'electrical', 'heating_cooling',
    'structure', 'pest', 'safety', 'other')),
  constraint maintenance_cases_urgency_check check (urgency in ('routine', 'urgent', 'emergency')),
  constraint maintenance_cases_location_check check (location_certainty in ('confirmed', 'reported', 'unknown')),
  constraint maintenance_cases_spaces_check check (cardinality(space_ids) <= 20),
  constraint maintenance_cases_status_check check (repair_status in ('reported', 'triaged', 'awaiting_quote', 'awaiting_approval',
    'approved', 'scheduled', 'completed', 'closed', 'cancelled')),
  constraint maintenance_cases_completed_check check ((repair_status in ('completed', 'closed')) <= (completed_on is not null)),
  constraint maintenance_cases_resp_status_check check (responsibility_status in ('not_assessed', 'proposed', 'agreed', 'disputed')),
  constraint maintenance_cases_resp_party_check check (responsibility_party is null
    or responsibility_party in ('landlord', 'tenant', 'shared', 'third_party', 'unknown')),
  constraint maintenance_cases_resp_note_check check (responsibility_note is null or private.is_clean_text(responsibility_note, 1, 500)),
  constraint maintenance_cases_version_check check (version >= 1)
);
create trigger maintenance_cases_prevent_scope_change before update on public.maintenance_cases
  for each row execute function private.prevent_scope_change();
create trigger maintenance_cases_touch before update on public.maintenance_cases
  for each row execute function private.touch_version();

-- Spaces on a case belong to its property.
create function private.maintenance_cases_check_spaces()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from unnest(new.space_ids) s
              where not exists (select 1 from public.spaces sp where sp.id = s and sp.property_id = new.property_id)) then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'space_ids'));
  end if;
  return new;
end;
$$;
create trigger maintenance_cases_check_spaces before insert or update of space_ids on public.maintenance_cases
  for each row execute function private.maintenance_cases_check_spaces();

create table public.case_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  case_id uuid not null,
  maintenance_request_id uuid,
  summary text not null,
  received_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  constraint case_reports_workspace_id_id_key unique (workspace_id, id),
  constraint case_reports_case_fkey foreign key (workspace_id, property_id, case_id)
    references public.maintenance_cases (workspace_id, property_id, id),
  constraint case_reports_request_fkey foreign key (workspace_id, property_id, maintenance_request_id)
    references public.maintenance_requests (workspace_id, property_id, id),
  -- A request (a redelivered event included) is recorded on one case once.
  constraint case_reports_request_key unique (maintenance_request_id),
  constraint case_reports_summary_check check (private.is_clean_text(summary, 1, 500))
);
create trigger case_reports_append_only before update or delete on public.case_reports
  for each row execute function private.reject_mutation();

create table public.case_quotes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  case_id uuid not null,
  contractor_party_id uuid not null,
  amount_minor bigint not null,
  currency text not null,
  scope text not null,
  received_on date not null,
  valid_until date,
  document_id uuid,
  status text not null default 'proposed',
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  expense_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint case_quotes_workspace_id_id_key unique (workspace_id, id),
  constraint case_quotes_scope_id_key unique (workspace_id, property_id, id),
  constraint case_quotes_case_fkey foreign key (workspace_id, property_id, case_id)
    references public.maintenance_cases (workspace_id, property_id, id),
  constraint case_quotes_party_fkey foreign key (workspace_id, contractor_party_id)
    references public.parties (workspace_id, id),
  constraint case_quotes_document_fkey foreign key (workspace_id, property_id, document_id)
    references public.documents (workspace_id, property_id, id),
  constraint case_quotes_expense_fkey foreign key (workspace_id, property_id, expense_id)
    references public.expenses (workspace_id, property_id, id),
  constraint case_quotes_amount_check check (amount_minor between 1 and 100000000000),
  constraint case_quotes_currency_check check (currency ~ '^[A-Z]{3}$'),
  constraint case_quotes_scope_check check (private.is_clean_text(scope, 1, 500)),
  constraint case_quotes_status_check check (status in ('proposed', 'approved', 'declined', 'superseded')),
  constraint case_quotes_decided_check check ((status in ('approved', 'declined')) = (decided_by is not null)),
  constraint case_quotes_note_check check (decision_note is null or private.is_clean_text(decision_note, 1, 500)),
  constraint case_quotes_version_check check (version >= 1)
);
create trigger case_quotes_prevent_scope_change before update on public.case_quotes
  for each row execute function private.prevent_scope_change();
create trigger case_quotes_touch before update on public.case_quotes
  for each row execute function private.touch_version();

alter table public.expenses
  add constraint expenses_case_source_check check (source_kind <> 'maintenance_case' or source_id is not null);

do $$
declare
  t text;
begin
  foreach t in array array['outbound_actions', 'maintenance_cases', 'case_reports', 'case_quotes'] loop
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
-- 6. Case commands
------------------------------------------------------------------------------
create function private.authorize_case(p_case_id uuid, p_min_role text)
returns public.maintenance_cases
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_case public.maintenance_cases;
begin
  select * into v_case from public.maintenance_cases where id = p_case_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_case'));
  end if;
  perform private.authorize_property(v_case.property_id, p_min_role);
  select * into v_case from public.maintenance_cases where id = p_case_id for update;
  return v_case;
end;
$$;

-- Opens a case, from a logged request or the owner's own report. A request
-- already recorded on a case returns that case (redelivery is harmless).
create function private.cmd_open_maintenance_case(
  p_property_id uuid, p_maintenance_request_id uuid, p_title text, p_category text, p_urgency text, p_space_ids uuid[],
  p_summary text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_req public.maintenance_requests;
  v_case public.maintenance_cases;
  v_existing uuid;
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'editor');
  if p_maintenance_request_id is not null then
    select * into v_req from public.maintenance_requests where id = p_maintenance_request_id and property_id = p_property_id for update;
    if not found then
      perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_request'));
    end if;
    if v_req.status <> 'logged' then
      perform private.raise_error(409, 'request_not_logged', jsonb_build_object('state', v_req.status));
    end if;
    select case_id into v_existing from public.case_reports where maintenance_request_id = v_req.id;
    if v_existing is not null then
      select * into v_case from public.maintenance_cases where id = v_existing;
      return jsonb_build_object('case', to_jsonb(v_case), 'already_recorded', true);
    end if;
  end if;
  begin
    insert into public.maintenance_cases (workspace_id, property_id, title, category, urgency, space_ids, location_certainty,
      created_by, updated_by)
    values (v_property.workspace_id, v_property.id,
      left(btrim(coalesce(nullif(p_title, ''), v_req.summary, p_summary)), 200),
      coalesce(p_category, v_req.category, 'other'), coalesce(p_urgency, v_req.urgency, 'routine'),
      coalesce(p_space_ids, v_req.space_ids, '{}'),
      case when cardinality(coalesce(p_space_ids, v_req.space_ids, '{}')) > 0 then 'reported' else 'unknown' end,
      v_actor, v_actor)
    returning * into v_case;
    insert into public.case_reports (workspace_id, property_id, case_id, maintenance_request_id, summary, received_at, created_by)
    values (v_case.workspace_id, v_case.property_id, v_case.id, v_req.id,
      left(btrim(coalesce(v_req.summary, p_summary, v_case.title)), 500), coalesce(v_req.logged_at, now()), v_actor);
  exception when check_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  when unique_violation then
    perform private.raise_error(409, 'request_already_on_case');
  end;
  perform private.record_change(v_case.workspace_id, v_case.property_id, 'user', v_actor,
    'case.opened', 'maintenance_case', v_case.id, v_case.version, p_correlation_id,
    jsonb_build_object('category', v_case.category, 'urgency', v_case.urgency, 'from_request', v_req.id is not null));
  return jsonb_build_object('case', to_jsonb(v_case), 'already_recorded', false);
end;
$$;

create function private.cmd_link_request_to_case(p_case_id uuid, p_maintenance_request_id uuid, p_correlation_id uuid)
returns public.case_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_case public.maintenance_cases := private.authorize_case(p_case_id, 'editor');
  v_req public.maintenance_requests;
  v_report public.case_reports;
begin
  select * into v_req from public.maintenance_requests where id = p_maintenance_request_id and property_id = v_case.property_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_request'));
  end if;
  begin
    insert into public.case_reports (workspace_id, property_id, case_id, maintenance_request_id, summary, received_at, created_by)
    values (v_case.workspace_id, v_case.property_id, v_case.id, v_req.id, left(btrim(v_req.summary), 500),
      coalesce(v_req.logged_at, now()), v_actor)
    returning * into v_report;
  exception when unique_violation then
    perform private.raise_error(409, 'request_already_on_case');
  end;
  perform private.record_change(v_case.workspace_id, v_case.property_id, 'user', v_actor,
    'case.report_linked', 'maintenance_case', v_case.id, v_case.version, p_correlation_id, jsonb_build_object('report_id', v_report.id));
  return v_report;
end;
$$;

create function private.cmd_update_maintenance_case(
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

create function private.cmd_set_case_responsibility(
  p_case_id uuid, p_expected_version integer, p_status text, p_party text, p_note text, p_correlation_id uuid)
returns public.maintenance_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_case public.maintenance_cases := private.authorize_case(p_case_id, 'editor');
  v_state text; v_constraint text; v_column text;
begin
  if p_expected_version is distinct from v_case.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'maintenance_case', 'current_version', v_case.version));
  end if;
  begin
    update public.maintenance_cases
       set responsibility_status = p_status, responsibility_party = case when p_status = 'not_assessed' then null else p_party end,
           responsibility_note = nullif(btrim(p_note), ''), updated_by = v_actor
     where id = v_case.id returning * into v_case;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_case.workspace_id, v_case.property_id, 'user', v_actor,
    'case.responsibility_recorded', 'maintenance_case', v_case.id, v_case.version, p_correlation_id,
    jsonb_build_object('status', v_case.responsibility_status));
  return v_case;
end;
$$;

create function private.cmd_record_case_quote(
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

-- An owner or admin approves spending explicitly. Approving creates the
-- expense as ESTIMATED (paid when the owner records payment) and supersedes
-- the other open quotes. Approval contacts nobody.
create function private.cmd_decide_case_quote(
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

-- An owner asks to contact a contractor about a case. This only PROPOSES the
-- message: it is an outbound action awaiting approval (by an owner or admin,
-- possibly the same person, as a separate explicit step), executed later by
-- the agent runtime through the shared executor.
create function private.cmd_propose_contractor_contact(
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
  if v_method.id is null then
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

------------------------------------------------------------------------------
-- 7. Ownership, grants, wrappers
------------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.outbound_actions_guard()',
    'private.payload_sha256(jsonb)',
    'private.expire_outbound_action(public.outbound_actions)',
    'private.cmd_decide_outbound_action(uuid, integer, text, text, text, uuid)',
    'private.agent_propose_outbound_action(uuid, text, text, uuid, jsonb, text, timestamptz)',
    'private.agent_begin_outbound_action(uuid, text, text)',
    'private.agent_finish_outbound_action(uuid, text, text, jsonb, text)',
    'private.agent_approved_outbound_actions(uuid)',
    'private.maintenance_cases_check_spaces()',
    'private.authorize_case(uuid, text)',
    'private.cmd_open_maintenance_case(uuid, uuid, text, text, text, uuid[], text, uuid)',
    'private.cmd_link_request_to_case(uuid, uuid, uuid)',
    'private.cmd_update_maintenance_case(uuid, integer, text, text, uuid[], text, date, uuid)',
    'private.cmd_set_case_responsibility(uuid, integer, text, text, text, uuid)',
    'private.cmd_record_case_quote(uuid, uuid, bigint, text, date, date, uuid, uuid)',
    'private.cmd_decide_case_quote(uuid, integer, text, text, uuid)',
    'private.cmd_propose_contractor_contact(uuid, uuid, text, text, uuid)'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
  foreach f in array array[
    'private.cmd_decide_outbound_action(uuid, integer, text, text, text, uuid)',
    'private.cmd_open_maintenance_case(uuid, uuid, text, text, text, uuid[], text, uuid)',
    'private.cmd_link_request_to_case(uuid, uuid, uuid)',
    'private.cmd_update_maintenance_case(uuid, integer, text, text, uuid[], text, date, uuid)',
    'private.cmd_set_case_responsibility(uuid, integer, text, text, text, uuid)',
    'private.cmd_record_case_quote(uuid, uuid, bigint, text, date, date, uuid, uuid)',
    'private.cmd_decide_case_quote(uuid, integer, text, text, uuid)',
    'private.cmd_propose_contractor_contact(uuid, uuid, text, text, uuid)'
  ] loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'private.agent_propose_outbound_action(uuid, text, text, uuid, jsonb, text, timestamptz)',
    'private.agent_begin_outbound_action(uuid, text, text)',
    'private.agent_finish_outbound_action(uuid, text, text, jsonb, text)',
    'private.agent_approved_outbound_actions(uuid)'
  ] loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;
revoke create on schema private from property_os_command_owner;

create function public.decide_outbound_action(p_action_id uuid, p_expected_version integer, p_decision text,
  p_payload_sha256 text default null, p_note text default null, p_correlation_id uuid default null)
returns public.outbound_actions language sql security invoker set search_path = ''
as $$ select * from private.cmd_decide_outbound_action(p_action_id, p_expected_version, p_decision, p_payload_sha256, p_note, p_correlation_id) $$;
create function public.open_maintenance_case(p_property_id uuid, p_maintenance_request_id uuid default null, p_title text default null,
  p_category text default null, p_urgency text default null, p_space_ids uuid[] default null, p_summary text default null,
  p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_open_maintenance_case(p_property_id, p_maintenance_request_id, p_title, p_category, p_urgency, p_space_ids,
  p_summary, p_correlation_id) $$;
create function public.link_request_to_case(p_case_id uuid, p_maintenance_request_id uuid, p_correlation_id uuid default null)
returns public.case_reports language sql security invoker set search_path = ''
as $$ select * from private.cmd_link_request_to_case(p_case_id, p_maintenance_request_id, p_correlation_id) $$;
create function public.update_maintenance_case(p_case_id uuid, p_expected_version integer, p_title text default null,
  p_urgency text default null, p_space_ids uuid[] default null, p_repair_status text default null, p_completed_on date default null,
  p_correlation_id uuid default null)
returns public.maintenance_cases language sql security invoker set search_path = ''
as $$ select * from private.cmd_update_maintenance_case(p_case_id, p_expected_version, p_title, p_urgency, p_space_ids, p_repair_status,
  p_completed_on, p_correlation_id) $$;
create function public.set_case_responsibility(p_case_id uuid, p_expected_version integer, p_status text, p_party text default null,
  p_note text default null, p_correlation_id uuid default null)
returns public.maintenance_cases language sql security invoker set search_path = ''
as $$ select * from private.cmd_set_case_responsibility(p_case_id, p_expected_version, p_status, p_party, p_note, p_correlation_id) $$;
create function public.record_case_quote(p_case_id uuid, p_contractor_party_id uuid, p_amount_minor bigint, p_scope text,
  p_received_on date, p_valid_until date default null, p_document_id uuid default null, p_correlation_id uuid default null)
returns public.case_quotes language sql security invoker set search_path = ''
as $$ select * from private.cmd_record_case_quote(p_case_id, p_contractor_party_id, p_amount_minor, p_scope, p_received_on, p_valid_until,
  p_document_id, p_correlation_id) $$;
create function public.decide_case_quote(p_quote_id uuid, p_expected_version integer, p_decision text, p_note text default null,
  p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_decide_case_quote(p_quote_id, p_expected_version, p_decision, p_note, p_correlation_id) $$;
create function public.propose_contractor_contact(p_case_id uuid, p_contact_id uuid, p_method text, p_message text,
  p_correlation_id uuid default null)
returns public.outbound_actions language sql security invoker set search_path = ''
as $$ select * from private.cmd_propose_contractor_contact(p_case_id, p_contact_id, p_method, p_message, p_correlation_id) $$;

create function public.agent_propose_outbound_action(p_property_id uuid, p_kind text, p_subject_kind text, p_subject_id uuid,
  p_payload jsonb, p_summary text, p_expires_at timestamptz default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_propose_outbound_action(p_property_id, p_kind, p_subject_kind, p_subject_id, p_payload, p_summary, p_expires_at) $$;
create function public.agent_begin_outbound_action(p_action_id uuid, p_payload_sha256 text, p_provider text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_begin_outbound_action(p_action_id, p_payload_sha256, p_provider) $$;
create function public.agent_finish_outbound_action(p_action_id uuid, p_outcome text, p_provider_ref text default null,
  p_evidence jsonb default null, p_failure_code text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_finish_outbound_action(p_action_id, p_outcome, p_provider_ref, p_evidence, p_failure_code) $$;
create function public.agent_approved_outbound_actions(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_approved_outbound_actions(p_property_id) $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.decide_outbound_action(uuid, integer, text, text, text, uuid)',
    'public.open_maintenance_case(uuid, uuid, text, text, text, uuid[], text, uuid)',
    'public.link_request_to_case(uuid, uuid, uuid)',
    'public.update_maintenance_case(uuid, integer, text, text, uuid[], text, date, uuid)',
    'public.set_case_responsibility(uuid, integer, text, text, text, uuid)',
    'public.record_case_quote(uuid, uuid, bigint, text, date, date, uuid, uuid)',
    'public.decide_case_quote(uuid, integer, text, text, uuid)',
    'public.propose_contractor_contact(uuid, uuid, text, text, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'public.agent_propose_outbound_action(uuid, text, text, uuid, jsonb, text, timestamptz)',
    'public.agent_begin_outbound_action(uuid, text, text)',
    'public.agent_finish_outbound_action(uuid, text, text, jsonb, text)',
    'public.agent_approved_outbound_actions(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- 8. Readiness
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-05.operations') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
