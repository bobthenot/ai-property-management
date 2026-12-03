-- Property OS: maintenance photos and dispatch (getting a maintenance person
-- to come).
--
-- Liam (2026-12-03): "We need to add photo tech to add pictures, The
-- maintenance agent also needs to contact the maintenance person either
-- through text and or email to get them to come."
--
-- Shape (docs/channels/maintenance-dispatch.md):
--   storage bucket maintenance-photos   private; photos tenants text in
--   maintenance_photos                  one row per stored photo (append-only)
--   maintenance_dispatches              one attempt to get one contact to take
--                                       one request: waits for the owner's OK,
--                                       is sent, then accepted, declined or
--                                       timed out. At most one open per request.
--   maintenance_dispatch_events         what happened, append-only
--
-- Code decides who to try (agent_maintenance_contacts_for, 20261203233000),
-- whether the owner must approve, and the reply deadline. The database
-- enforces the state machine, one open attempt per request, and that a
-- contact's reply code or link token is unique while it matters.
--
-- Contact addresses and tenant numbers are personal data: readable by the
-- workspace's members (RLS) and the agent runtime, never in audit metadata,
-- domain events or dispatch events. Conventions as in 20261203220000.

------------------------------------------------------------------------------
-- Texts to maintenance contacts are their own purpose ("vendor"): not a
-- tenant reply, not a landlord alert. A STOP from a contact still applies.
------------------------------------------------------------------------------
alter table public.messages drop constraint messages_purpose_check;
alter table public.messages add constraint messages_purpose_check check (purpose is null or purpose in (
  'reply', 'safety', 'keyword_confirmation', 'one_time_code', 'transactional', 'proactive', 'landlord', 'vendor'));

