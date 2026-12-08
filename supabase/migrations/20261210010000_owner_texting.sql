-- =============================================================================
-- Owner texting (plan 14, docs/plans/14-owner-agent.md). Forward-only.
--
-- The owner runs things by text instead of the app. This migration adds:
--
--   1. owner_inbox_items / owner_inbox_events: everything waiting on the
--      owner (tenant hand-offs, approvals). The owner sees these by SMS; there
--      is no inbox screen. A tenant is told "passed to the landlord" only
--      after an item is saved and the owner was texted (audit H3). Plans 08
--      to 13 build on this table (agreed with that thread, 8 December 2026).
--   2. owner_phones: each member enrols their own mobile. The app shows a
--      6-digit code; the member texts it from that phone. That proves the
--      phone belongs to the signed-in member.
--   3. owner_reply_codes: every prompt the owner gets carries a random
--      4-digit code bound to that item, that phone and (for approvals) the
--      exact payload hash. Replying "YES 4821" proves the sender can read the
--      owner's texts, which a spoofed sender number cannot. Five wrong codes
--      lock the phone for an hour.
--   4. agent_owner_decide: acts AS the member who owns the phone. It sets the
--      request claims to that member for the duration of one existing command
--      (cmd_decide_outbound_action), so the member's own role, the version
--      check and the payload hash are all checked exactly as in the app. The
--      audit rows name the member; an extra owner_text.decision row records
--      that it came by text.
--
-- Nothing here sends a message. Live sends stay disabled in code.
-- =============================================================================

grant create on schema private to property_os_command_owner;

------------------------------------------------------------------------------
-- 1. Tables
------------------------------------------------------------------------------
create table public.owner_phones (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id),
  user_id uuid not null,
  phone text not null,
  status text not null default 'pending',
  enrol_code_hash text,
  enrol_expires_at timestamptz,
  failed_codes integer not null default 0,
  locked_until timestamptz,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint owner_phones_workspace_id_id_key unique (workspace_id, id),
  constraint owner_phones_phone_check check (phone ~ '^\+[1-9][0-9]{6,14}$'),
  constraint owner_phones_status_check check (status in ('pending', 'active', 'paused', 'removed')),
  constraint owner_phones_failed_check check (failed_codes between 0 and 10),
  constraint owner_phones_version_check check (version >= 1)
);
-- One live enrolment per phone per workspace.
create unique index owner_phones_one_live on public.owner_phones (workspace_id, phone) where status <> 'removed';

create table public.owner_inbox_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid,
  conversation_id uuid,
  contact_address text,
  kind text not null,
  subject_kind text,
  subject_id uuid,
  summary text not null,
  tenant_promise text,
  urgency text not null default 'routine',
  status text not null default 'open',
  due_at timestamptz,
  owner_alerted_at timestamptz,
  first_alerted_at timestamptz,
  alert_count integer not null default 0,
  backup_alerted_at timestamptz,
  owner_acknowledged_at timestamptz,
  last_alert_error text,
  answer jsonb,
  answered_by uuid,
  answered_at timestamptz,
  created_by_agent text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint owner_inbox_items_workspace_id_id_key unique (workspace_id, id),
  constraint owner_inbox_items_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint owner_inbox_items_kind_check check (kind in (
    'general', 'lease_question', 'notice_reply', 'complaint', 'move_out_notice', 'renewal_request',
    'notice_approval', 'screening_decision', 'consent_request', 'approval', 'tenant_reply')),
  constraint owner_inbox_items_subject_check check ((subject_kind is null) = (subject_id is null)
    and (subject_kind is null or subject_kind ~ '^[a-z][a-z_]{2,40}$')),
  constraint owner_inbox_items_summary_check check (private.is_clean_text(summary, 1, 600)),
  constraint owner_inbox_items_promise_check check (tenant_promise is null or private.is_clean_text(tenant_promise, 1, 600)),
  constraint owner_inbox_items_contact_check check (contact_address is null or private.is_clean_text(contact_address, 3, 254)),
  constraint owner_inbox_items_urgency_check check (urgency in ('routine', 'today', 'emergency')),
  constraint owner_inbox_items_status_check check (status in ('open', 'notified', 'answered', 'closed', 'withdrawn')),
  constraint owner_inbox_items_agent_check check (created_by_agent ~ '^[a-z][a-z0-9_]{1,40}$'),
  constraint owner_inbox_items_error_check check (last_alert_error is null or char_length(last_alert_error) <= 200),
  constraint owner_inbox_items_alerts_check check (alert_count >= 0),
  constraint owner_inbox_items_version_check check (version >= 1)
);
-- One open item per conversation, kind and subject: a repeat text appends an event.
create unique index owner_inbox_items_one_open on public.owner_inbox_items (
  property_id, kind,
  coalesce(conversation_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid))
  -- Only items tied to a tenant conversation or a record are merged; free-standing ones never are.
  where status in ('open', 'notified') and (conversation_id is not null or subject_id is not null);
create index owner_inbox_items_live on public.owner_inbox_items (property_id, created_at) where status in ('open', 'notified', 'answered');