------------------------------------------------------------------------------
-- maintenance_photos
------------------------------------------------------------------------------
create table public.maintenance_photos (
  id uuid primary key,
  workspace_id uuid not null,
  property_id uuid not null,
  request_id uuid not null,
  object_key text not null,
  media_type text not null,
  byte_size integer not null,
  sha256 text not null,
  -- The opaque ref that goes on maintenanceProposalV1.evidenceRefs.
  evidence_ref text not null,
  created_at timestamptz not null default now(),
  constraint maintenance_photos_workspace_id_id_key unique (workspace_id, id),
  constraint maintenance_photos_request_fkey foreign key (workspace_id, property_id, request_id)
    references public.maintenance_requests (workspace_id, property_id, id),
  constraint maintenance_photos_object_key_key unique (object_key),
  constraint maintenance_photos_evidence_key unique (request_id, evidence_ref),
  constraint maintenance_photos_object_key_check check (
    object_key = workspace_id::text || '/' || property_id::text || '/' || request_id::text || '/' || id::text),
  constraint maintenance_photos_media_type_check check (media_type in (
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif')),
  constraint maintenance_photos_size_check check (byte_size between 1 and 10485760),
  constraint maintenance_photos_sha_check check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint maintenance_photos_evidence_check check (evidence_ref ~ '^evidence:[a-z0-9_-]+/[A-Za-z0-9._-]{8,200}$')
);
create index maintenance_photos_request_idx on public.maintenance_photos (request_id, created_at);
create trigger maintenance_photos_append_only
  before update or delete on public.maintenance_photos
  for each row execute function private.reject_mutation();
create trigger maintenance_photos_no_truncate
  before truncate on public.maintenance_photos
  for each statement execute function private.reject_mutation();

-- Private bucket. Only the agent runtime (service key) writes; members get
-- short-lived signed URLs from the app, maintenance people from the agent.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('maintenance-photos', 'maintenance-photos', false, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'])
on conflict (id) do nothing;

------------------------------------------------------------------------------
-- maintenance_dispatches
------------------------------------------------------------------------------
create table public.maintenance_dispatches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  request_id uuid not null,
  -- 1 for the first contact tried for this request, 2 for the next, ...
  attempt_no smallint not null,
  contact_id uuid,
  contact_name text not null,
  method text not null,
  address text not null,
  -- awaiting_owner: the owner must say yes before anything is sent.
  status text not null,
  -- Short code the contact (SMS) or the owner quotes back: "YES 4KX9".
  reply_code text not null,
  -- sha256 of the accept/decline link token in an email (never the token).
  token_hash text,
  -- When an unanswered attempt times out and the next contact is tried.
  deadline_at timestamptz,
  sent_at timestamptz,
  responded_at timestamptz,
  -- The visit agreed with the contact, and the entry notice (hours) it
  -- respects: from the lease, or the default when the lease is silent.
  visit_start timestamptz,
  visit_end timestamptz,
  notice_hours smallint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint maintenance_dispatches_workspace_id_id_key unique (workspace_id, id),
  constraint maintenance_dispatches_request_fkey foreign key (workspace_id, property_id, request_id)
    references public.maintenance_requests (workspace_id, property_id, id),
  constraint maintenance_dispatches_contact_fkey foreign key (workspace_id, contact_id)
    references public.maintenance_contacts (workspace_id, id),
  constraint maintenance_dispatches_attempt_key unique (request_id, attempt_no),
  constraint maintenance_dispatches_attempt_check check (attempt_no between 1 and 20),
  constraint maintenance_dispatches_name_check check (private.is_clean_text(contact_name, 1, 200)),
  constraint maintenance_dispatches_method_check check (method in ('sms', 'email')),
  constraint maintenance_dispatches_address_check check (
    case method
      when 'email' then char_length(address) <= 254 and address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
      else address ~ '^\+[1-9][0-9]{6,14}$'
    end),
  constraint maintenance_dispatches_status_check check (status in (
    'awaiting_owner', 'sent', 'accepted', 'scheduled', 'declined', 'timed_out', 'failed', 'owner_declined', 'cancelled')),
  constraint maintenance_dispatches_visit_check check (
    (visit_start is null) = (visit_end is null) and (visit_end is null or visit_end > visit_start)
    and (status <> 'scheduled' or visit_start is not null)),
  constraint maintenance_dispatches_notice_check check (notice_hours is null or notice_hours between 0 and 720),
  constraint maintenance_dispatches_code_check check (reply_code ~ '^[A-Z0-9]{4,8}$'),
  constraint maintenance_dispatches_token_check check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$'),
  constraint maintenance_dispatches_sent_check check (status in ('awaiting_owner', 'owner_declined', 'cancelled') or sent_at is not null or status = 'failed'),
  constraint maintenance_dispatches_version_check check (version >= 1)
);
comment on table public.maintenance_dispatches is
  'One attempt to get one maintenance contact to take one request. Status moves awaiting_owner -> sent -> accepted -> scheduled, or declined/timed_out; at most one open (awaiting_owner or sent) per request.';
create unique index maintenance_dispatches_one_open_key
  on public.maintenance_dispatches (request_id) where status in ('awaiting_owner', 'sent');
-- A reply code is unique among open attempts at a property, so "YES 4KX9" finds one.
create unique index maintenance_dispatches_open_code_key
  on public.maintenance_dispatches (property_id, reply_code) where status in ('awaiting_owner', 'sent');
create unique index maintenance_dispatches_token_key
  on public.maintenance_dispatches (token_hash) where token_hash is not null;
create index maintenance_dispatches_open_idx
  on public.maintenance_dispatches (property_id, status, deadline_at) where status in ('awaiting_owner', 'sent');
create trigger maintenance_dispatches_prevent_scope_change
  before update on public.maintenance_dispatches
  for each row execute function private.prevent_scope_change();
create trigger maintenance_dispatches_touch
  before update on public.maintenance_dispatches
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- maintenance_dispatch_events (append-only). detail holds references and
-- outcomes only: no names, numbers, addresses or message text.
------------------------------------------------------------------------------
create table public.maintenance_dispatch_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  property_id uuid not null,
  dispatch_id uuid not null,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint maintenance_dispatch_events_dispatch_fkey foreign key (workspace_id, dispatch_id)
    references public.maintenance_dispatches (workspace_id, id),
  constraint maintenance_dispatch_events_kind_check check (kind in (
    'created', 'approval_requested', 'owner_approved', 'owner_declined', 'sent', 'send_failed',
    'accepted', 'declined', 'timed_out', 'cancelled', 'tenant_notified', 'owner_notified',
    'time_requested', 'time_proposed', 'time_rejected', 'scheduled')),
  constraint maintenance_dispatch_events_detail_check check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4096)
);
create index maintenance_dispatch_events_dispatch_idx on public.maintenance_dispatch_events (dispatch_id, id);
create trigger maintenance_dispatch_events_append_only
  before update or delete on public.maintenance_dispatch_events
  for each row execute function private.reject_mutation();
create trigger maintenance_dispatch_events_no_truncate
  before truncate on public.maintenance_dispatch_events
  for each statement execute function private.reject_mutation();

------------------------------------------------------------------------------
-- Grants and RLS: members read, the command owner writes, nobody else.
------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['maintenance_photos', 'maintenance_dispatches', 'maintenance_dispatch_events'] loop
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
-- One dispatch as the agent sees it, with the request it is for.
create function private.maintenance_dispatch_json(p_dispatch_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'dispatchId', d.id,
    'propertyId', d.property_id,
    'requestId', d.request_id,
    'attemptNo', d.attempt_no,
    'contactId', d.contact_id,
    'contactName', d.contact_name,
    'method', d.method,
    'address', d.address,
    'status', d.status,
    'replyCode', d.reply_code,
    'deadlineAt', d.deadline_at,
    'sentAt', d.sent_at,
    'respondedAt', d.responded_at,
    'visitStart', d.visit_start,
    'visitEnd', d.visit_end,
    'noticeHours', d.notice_hours,
    'createdAt', d.created_at,
    'version', d.version,
    'request', jsonb_build_object(
      'summary', r.summary, 'category', r.category, 'urgency', r.urgency, 'language', r.language,
      'tenantAddress', r.contact_address, 'spaceIds', to_jsonb(r.space_ids), 'assetIds', to_jsonb(r.asset_ids),
      'details', r.details, 'loggedAt', r.logged_at))
  from public.maintenance_dispatches d
  join public.maintenance_requests r on r.id = d.request_id
  where d.id = p_dispatch_id
$$;

create function private.append_dispatch_event(p_dispatch public.maintenance_dispatches, p_kind text, p_detail jsonb)
returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into public.maintenance_dispatch_events (workspace_id, property_id, dispatch_id, kind, detail)
  values (p_dispatch.workspace_id, p_dispatch.property_id, p_dispatch.id, p_kind, coalesce(p_detail, '{}'::jsonb));
  perform private.record_change(p_dispatch.workspace_id, p_dispatch.property_id, 'system', null,
    'maintenance_dispatch.' || p_kind, 'maintenance_dispatch', p_dispatch.id, p_dispatch.version, p_dispatch.request_id,
    jsonb_build_object('request_id', p_dispatch.request_id, 'attempt_no', p_dispatch.attempt_no,
      'method', p_dispatch.method, 'status', p_dispatch.status));
exception when check_violation then
  perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'event'));
end;
$$;