create table public.owner_inbox_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  item_id uuid not null,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now(),
  constraint owner_inbox_events_item_fkey foreign key (workspace_id, item_id)
    references public.owner_inbox_items (workspace_id, id),
  constraint owner_inbox_events_kind_check check (kind ~ '^[a-z][a-z_]{2,40}$'),
  constraint owner_inbox_events_detail_check check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4096)
);
create index owner_inbox_events_item on public.owner_inbox_events (item_id, at);

create table public.owner_reply_codes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  item_id uuid not null,
  owner_phone_id uuid not null,
  code_hash text not null,
  payload_sha256 text,
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint owner_reply_codes_item_fkey foreign key (workspace_id, item_id)
    references public.owner_inbox_items (workspace_id, id),
  constraint owner_reply_codes_phone_fkey foreign key (workspace_id, owner_phone_id)
    references public.owner_phones (workspace_id, id),
  constraint owner_reply_codes_hash_check check (code_hash ~ '^[0-9a-f]{64}$'),
  constraint owner_reply_codes_sha_check check (payload_sha256 is null or payload_sha256 ~ '^[0-9a-f]{64}$')
);
create index owner_reply_codes_live on public.owner_reply_codes (owner_phone_id) where used_at is null and revoked_at is null;

create trigger owner_phones_prevent_scope_change before update on public.owner_phones
  for each row execute function private.prevent_scope_change();
create trigger owner_phones_touch before update on public.owner_phones
  for each row execute function private.touch_version();
create trigger owner_phones_no_delete before delete on public.owner_phones
  for each row execute function private.reject_mutation();
create trigger owner_inbox_items_prevent_scope_change before update on public.owner_inbox_items
  for each row execute function private.prevent_scope_change();
create trigger owner_inbox_items_touch before update on public.owner_inbox_items
  for each row execute function private.touch_version();
create trigger owner_inbox_items_no_delete before delete on public.owner_inbox_items
  for each row execute function private.reject_mutation();
create trigger owner_inbox_events_append_only before update or delete on public.owner_inbox_events
  for each row execute function private.reject_mutation();
create trigger owner_reply_codes_no_delete before delete on public.owner_reply_codes
  for each row execute function private.reject_mutation();

-- Members can read their workspace's items (for a later app view) and their
-- own phones. Nobody reads reply codes; all writes go through commands.
alter table public.owner_phones enable row level security;
alter table public.owner_inbox_items enable row level security;
alter table public.owner_inbox_events enable row level security;
alter table public.owner_reply_codes enable row level security;
revoke all on table public.owner_phones, public.owner_inbox_items, public.owner_inbox_events, public.owner_reply_codes
  from public, anon, authenticated, service_role;
grant select on table public.owner_inbox_items, public.owner_inbox_events to authenticated;
grant select (id, workspace_id, user_id, phone, status, verified_at, created_at, updated_at, version) on table public.owner_phones to authenticated;
grant select, insert, update on table public.owner_phones, public.owner_inbox_items, public.owner_reply_codes to property_os_command_owner;
grant select, insert on table public.owner_inbox_events to property_os_command_owner;
create policy owner_inbox_items_select_member on public.owner_inbox_items for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy owner_inbox_events_select_member on public.owner_inbox_events for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy owner_phones_select_own on public.owner_phones for select to authenticated
  using (user_id = (select private.request_user_id()));
create policy owner_phones_command_owner on public.owner_phones for all to property_os_command_owner using (true) with check (true);
create policy owner_inbox_items_command_owner on public.owner_inbox_items for all to property_os_command_owner using (true) with check (true);
create policy owner_inbox_events_command_owner on public.owner_inbox_events for all to property_os_command_owner using (true) with check (true);
create policy owner_reply_codes_command_owner on public.owner_reply_codes for all to property_os_command_owner using (true) with check (true);

------------------------------------------------------------------------------
-- 2. Helpers
------------------------------------------------------------------------------
create function private.owner_code_hash(p_scope uuid, p_code text)
returns text
language sql
immutable
set search_path = ''
as $$ select encode(sha256(convert_to(p_scope::text || ':' || p_code, 'UTF8')), 'hex') $$;