------------------------------------------------------------------------------
-- agent_save_maintenance_photo: record a photo already uploaded to
-- maintenance-photos at its object key. Idempotent on (request, evidence ref).
-- p_photo: { photoId, mediaType, byteSize, sha256, evidenceRef }
------------------------------------------------------------------------------
create function private.agent_save_maintenance_photo(p_property_id uuid, p_request_id uuid, p_photo jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_req public.maintenance_requests;
  v_row public.maintenance_photos;
  v_id uuid;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_req from public.maintenance_requests where id = p_request_id and property_id = p_property_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_request'));
  end if;
  select * into v_row from public.maintenance_photos
   where request_id = p_request_id and evidence_ref = p_photo ->> 'evidenceRef';
  if not found then
    begin
      v_id := (p_photo ->> 'photoId')::uuid;
      insert into public.maintenance_photos (id, workspace_id, property_id, request_id, object_key, media_type,
        byte_size, sha256, evidence_ref)
      values (v_id, v_property.workspace_id, p_property_id, p_request_id,
        v_property.workspace_id::text || '/' || p_property_id::text || '/' || p_request_id::text || '/' || v_id::text,
        p_photo ->> 'mediaType', (p_photo ->> 'byteSize')::integer, p_photo ->> 'sha256', p_photo ->> 'evidenceRef')
      returning * into v_row;
    exception when check_violation or not_null_violation or invalid_text_representation or unique_violation
                   or numeric_value_out_of_range then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.agent_constraint_error(v_state, v_constraint, v_column);
    end;
    perform private.record_change(v_property.workspace_id, p_property_id, 'system', null,
      'maintenance_photo.stored', 'maintenance_photo', v_row.id, 1, p_request_id,
      jsonb_build_object('request_id', p_request_id, 'media_type', v_row.media_type, 'byte_size', v_row.byte_size));
  end if;
  return jsonb_build_object('photoId', v_row.id, 'objectKey', v_row.object_key, 'mediaType', v_row.media_type,
    'byteSize', v_row.byte_size, 'evidenceRef', v_row.evidence_ref, 'createdAt', v_row.created_at);
end;
$$;

create function private.agent_maintenance_photos(p_property_id uuid, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('photoId', p.id, 'objectKey', p.object_key, 'mediaType', p.media_type,
        'byteSize', p.byte_size, 'evidenceRef', p.evidence_ref, 'createdAt', p.created_at) order by p.created_at, p.id)
      from public.maintenance_photos p
     where p.property_id = p_property_id and p.request_id = p_request_id), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- agent_open_dispatch: start one attempt for a logged request.
-- p_dispatch: { attemptNo, contactId?, contactName, method, address,
--               status: awaiting_owner | sent | failed, replyCode, tokenHash?, deadlineAt? }
-- failed records an attempt whose message could not be sent.
-- 409 dispatch_open if the request already has an open attempt.
------------------------------------------------------------------------------
create function private.agent_open_dispatch(p_property_id uuid, p_request_id uuid, p_dispatch jsonb)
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
  if v_status is null or v_status not in ('awaiting_owner', 'sent', 'failed') then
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
      (p_dispatch ->> 'deadlineAt')::timestamptz, case when v_status = 'sent' then now() end)
    returning * into v_row;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation
                 or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.append_dispatch_event(v_row, 'created', '{}'::jsonb);
  perform private.append_dispatch_event(v_row,
    case v_status when 'sent' then 'sent' when 'failed' then 'send_failed' else 'approval_requested' end,
    coalesce(p_dispatch -> 'detail', '{}'::jsonb));
  return private.maintenance_dispatch_json(v_row.id);
end;
$$;

------------------------------------------------------------------------------
-- agent_update_dispatch: move an attempt on, and/or record what happened.
-- Allowed moves:
--   awaiting_owner -> sent | owner_declined | cancelled | failed
--   sent           -> accepted | declined | timed_out | failed | cancelled
--   accepted       -> scheduled | cancelled
--   scheduled      -> scheduled (a new time) | cancelled
--   (any)          -> same status, event only (tenant_notified, time_requested, ...)
-- p_visit { start, end, noticeHours } sets the visit (scheduled only).
-- p_expected_version must match (409 otherwise).
------------------------------------------------------------------------------
create function private.agent_update_dispatch(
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
-- agent_find_dispatch: the attempt a reply is about.
--   by reply code (open attempts at the property; "YES 4KX9"), or
--   by link token hash (any property; the token is the authority), or
--   by address (the newest attempt sent to that number or email that is
--   still waiting for an answer, or was accepted in the last 14 days, so a
--   contact's later texts about the job still find it).
-- Returns null when nothing matches.
------------------------------------------------------------------------------
create function private.agent_find_dispatch(p_property_id uuid, p_lookup jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.require_agent_operation();
  if p_lookup ? 'tokenHash' then
    select id into v_id from public.maintenance_dispatches where token_hash = p_lookup ->> 'tokenHash';
  else
    perform private.agent_property(p_property_id);
    if p_lookup ? 'replyCode' then
      select id into v_id from public.maintenance_dispatches
       where property_id = p_property_id and reply_code = upper(p_lookup ->> 'replyCode')
         and status in ('awaiting_owner', 'sent');
    elsif p_lookup ? 'address' then
      select id into v_id from public.maintenance_dispatches
       where property_id = p_property_id and address = p_lookup ->> 'address'
         and (status = 'sent' or (status = 'accepted' and responded_at > now() - interval '14 days')
              or (status = 'scheduled' and visit_end > now() - interval '14 days'))
       order by (status = 'sent') desc, sent_at desc nulls last, created_at desc limit 1;
    end if;
  end if;
  if v_id is null then
    return null;
  end if;
  return private.maintenance_dispatch_json(v_id);
end;
$$;

------------------------------------------------------------------------------
-- agent_maintenance_dispatches: every attempt for one request (oldest first),
-- or, with p_request_id null, every attempt still in play at the property:
-- open ones, and accepted ones still waiting for a time (for the timer).
------------------------------------------------------------------------------
create function private.agent_maintenance_dispatches(p_property_id uuid, p_request_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return coalesce((
    select jsonb_agg(private.maintenance_dispatch_json(d.id) order by d.created_at, d.attempt_no)
      from public.maintenance_dispatches d
     where d.property_id = p_property_id
       and (case when p_request_id is null then d.status in ('awaiting_owner', 'sent', 'accepted') else d.request_id = p_request_id end)), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- Ownership, privileges and public wrappers (service_role only).
------------------------------------------------------------------------------
revoke all on function private.maintenance_dispatch_json(uuid) from public, anon, authenticated, service_role;
grant execute on function private.maintenance_dispatch_json(uuid) to property_os_command_owner;
revoke all on function private.append_dispatch_event(public.maintenance_dispatches, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function private.append_dispatch_event(public.maintenance_dispatches, text, jsonb) to property_os_command_owner;

grant create on schema private to property_os_command_owner;
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.agent_save_maintenance_photo(uuid, uuid, jsonb)',
    'private.agent_maintenance_photos(uuid, uuid)',
    'private.agent_open_dispatch(uuid, uuid, jsonb)',
    'private.agent_update_dispatch(uuid, integer, text, text, jsonb, timestamptz, jsonb)',
    'private.agent_find_dispatch(uuid, jsonb)',
    'private.agent_maintenance_dispatches(uuid, uuid)'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;
revoke create on schema private from property_os_command_owner;

create function public.agent_save_maintenance_photo(p_property_id uuid, p_request_id uuid, p_photo jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_save_maintenance_photo(p_property_id, p_request_id, p_photo) $$;
create function public.agent_maintenance_photos(p_property_id uuid, p_request_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_maintenance_photos(p_property_id, p_request_id) $$;
create function public.agent_open_dispatch(p_property_id uuid, p_request_id uuid, p_dispatch jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_open_dispatch(p_property_id, p_request_id, p_dispatch) $$;
create function public.agent_update_dispatch(
  p_dispatch_id uuid, p_expected_version integer, p_status text, p_event text,
  p_detail jsonb default '{}'::jsonb, p_deadline_at timestamptz default null, p_visit jsonb default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_update_dispatch(p_dispatch_id, p_expected_version, p_status, p_event, p_detail, p_deadline_at, p_visit) $$;
create function public.agent_find_dispatch(p_property_id uuid, p_lookup jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_find_dispatch(p_property_id, p_lookup) $$;
create function public.agent_maintenance_dispatches(p_property_id uuid, p_request_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_maintenance_dispatches(p_property_id, p_request_id) $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.agent_save_maintenance_photo(uuid, uuid, jsonb)',
    'public.agent_maintenance_photos(uuid, uuid)',
    'public.agent_open_dispatch(uuid, uuid, jsonb)',
    'public.agent_update_dispatch(uuid, integer, text, text, jsonb, timestamptz, jsonb)',
    'public.agent_find_dispatch(uuid, jsonb)',
    'public.agent_maintenance_dispatches(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Readiness probe: must live in the newest migration (see 20261203044859 and
-- scripts/check-schema-marker.ts). Taken over from 20261203233000.
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-04.m3-maintenance-dispatch')
$$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