-- A random number with p_digits digits (leading zeros kept), from a CSPRNG.
create function private.owner_random_code(p_digits integer)
returns text
language sql
volatile
set search_path = ''
as $$
  -- The first 8 hex digits of a v4 UUID are random (gen_random_uuid uses the system's secure random source).
  select lpad((('x' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % (10 ^ p_digits)::bigint)::text, p_digits, '0')
$$;

create function private.owner_item_event(p_item public.owner_inbox_items, p_kind text, p_detail jsonb default '{}'::jsonb)
returns void
language sql
volatile
set search_path = ''
as $$
  insert into public.owner_inbox_events (workspace_id, property_id, item_id, kind, detail)
  values (p_item.workspace_id, p_item.property_id, p_item.id, p_kind, coalesce(p_detail, '{}'::jsonb))
$$;

create function private.owner_item_json(p_item public.owner_inbox_items)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_item.id, 'propertyId', p_item.property_id, 'tenancyId', p_item.tenancy_id,
    'conversationId', p_item.conversation_id, 'contactAddress', p_item.contact_address,
    'kind', p_item.kind, 'subjectKind', p_item.subject_kind, 'subjectId', p_item.subject_id,
    'summary', p_item.summary, 'tenantPromise', p_item.tenant_promise, 'urgency', p_item.urgency,
    'status', p_item.status, 'dueAt', p_item.due_at, 'ownerAlertedAt', p_item.owner_alerted_at,
    'firstAlertedAt', p_item.first_alerted_at, 'alertCount', p_item.alert_count,
    'backupAlertedAt', p_item.backup_alerted_at, 'ownerAcknowledgedAt', p_item.owner_acknowledged_at,
    'lastAlertError', p_item.last_alert_error, 'answer', p_item.answer, 'answeredAt', p_item.answered_at,
    'createdAt', p_item.created_at, 'version', p_item.version)
$$;

-- The active member role of a user in a workspace, or null.
create function private.owner_member_role(p_workspace_id uuid, p_user_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select m.role from public.workspace_memberships m
    join public.workspaces w on w.id = m.workspace_id
   where m.workspace_id = p_workspace_id and m.user_id = p_user_id and m.status = 'active' and w.status = 'active'
$$;

------------------------------------------------------------------------------
-- 3. Member: start enrolling their own phone (the one app step)
------------------------------------------------------------------------------
create function private.cmd_start_owner_phone_enrolment(p_workspace_id uuid, p_phone text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.owner_phones;
  v_code text := private.owner_random_code(6);
begin
  perform private.require_role(p_workspace_id, 'viewer');
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{6,14}$' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'phone'));
  end if;
  select * into v_row from public.owner_phones
   where workspace_id = p_workspace_id and phone = p_phone and status <> 'removed' for update;
  if found and v_row.user_id <> v_actor then
    perform private.raise_error(409, 'phone_taken');
  end if;
  if found and v_row.status in ('active', 'paused') then
    perform private.raise_error(409, 'phone_already_enrolled');
  end if;
  if found then
    update public.owner_phones set enrol_code_hash = private.owner_code_hash(v_row.id, v_code),
           enrol_expires_at = now() + interval '15 minutes', failed_codes = 0, locked_until = null
     where id = v_row.id returning * into v_row;
  else
    insert into public.owner_phones (workspace_id, user_id, phone, status)
    values (p_workspace_id, v_actor, p_phone, 'pending') returning * into v_row;
    update public.owner_phones set enrol_code_hash = private.owner_code_hash(v_row.id, v_code),
           enrol_expires_at = now() + interval '15 minutes'
     where id = v_row.id returning * into v_row;
  end if;
  perform private.record_change(v_row.workspace_id, null, 'user', v_actor,
    'owner_phone.enrolment_started', 'owner_phone', v_row.id, v_row.version, p_correlation_id, '{}'::jsonb);
  -- The code is returned once, to the signed-in member; only its hash is kept.
  return jsonb_build_object('ownerPhoneId', v_row.id, 'code', v_code, 'expiresAt', v_row.enrol_expires_at);
end;
$$;

------------------------------------------------------------------------------
-- 4. Agent runtime: phones
------------------------------------------------------------------------------
-- The member texted the code from the phone: it becomes active.
create function private.agent_confirm_owner_phone(p_property_id uuid, p_phone text, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.owner_phones;
begin
  select * into v_row from public.owner_phones
   where workspace_id = v_property.workspace_id and phone = p_phone and status = 'pending' for update;
  if not found or v_row.enrol_code_hash is null or v_row.enrol_expires_at <= now() then
    return jsonb_build_object('status', 'no_enrolment');
  end if;
  if p_code is null or private.owner_code_hash(v_row.id, p_code) <> v_row.enrol_code_hash then
    update public.owner_phones set failed_codes = least(failed_codes + 1, 10),
           enrol_code_hash = case when failed_codes + 1 >= 5 then null else enrol_code_hash end
     where id = v_row.id returning * into v_row;
    return jsonb_build_object('status', 'bad_code', 'attemptsLeft', greatest(5 - v_row.failed_codes, 0));
  end if;
  if private.owner_member_role(v_row.workspace_id, v_row.user_id) is null then
    return jsonb_build_object('status', 'not_member');
  end if;
  update public.owner_phones set status = 'active', verified_at = now(), enrol_code_hash = null,
         enrol_expires_at = null, failed_codes = 0
   where id = v_row.id returning * into v_row;
  perform private.record_change(v_row.workspace_id, null, 'system', null,
    'owner_phone.verified', 'owner_phone', v_row.id, v_row.version, null, jsonb_build_object('user_id', v_row.user_id));
  return jsonb_build_object('status', 'active', 'ownerPhoneId', v_row.id);
end;
$$;

-- Who is texting: an enrolled member of this property's workspace, or null.
create function private.agent_owner_sender(p_property_id uuid, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.owner_phones;
  v_role text;
  v_name text;
begin
  select * into v_row from public.owner_phones
   where workspace_id = v_property.workspace_id and phone = p_phone and status in ('active', 'paused');
  if not found then
    return null;
  end if;
  v_role := private.owner_member_role(v_row.workspace_id, v_row.user_id);
  if v_role is null then
    return null;   -- a removed member's phone is no longer an owner phone
  end if;
  select display_name into v_name from public.workspace_memberships
   where workspace_id = v_row.workspace_id and user_id = v_row.user_id;
  return jsonb_build_object('ownerPhoneId', v_row.id, 'userId', v_row.user_id, 'role', v_role, 'status', v_row.status,
    'name', v_name, 'locked', coalesce(v_row.locked_until > now(), false));
end;
$$;

create function private.agent_set_owner_phone_status(p_property_id uuid, p_owner_phone_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.owner_phones;
begin
  if p_status not in ('active', 'paused') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'status'));
  end if;
  update public.owner_phones set status = p_status
   where id = p_owner_phone_id and workspace_id = v_property.workspace_id and status in ('active', 'paused')
  returning * into v_row;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'owner_phone'));
  end if;
  return jsonb_build_object('ownerPhoneId', v_row.id, 'status', v_row.status);
end;
$$;

-- Phones that get alerts for this property: owners and admins, active, not locked.
create function private.agent_owner_approvers(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('ownerPhoneId', p.id, 'phone', p.phone, 'role', r.role, 'userId', p.user_id, 'status', p.status) order by p.created_at)
      from public.owner_phones p
      cross join lateral (select private.owner_member_role(p.workspace_id, p.user_id) as role) r
     where p.workspace_id = v_property.workspace_id and p.status in ('active', 'paused')
       and r.role in ('owner', 'admin') and (p.locked_until is null or p.locked_until <= now())), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- 5. Agent runtime: items
------------------------------------------------------------------------------
create function private.agent_open_owner_item(p_property_id uuid, p_item jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.owner_inbox_items;
  v_conversation uuid := nullif(p_item ->> 'conversationId', '')::uuid;
  v_subject uuid := nullif(p_item ->> 'subjectId', '')::uuid;
  v_kind text := p_item ->> 'kind';
  v_urgency text := coalesce(p_item ->> 'urgency', 'routine');
  v_state text; v_constraint text; v_column text;
begin
  if v_conversation is not null and not exists (
       select 1 from public.conversations where id = v_conversation and property_id = p_property_id) then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'conversation'));
  end if;
  select * into v_row from public.owner_inbox_items
   where property_id = p_property_id and kind = v_kind and status in ('open', 'notified')
     and (v_conversation is not null or v_subject is not null)
     and conversation_id is not distinct from v_conversation and subject_id is not distinct from v_subject
   for update;
  if found then
    -- The tenant wrote again about the same thing: note it, raise urgency if needed.
    update public.owner_inbox_items set
           urgency = case when array_position(array['routine', 'today', 'emergency'], v_urgency)
                              > array_position(array['routine', 'today', 'emergency'], urgency) then v_urgency else urgency end,
           summary = case when private.is_clean_text(p_item ->> 'summary', 1, 600) then p_item ->> 'summary' else summary end
     where id = v_row.id returning * into v_row;
    perform private.owner_item_event(v_row, 'repeat', jsonb_build_object('summary', left(p_item ->> 'summary', 600)));
    return jsonb_build_object('created', false, 'item', private.owner_item_json(v_row));
  end if;
  begin
    insert into public.owner_inbox_items (workspace_id, property_id, tenancy_id, conversation_id, contact_address, kind,
      subject_kind, subject_id, summary, tenant_promise, urgency, due_at, created_by_agent)
    values (v_property.workspace_id, p_property_id, nullif(p_item ->> 'tenancyId', '')::uuid, v_conversation,
      nullif(p_item ->> 'contactAddress', ''), v_kind, nullif(p_item ->> 'subjectKind', ''), v_subject,
      btrim(p_item ->> 'summary'), nullif(btrim(p_item ->> 'tenantPromise'), ''), v_urgency,
      nullif(p_item ->> 'dueAt', '')::timestamptz, coalesce(p_item ->> 'createdBy', 'sms_line'))
    returning * into v_row;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.owner_item_event(v_row, 'opened', jsonb_build_object('kind', v_row.kind, 'urgency', v_row.urgency));
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'owner_item.opened', 'owner_inbox_item', v_row.id, v_row.version, null,
    jsonb_build_object('kind', v_row.kind, 'urgency', v_row.urgency));
  return jsonb_build_object('created', true, 'item', private.owner_item_json(v_row));
end;
$$;

-- Approvals the dispatcher (or anything else) proposed become owner items;
-- items whose action was decided in the app or expired are closed.
create function private.agent_sync_owner_approvals(p_property_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action public.outbound_actions;
  v_item public.owner_inbox_items;
  v_urgency text;
  v_opened integer := 0;
begin
  perform private.agent_property(p_property_id);
  for v_item in
    select i.* from public.owner_inbox_items i
      join public.outbound_actions a on a.id = i.subject_id
     where i.property_id = p_property_id and i.kind = 'approval' and i.subject_kind = 'outbound_action'
       and i.status in ('open', 'notified') and (a.status <> 'awaiting_approval' or a.expires_at <= now())
     for update of i
  loop
    update public.owner_inbox_items set status = 'closed' where id = v_item.id returning * into v_item;
    update public.owner_reply_codes set revoked_at = now() where item_id = v_item.id and used_at is null and revoked_at is null;
    perform private.owner_item_event(v_item, 'resolved_elsewhere', '{}'::jsonb);
  end loop;
  for v_action in
    select a.* from public.outbound_actions a
     where a.property_id = p_property_id and a.status = 'awaiting_approval' and a.expires_at > now()
       and not exists (select 1 from public.owner_inbox_items i
                        where i.subject_kind = 'outbound_action' and i.subject_id = a.id and i.status in ('open', 'notified'))
       and not exists (select 1 from public.owner_inbox_items i
                        where i.subject_kind = 'outbound_action' and i.subject_id = a.id and i.status in ('answered', 'closed'))
  loop
    v_urgency := 'routine';
    if v_action.subject_kind = 'maintenance_dispatch' then
      select case r.urgency when 'emergency' then 'emergency' when 'urgent' then 'today' else 'routine' end into v_urgency
        from public.maintenance_dispatches d join public.maintenance_requests r on r.id = d.request_id
       where d.id = v_action.subject_id;
    end if;
    insert into public.owner_inbox_items (workspace_id, property_id, kind, subject_kind, subject_id, summary, urgency, due_at, created_by_agent)
    values (v_action.workspace_id, p_property_id, 'approval', 'outbound_action', v_action.id, left(v_action.summary, 600),
      coalesce(v_urgency, 'routine'), v_action.expires_at, 'approvals')
    returning * into v_item;
    perform private.owner_item_event(v_item, 'opened', jsonb_build_object('kind', 'approval', 'action_kind', v_action.kind));
    v_opened := v_opened + 1;
  end loop;
  return v_opened;
end;
$$;

-- Items still waiting on the owner, oldest first, with what the texts need.
create function private.agent_owner_open_items(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return coalesce((
    select jsonb_agg(private.owner_item_json(i) || jsonb_build_object(
             'actionKind', a.kind, 'actionText', a.payload ->> 'text', 'actionTo', a.payload ->> 'to')
           order by i.created_at)
      from public.owner_inbox_items i
      left join public.outbound_actions a on i.subject_kind = 'outbound_action' and a.id = i.subject_id
     where i.property_id = p_property_id and i.status in ('open', 'notified')), '[]'::jsonb);
end;
$$;

-- A fresh reply code for one item and one phone (older unused ones for that pair stop working).
create function private.agent_issue_owner_code(p_property_id uuid, p_item_id uuid, p_owner_phone_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_item public.owner_inbox_items;
  v_phone public.owner_phones;
  v_action public.outbound_actions;
  v_code text;
  v_expires timestamptz := now() + interval '72 hours';
  v_tries integer := 0;
begin
  select * into v_item from public.owner_inbox_items where id = p_item_id and property_id = p_property_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'owner_inbox_item'));
  end if;
  select * into v_phone from public.owner_phones
   where id = p_owner_phone_id and workspace_id = v_property.workspace_id and status in ('active', 'paused') for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'owner_phone'));
  end if;
  if v_item.kind = 'approval' and v_item.subject_kind = 'outbound_action' then
    select * into v_action from public.outbound_actions where id = v_item.subject_id;
    v_expires := least(v_expires, v_action.expires_at);
  end if;
  -- Earlier codes for this item stay valid (a reminder or LIST must not break the first text's code);
  -- all of them are used up or revoked together when the item is answered or closed.
  -- Unique among this phone's live codes, so "YES 4821" can only mean one item.
  loop
    v_code := private.owner_random_code(4);
    v_tries := v_tries + 1;
    exit when not exists (select 1 from public.owner_reply_codes
                           where owner_phone_id = v_phone.id and used_at is null and revoked_at is null and expires_at > now()
                             and code_hash = private.owner_code_hash(v_phone.id, v_code));
    if v_tries > 50 then
      perform private.raise_error(409, 'too_many_open_codes');
    end if;
  end loop;
  insert into public.owner_reply_codes (workspace_id, property_id, item_id, owner_phone_id, code_hash, payload_sha256, expires_at)
  values (v_item.workspace_id, v_item.property_id, v_item.id, v_phone.id, private.owner_code_hash(v_phone.id, v_code),
    v_action.payload_sha256, v_expires);
  return jsonb_build_object('code', v_code, 'expiresAt', v_expires);
end;
$$;

-- Records an alert attempt (owner or backup), sent or not.
create function private.agent_record_owner_alert(p_property_id uuid, p_item_id uuid, p_recipient text, p_sent boolean, p_error text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.owner_inbox_items;
begin
  perform private.agent_property(p_property_id);
  if p_recipient not in ('owner', 'backup') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'recipient'));
  end if;
  select * into v_row from public.owner_inbox_items where id = p_item_id and property_id = p_property_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'owner_inbox_item'));
  end if;
  if p_sent and p_recipient = 'owner' then
    update public.owner_inbox_items set owner_alerted_at = now(), first_alerted_at = coalesce(first_alerted_at, now()),
           alert_count = alert_count + 1, last_alert_error = null,
           status = case when status = 'open' then 'notified' else status end
     where id = v_row.id returning * into v_row;
  elsif p_sent then
    update public.owner_inbox_items set backup_alerted_at = now() where id = v_row.id returning * into v_row;
  else
    update public.owner_inbox_items set last_alert_error = left(coalesce(nullif(p_error, ''), 'not sent'), 200)
     where id = v_row.id returning * into v_row;
  end if;
  perform private.owner_item_event(v_row, case when p_sent then 'alerted' else 'alert_failed' end,
    jsonb_build_object('recipient', p_recipient));
  return private.owner_item_json(v_row);
end;
$$;

-- What the owner answered (sub-agents read this), or null while open.
create function private.agent_owner_item_answer(p_property_id uuid, p_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.owner_inbox_items;
begin
  perform private.agent_property(p_property_id);
  select * into v_row from public.owner_inbox_items where id = p_item_id and property_id = p_property_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'owner_inbox_item'));
  end if;
  return private.owner_item_json(v_row);
end;
$$;

-- A sub-agent finished with an answered item, or the tenant said never mind.
create function private.agent_close_owner_item(p_property_id uuid, p_item_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.owner_inbox_items;
begin
  perform private.agent_property(p_property_id);
  if p_status not in ('closed', 'withdrawn') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'status'));
  end if;
  update public.owner_inbox_items set status = p_status
   where id = p_item_id and property_id = p_property_id and status in ('open', 'notified', 'answered')
  returning * into v_row;
  if not found then
    perform private.raise_error(409, 'item_not_open');
  end if;
  update public.owner_reply_codes set revoked_at = now() where item_id = v_row.id and used_at is null and revoked_at is null;
  perform private.owner_item_event(v_row, p_status, '{}'::jsonb);
  return private.owner_item_json(v_row);
end;
$$;

------------------------------------------------------------------------------
-- 6. Agent runtime: the owner decides by text
------------------------------------------------------------------------------
-- p_decision: approve | reject (approval items, and the owner-decision kinds
-- of plans 08 to 13), reply (text the tenant the owner's own words), done
-- (the owner handled it themselves). Code problems are returned, not raised,
-- so the failed-attempt count is kept.
create function private.agent_owner_decide(
  p_property_id uuid, p_owner_phone_id uuid, p_code text, p_decision text, p_text text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_phone public.owner_phones;
  v_code public.owner_reply_codes;
  v_item public.owner_inbox_items;
  v_action public.outbound_actions;
  v_message jsonb;
  v_role text;
  v_prev_claims text;
  v_prev_sub text;
  v_prev_role text;
  v_answer jsonb;
  v_status text;
begin
  if p_decision not in ('approve', 'reject', 'reply', 'done') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'decision'));
  end if;
  select * into v_phone from public.owner_phones
   where id = p_owner_phone_id and workspace_id = v_property.workspace_id and status in ('active', 'paused') for update;
  if not found then
    return jsonb_build_object('status', 'not_enrolled');
  end if;
  if v_phone.locked_until > now() then
    return jsonb_build_object('status', 'locked', 'until', v_phone.locked_until);
  end if;
  select * into v_code from public.owner_reply_codes
   where owner_phone_id = v_phone.id and used_at is null and revoked_at is null and expires_at > now()
     and code_hash = private.owner_code_hash(v_phone.id, coalesce(p_code, ''))
   for update;
  if not found then
    update public.owner_phones set failed_codes = failed_codes + 1 where id = v_phone.id returning * into v_phone;
    if v_phone.failed_codes >= 5 then
      update public.owner_phones set failed_codes = 0, locked_until = now() + interval '1 hour' where id = v_phone.id returning * into v_phone;
      perform private.record_change(v_phone.workspace_id, null, 'system', null,
        'owner_phone.locked', 'owner_phone', v_phone.id, v_phone.version, p_correlation_id, '{}'::jsonb);
      return jsonb_build_object('status', 'locked', 'until', v_phone.locked_until);
    end if;
    return jsonb_build_object('status', 'bad_code', 'attemptsLeft', 5 - v_phone.failed_codes);
  end if;
  update public.owner_phones set failed_codes = 0 where id = v_phone.id;

  select * into v_item from public.owner_inbox_items where id = v_code.item_id for update;
  if v_item.property_id <> p_property_id then
    return jsonb_build_object('status', 'bad_code', 'attemptsLeft', 5);
  end if;
  if v_item.status not in ('open', 'notified') then
    update public.owner_reply_codes set used_at = now() where id = v_code.id;
    return jsonb_build_object('status', 'already_closed', 'item', private.owner_item_json(v_item));
  end if;
  v_role := private.owner_member_role(v_phone.workspace_id, v_phone.user_id);
  if v_role is null then
    return jsonb_build_object('status', 'not_member');
  end if;

  if p_decision in ('approve', 'reject') and not (v_item.kind = 'approval' or v_item.kind in
       ('renewal_request', 'notice_approval', 'screening_decision', 'consent_request')) then
    return jsonb_build_object('status', 'needs_reply', 'item', private.owner_item_json(v_item));
  end if;
  if p_decision = 'reply' and (v_item.conversation_id is null or v_item.contact_address is null) then
    return jsonb_build_object('status', 'no_tenant', 'item', private.owner_item_json(v_item));
  end if;
  if p_decision = 'reply' and not private.is_clean_text(btrim(coalesce(p_text, '')), 1, 1000) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'text'));
  end if;
  if p_decision = 'done' and private.role_rank(v_role) < private.role_rank('editor') then
    return jsonb_build_object('status', 'forbidden', 'requiredRole', 'editor');
  end if;
  -- Approving, declining and texting a tenant are admin decisions in the app too.
  if p_decision in ('approve', 'reject', 'reply') and private.role_rank(v_role) < private.role_rank('admin') then
    return jsonb_build_object('status', 'forbidden', 'requiredRole', 'admin');
  end if;
  if v_item.kind = 'approval' and p_decision in ('approve', 'reject') then
    select * into v_action from public.outbound_actions where id = v_item.subject_id;
    if not found or v_action.status <> 'awaiting_approval' then
      -- Decided in the app (or expired) since the text went out: close the item, use up the code.
      update public.owner_reply_codes set used_at = now() where id = v_code.id;
      update public.owner_inbox_items set status = 'closed', answer = jsonb_build_object('decidedElsewhere', true)
       where id = v_item.id returning * into v_item;
      perform private.owner_item_event(v_item, 'closed', jsonb_build_object('reason', 'decided_elsewhere'));
      return jsonb_build_object('status', 'already_closed', 'item', private.owner_item_json(v_item),
        'actionStatus', v_action.status);
    end if;
  end if;
  if p_decision = 'reply' then
    -- Proposed as the agent (service role) before acting as the member, who then approves exactly this text.
    v_message := private.agent_propose_outbound_action(p_property_id, 'tenant_message', 'conversation', v_item.conversation_id,
      jsonb_build_object('channel', 'sms', 'to', v_item.contact_address, 'text', btrim(p_text), 'ownerItemId', v_item.id),
      'The owner''s reply to the tenant', null);
  end if;

  -- From here on, act as the member: their role is checked by the same commands the app uses.
  v_prev_claims := current_setting('request.jwt.claims', true);
  v_prev_sub := current_setting('request.jwt.claim.sub', true);
  v_prev_role := current_setting('request.jwt.claim.role', true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_phone.user_id, 'role', 'authenticated', 'acting_via', 'owner_text')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);

  if v_item.kind = 'approval' and p_decision in ('approve', 'reject') then
    v_action := private.cmd_decide_outbound_action(v_action.id, v_action.version, p_decision, v_code.payload_sha256,
      'Decided by text from the member''s enrolled phone', p_correlation_id);
    v_answer := jsonb_build_object('decision', p_decision, 'actionId', v_action.id, 'actionStatus', v_action.status);
    v_status := 'closed';
  elsif p_decision = 'reply' then
    -- The owner's own words, exactly as written, as an approved tenant text.
    v_action := private.cmd_decide_outbound_action((v_message ->> 'id')::uuid, (v_message ->> 'version')::integer, 'approve',
      v_message ->> 'payload_sha256', 'Written by the owner by text', p_correlation_id);
    v_answer := jsonb_build_object('decision', 'reply', 'text', btrim(p_text), 'actionId', v_action.id);
    v_status := 'closed';
  elsif p_decision = 'done' then
    perform private.authorize_property(p_property_id, 'editor', false);
    v_answer := jsonb_build_object('decision', 'done');
    v_status := 'closed';
  else
    -- Owner decisions for plans 08 to 13: the sub-agent reads the answer and acts.
    perform private.authorize_property(p_property_id, 'admin', false);
    v_answer := jsonb_build_object('decision', p_decision);
    v_status := 'answered';
  end if;

  perform set_config('request.jwt.claims', coalesce(v_prev_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(v_prev_sub, ''), true);
  perform set_config('request.jwt.claim.role', coalesce(v_prev_role, ''), true);

  update public.owner_reply_codes set used_at = now() where id = v_code.id;
  update public.owner_reply_codes set revoked_at = now() where item_id = v_item.id and used_at is null and revoked_at is null;
  update public.owner_inbox_items set status = v_status, answer = v_answer, answered_by = v_phone.user_id, answered_at = now(),
         owner_acknowledged_at = coalesce(owner_acknowledged_at, now())
   where id = v_item.id returning * into v_item;
  perform private.owner_item_event(v_item, 'answered', jsonb_build_object('decision', p_decision, 'by', v_phone.user_id));
  perform private.record_change(v_item.workspace_id, v_item.property_id, 'user', v_phone.user_id,
    'owner_text.decision', 'owner_inbox_item', v_item.id, v_item.version, p_correlation_id,
    jsonb_build_object('decision', p_decision, 'kind', v_item.kind, 'via', 'sms', 'proof', 'reply_code'));
  return jsonb_build_object('status', 'ok', 'decision', p_decision, 'item', private.owner_item_json(v_item),
    'actionId', v_action.id, 'actionStatus', v_action.status);
end;
$$;

------------------------------------------------------------------------------
-- 7. Ownership, grants, wrappers
------------------------------------------------------------------------------
alter function private.owner_code_hash(uuid, text) owner to property_os_command_owner;
alter function private.owner_random_code(integer) owner to property_os_command_owner;
alter function private.owner_item_event(public.owner_inbox_items, text, jsonb) owner to property_os_command_owner;
alter function private.owner_item_json(public.owner_inbox_items) owner to property_os_command_owner;
alter function private.owner_member_role(uuid, uuid) owner to property_os_command_owner;
alter function private.cmd_start_owner_phone_enrolment(uuid, text, uuid) owner to property_os_command_owner;
alter function private.agent_confirm_owner_phone(uuid, text, text) owner to property_os_command_owner;
alter function private.agent_owner_sender(uuid, text) owner to property_os_command_owner;
alter function private.agent_set_owner_phone_status(uuid, uuid, text) owner to property_os_command_owner;
alter function private.agent_owner_approvers(uuid) owner to property_os_command_owner;
alter function private.agent_open_owner_item(uuid, jsonb) owner to property_os_command_owner;
alter function private.agent_sync_owner_approvals(uuid) owner to property_os_command_owner;
alter function private.agent_owner_open_items(uuid) owner to property_os_command_owner;
alter function private.agent_issue_owner_code(uuid, uuid, uuid) owner to property_os_command_owner;
alter function private.agent_record_owner_alert(uuid, uuid, text, boolean, text) owner to property_os_command_owner;
alter function private.agent_owner_item_answer(uuid, uuid) owner to property_os_command_owner;
alter function private.agent_close_owner_item(uuid, uuid, text) owner to property_os_command_owner;
alter function private.agent_owner_decide(uuid, uuid, text, text, text, uuid) owner to property_os_command_owner;

revoke all on function private.owner_code_hash(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.owner_random_code(integer) from public, anon, authenticated, service_role;
revoke all on function private.owner_item_event(public.owner_inbox_items, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.owner_item_json(public.owner_inbox_items) from public, anon, authenticated, service_role;
revoke all on function private.owner_member_role(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.cmd_start_owner_phone_enrolment(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function private.cmd_start_owner_phone_enrolment(uuid, text, uuid) to authenticated;

do $$
declare
  v_sig text;
begin
  foreach v_sig in array array[
    'agent_confirm_owner_phone(uuid, text, text)', 'agent_owner_sender(uuid, text)',
    'agent_set_owner_phone_status(uuid, uuid, text)', 'agent_owner_approvers(uuid)',
    'agent_open_owner_item(uuid, jsonb)', 'agent_sync_owner_approvals(uuid)', 'agent_owner_open_items(uuid)',
    'agent_issue_owner_code(uuid, uuid, uuid)', 'agent_record_owner_alert(uuid, uuid, text, boolean, text)',
    'agent_owner_item_answer(uuid, uuid)', 'agent_close_owner_item(uuid, uuid, text)',
    'agent_owner_decide(uuid, uuid, text, text, text, uuid)']
  loop
    execute format('revoke all on function private.%s from public, anon, authenticated, service_role', v_sig);
    execute format('grant execute on function private.%s to service_role', v_sig);
  end loop;
end;
$$;

revoke create on schema private from property_os_command_owner;

create function public.start_owner_phone_enrolment(p_workspace_id uuid, p_phone text, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_start_owner_phone_enrolment(p_workspace_id, p_phone, p_correlation_id) $$;
create function public.agent_confirm_owner_phone(p_property_id uuid, p_phone text, p_code text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_confirm_owner_phone(p_property_id, p_phone, p_code) $$;
create function public.agent_owner_sender(p_property_id uuid, p_phone text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_owner_sender(p_property_id, p_phone) $$;
create function public.agent_set_owner_phone_status(p_property_id uuid, p_owner_phone_id uuid, p_status text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_set_owner_phone_status(p_property_id, p_owner_phone_id, p_status) $$;
create function public.agent_owner_approvers(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_owner_approvers(p_property_id) $$;
create function public.agent_open_owner_item(p_property_id uuid, p_item jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_open_owner_item(p_property_id, p_item) $$;
create function public.agent_sync_owner_approvals(p_property_id uuid)
returns integer language sql security invoker set search_path = ''
as $$ select private.agent_sync_owner_approvals(p_property_id) $$;
create function public.agent_owner_open_items(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_owner_open_items(p_property_id) $$;
create function public.agent_issue_owner_code(p_property_id uuid, p_item_id uuid, p_owner_phone_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_issue_owner_code(p_property_id, p_item_id, p_owner_phone_id) $$;
create function public.agent_record_owner_alert(p_property_id uuid, p_item_id uuid, p_recipient text, p_sent boolean, p_error text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_record_owner_alert(p_property_id, p_item_id, p_recipient, p_sent, p_error) $$;
create function public.agent_owner_item_answer(p_property_id uuid, p_item_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_owner_item_answer(p_property_id, p_item_id) $$;
create function public.agent_close_owner_item(p_property_id uuid, p_item_id uuid, p_status text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_close_owner_item(p_property_id, p_item_id, p_status) $$;
create function public.agent_owner_decide(
  p_property_id uuid, p_owner_phone_id uuid, p_code text, p_decision text, p_text text default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_owner_decide(p_property_id, p_owner_phone_id, p_code, p_decision, p_text, p_correlation_id) $$;

revoke all on function public.start_owner_phone_enrolment(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.start_owner_phone_enrolment(uuid, text, uuid) to authenticated;
do $$
declare
  v_sig text;
begin
  foreach v_sig in array array[
    'agent_confirm_owner_phone(uuid, text, text)', 'agent_owner_sender(uuid, text)',
    'agent_set_owner_phone_status(uuid, uuid, text)', 'agent_owner_approvers(uuid)',
    'agent_open_owner_item(uuid, jsonb)', 'agent_sync_owner_approvals(uuid)', 'agent_owner_open_items(uuid)',
    'agent_issue_owner_code(uuid, uuid, uuid)', 'agent_record_owner_alert(uuid, uuid, text, boolean, text)',
    'agent_owner_item_answer(uuid, uuid)', 'agent_close_owner_item(uuid, uuid, text)',
    'agent_owner_decide(uuid, uuid, text, text, text, uuid)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', v_sig);
    execute format('grant execute on function public.%s to service_role', v_sig);
  end loop;
end;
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
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-10.owner-texting') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
