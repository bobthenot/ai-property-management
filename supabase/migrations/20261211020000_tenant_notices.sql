-- =============================================================================
-- Tenant notices by text (plan 9, docs/plans/09-tenant-notices.md).
-- Forward-only.
--
-- The owner writes one notice (a water shut-off, a contractor visit, a copy
-- of a tenancy notice...) and picks who it goes to: the whole property, some
-- rooms or units, or some tenancies. The database works out the tenants'
-- numbers and leaves out anyone who texted STOP. The owner sees the list and
-- the exact text of every language version, and approves the batch.
--
--   broadcast (draft -> approved -> done | cancelled)
--     recipients (pending | skipped_opted_out -> queued -> sent | failed)
--     one outbound_actions row per recipient (kind tenant_notice), approved
--     by the owner's click, each with its own execution key.
--
-- Rules the database enforces:
--   - only an owner or editor approves, and only the texts they saw (the page
--     sends back the SHA-256 of each language version);
--   - an approved text can't change: each recipient's action carries its own
--     payload hash, which the executor checks;
--   - routine notices wait for the hold-until time the app works out (no
--     texts from 9 pm to 8 am where the property is); urgent ones don't.
--   - a text is never the legal service of a notice: tenancy_notices gets a
--     served_by column for how it was actually served.
-- =============================================================================

grant create on schema private to property_os_command_owner;

alter table public.outbound_actions drop constraint outbound_actions_kind_check;
alter table public.outbound_actions add constraint outbound_actions_kind_check
  check (kind in ('contractor_dispatch', 'contractor_message', 'tenant_message', 'tenant_form', 'tenant_notice'));
alter table public.outbound_actions drop constraint outbound_actions_subject_check;
alter table public.outbound_actions add constraint outbound_actions_subject_check
  check (subject_kind in ('maintenance_dispatch', 'maintenance_case', 'conversation', 'consent_request', 'notice_recipient'));

alter table public.tenancy_notices
  add column served_by text,
  add constraint tenancy_notices_served_by_check check (served_by is null or served_by in
    ('in_person', 'post', 'registered_post', 'email_with_consent', 'burofax', 'other'));
comment on column public.tenancy_notices.served_by is
  'How the notice was legally served. A text message copy is never service.';

-- A tenant's language for texts the owner sends (en or es today); null = English.
alter table public.channel_contacts
  add column language text,
  add constraint channel_contacts_language_check check (language is null or language in ('en', 'es'));

create table public.notice_broadcasts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  kind text not null,
  audience jsonb not null,
  texts jsonb not null,
  urgent boolean not null default false,
  send_after timestamptz not null default now(),
  status text not null default 'draft',
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint notice_broadcasts_workspace_id_id_key unique (workspace_id, id),
  constraint notice_broadcasts_scope_id_key unique (workspace_id, property_id, id),
  constraint notice_broadcasts_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint notice_broadcasts_kind_check check (kind ~ '^[a-z][a-z_]{2,40}$'),
  constraint notice_broadcasts_audience_check check (jsonb_typeof(audience) = 'object'
    and audience ->> 'scope' in ('property', 'spaces', 'tenancies') and pg_column_size(audience) <= 8192),
  constraint notice_broadcasts_texts_check check (jsonb_typeof(texts) = 'object' and texts ?| array['en', 'es']
    and (not texts ? 'en' or private.is_clean_text(texts ->> 'en', 1, 640))
    and (not texts ? 'es' or private.is_clean_text(texts ->> 'es', 1, 640))
    and texts - 'en' - 'es' = '{}'::jsonb),
  constraint notice_broadcasts_status_check check (status in ('draft', 'approved', 'done', 'cancelled')),
  constraint notice_broadcasts_approved_check check ((status in ('approved', 'done')) = (approved_by is not null and approved_at is not null)),
  constraint notice_broadcasts_version_check check (version >= 1)
);
create trigger notice_broadcasts_prevent_scope_change before update on public.notice_broadcasts
  for each row execute function private.prevent_scope_change();
create trigger notice_broadcasts_touch before update on public.notice_broadcasts
  for each row execute function private.touch_version();

create table public.notice_recipients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  broadcast_id uuid not null,
  tenancy_id uuid,
  contact_address text not null,
  language text not null default 'en',
  outcome text not null default 'pending',
  action_id uuid,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notice_recipients_workspace_id_id_key unique (workspace_id, id),
  constraint notice_recipients_broadcast_fkey foreign key (workspace_id, property_id, broadcast_id)
    references public.notice_broadcasts (workspace_id, property_id, id),
  constraint notice_recipients_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint notice_recipients_one_per_contact unique (broadcast_id, contact_address),
  constraint notice_recipients_contact_check check (private.is_clean_text(contact_address, 3, 254)),
  constraint notice_recipients_language_check check (language in ('en', 'es')),
  constraint notice_recipients_outcome_check check (outcome in ('pending', 'skipped_opted_out', 'queued', 'sent', 'failed', 'cancelled')),
  constraint notice_recipients_action_check check ((outcome in ('queued', 'sent', 'failed')) = (action_id is not null))
);
create index notice_recipients_contact_idx on public.notice_recipients (property_id, contact_address, sent_at);

do $$
declare
  t text;
begin
  foreach t in array array['notice_broadcasts', 'notice_recipients'] loop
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

-- The notice's audience as active tenancies.
create function private.notice_tenancies(p_property_id uuid, p_audience jsonb)
returns setof uuid
language sql
stable
set search_path = ''
as $$
  select t.id from public.tenancies t
   where t.property_id = p_property_id and t.status = 'active'
     and case p_audience ->> 'scope'
           when 'property' then true
           when 'tenancies' then t.id in (select (x #>> '{}')::uuid from jsonb_array_elements(p_audience -> 'ids') x)
           when 'spaces' then exists (select 1 from public.tenancy_space_rights r
             where r.tenancy_id = t.id and r.status = 'active'
               and r.space_id in (select (x #>> '{}')::uuid from jsonb_array_elements(p_audience -> 'ids') x))
           else false end
$$;

-- Whether this number's last consent event at the property is an opt-out.
create function private.sms_opted_out(p_property_id uuid, p_address text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((select e.status = 'opted_out' from public.sms_consent_events e
                    where e.property_id = p_property_id and e.contact_address = p_address
                    order by e.occurred_at desc, e.seq desc limit 1), false)
$$;

create function private.broadcast_json(p_row public.notice_broadcasts)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select to_jsonb(p_row) || jsonb_build_object('recipients', coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'tenancyId', r.tenancy_id, 'contactAddress', r.contact_address,
             'language', r.language, 'outcome', r.outcome, 'actionId', r.action_id, 'sentAt', r.sent_at) order by r.contact_address)
      from public.notice_recipients r where r.broadcast_id = p_row.id), '[]'::jsonb))
$$;

-- The owner drafts a notice. Recipients are worked out now so the owner sees
-- who it goes to (and who opted out) before approving.
create function private.cmd_create_notice_broadcast(
  p_property_id uuid, p_kind text, p_audience jsonb, p_texts jsonb, p_urgent boolean, p_send_after timestamptz, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_row public.notice_broadcasts;
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'editor', true);
  if p_send_after is not null and (p_send_after < now() - interval '5 minutes' or p_send_after > now() + interval '30 days') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'send_after'));
  end if;
  begin
    insert into public.notice_broadcasts (workspace_id, property_id, kind, audience, texts, urgent, send_after, created_by, updated_by)
    values (v_property.workspace_id, p_property_id, p_kind, p_audience, p_texts, coalesce(p_urgent, false),
      coalesce(p_send_after, now()), v_actor, v_actor)
    returning * into v_row;
  exception when check_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  insert into public.notice_recipients (workspace_id, property_id, broadcast_id, tenancy_id, contact_address, language, outcome)
  select distinct on (cc.address) v_row.workspace_id, v_row.property_id, v_row.id, tp.tenancy_id, cc.address,
         case when coalesce(cc.language, 'en') = 'es' and p_texts ? 'es' then 'es'
              when p_texts ? 'en' then 'en' else 'es' end,
         case when private.sms_opted_out(p_property_id, cc.address) then 'skipped_opted_out' else 'pending' end
    from private.notice_tenancies(p_property_id, p_audience) as t(id)
    join public.tenancy_participants tp on tp.tenancy_id = t.id and tp.status = 'active'
    join public.channel_contacts cc on cc.party_id = tp.party_id and cc.property_id = p_property_id
         and cc.role = 'tenant' and cc.status = 'active' and cc.channel = 'sms'
   order by cc.address, tp.tenancy_id;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'notice_broadcast.drafted', 'notice_broadcast', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('kind', v_row.kind, 'scope', p_audience ->> 'scope'));
  return private.broadcast_json(v_row);
end;
$$;

-- The owner approves the exact texts they saw. One approved action per
-- recipient; the executor sends them from send_after on.
create function private.cmd_approve_notice_broadcast(p_broadcast_id uuid, p_text_sha256 jsonb, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.notice_broadcasts;
  v_rec public.notice_recipients;
  v_lang text;
  v_payload jsonb;
  v_action public.outbound_actions;
begin
  select * into v_row from public.notice_broadcasts where id = p_broadcast_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'notice_broadcast'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  if v_row.status <> 'draft' then
    perform private.raise_error(409, 'broadcast_not_draft', jsonb_build_object('state', v_row.status));
  end if;
  for v_lang in select jsonb_object_keys(v_row.texts) loop
    if p_text_sha256 ->> v_lang is distinct from encode(sha256(convert_to(v_row.texts ->> v_lang, 'UTF8')), 'hex') then
      perform private.raise_error(409, 'text_changed', jsonb_build_object('language', v_lang));
    end if;
  end loop;
  if not exists (select 1 from public.notice_recipients where broadcast_id = v_row.id and outcome = 'pending') then
    perform private.raise_error(422, 'no_recipients');
  end if;
  for v_rec in select * from public.notice_recipients where broadcast_id = v_row.id and outcome = 'pending' for update loop
    v_payload := jsonb_build_object('channel', 'sms', 'to', v_rec.contact_address, 'text', v_row.texts ->> v_rec.language,
      'sendAfter', to_char(v_row.send_after at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'broadcastId', v_row.id);
    insert into public.outbound_actions (workspace_id, property_id, kind, subject_kind, subject_id, payload, payload_sha256, summary,
      status, proposed_by_kind, proposed_by, decided_by, decided_at, expires_at)
    values (v_row.workspace_id, v_row.property_id, 'tenant_notice', 'notice_recipient', v_rec.id, v_payload,
      private.payload_sha256(v_payload), left('Notice to tenant: ' || (v_row.texts ->> v_rec.language), 300),
      'approved', 'user', v_actor, v_actor, now(), greatest(v_row.send_after, now()) + interval '24 hours')
    returning * into v_action;
    update public.notice_recipients set outcome = 'queued', action_id = v_action.id, updated_at = now() where id = v_rec.id;
  end loop;
  update public.notice_broadcasts set status = 'approved', approved_by = v_actor, approved_at = now(), updated_by = v_actor
   where id = v_row.id returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'notice_broadcast.approved', 'notice_broadcast', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('recipients', (select count(*) from public.notice_recipients where broadcast_id = v_row.id and outcome = 'queued')));
  return private.broadcast_json(v_row);
end;
$$;

create function private.cmd_cancel_notice_broadcast(p_broadcast_id uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.notice_broadcasts;
begin
  select * into v_row from public.notice_broadcasts where id = p_broadcast_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'notice_broadcast'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  if v_row.status <> 'draft' then
    perform private.raise_error(409, 'broadcast_not_draft', jsonb_build_object('state', v_row.status));
  end if;
  update public.notice_recipients set outcome = 'cancelled', updated_at = now() where broadcast_id = v_row.id and outcome = 'pending';
  update public.notice_broadcasts set status = 'cancelled', updated_by = v_actor where id = v_row.id returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'notice_broadcast.cancelled', 'notice_broadcast', v_row.id, v_row.version, p_correlation_id, '{}'::jsonb);
  return private.broadcast_json(v_row);
end;
$$;

-- How the owner served a tenancy notice (a text copy never counts).
create function private.cmd_set_notice_served_by(p_notice_id uuid, p_served_by text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.tenancy_notices;
begin
  select * into v_row from public.tenancy_notices where id = p_notice_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'tenancy_notice'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  begin
    update public.tenancy_notices set served_by = p_served_by, updated_by = v_actor where id = v_row.id returning * into v_row;
  exception when check_violation then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'served_by'));
  end;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'tenancy_notice.served_by', 'tenancy_notice', v_row.id, v_row.version, p_correlation_id, jsonb_build_object('servedBy', p_served_by));
  return to_jsonb(v_row);
end;
$$;

-- The latest notice this number was sent in the last 72 hours, so the agent
-- can answer questions about it (and hand the rest to the owner).
create function private.agent_recent_notice(p_property_id uuid, p_contact text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_out jsonb;
begin
  select jsonb_build_object('broadcastId', b.id, 'kind', b.kind, 'text', b.texts ->> r.language, 'sentAt', r.sent_at)
    into v_out
    from public.notice_recipients r join public.notice_broadcasts b on b.id = r.broadcast_id
   where r.property_id = v_property.id and r.contact_address = p_contact and r.outcome = 'sent'
     and r.sent_at > now() - interval '72 hours'
   order by r.sent_at desc limit 1;
  return v_out;
end;
$$;

-- An action for a recipient was confirmed or failed: the recipient row and,
-- once nothing is waiting, the broadcast follow.
create function private.notice_action_outcome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.subject_kind <> 'notice_recipient' or new.status is not distinct from old.status then
    return new;
  end if;
  if new.status = 'confirmed' then
    update public.notice_recipients set outcome = 'sent', sent_at = coalesce(new.outcome_at, now()), updated_at = now()
     where id = new.subject_id and action_id = new.id;
  elsif new.status in ('failed', 'expired', 'revoked', 'rejected') then
    update public.notice_recipients set outcome = 'failed', updated_at = now() where id = new.subject_id and action_id = new.id;
  else
    return new;
  end if;
  update public.notice_broadcasts b set status = 'done'
   where b.id = (select broadcast_id from public.notice_recipients where id = new.subject_id) and b.status = 'approved'
     and not exists (select 1 from public.notice_recipients r where r.broadcast_id = b.id and r.outcome = 'queued');
  return new;
end;
$$;
create trigger outbound_actions_notice_outcome
  after update of status on public.outbound_actions
  for each row execute function private.notice_action_outcome();

create or replace function private.outbound_subject_live(p_action public.outbound_actions)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case p_action.subject_kind
    when 'maintenance_dispatch' then exists (select 1 from public.maintenance_dispatches d
      where d.id = p_action.subject_id and d.property_id = p_action.property_id and d.status = 'awaiting_owner')
    when 'maintenance_case' then exists (select 1 from public.maintenance_cases c
      where c.id = p_action.subject_id and c.property_id = p_action.property_id
        and c.repair_status in ('reported', 'triaged', 'awaiting_quote', 'awaiting_approval', 'approved', 'scheduled'))
    when 'conversation' then exists (select 1 from public.conversations c
      where c.id = p_action.subject_id and c.property_id = p_action.property_id)
    -- Unchanged from 20261209200000 (tenant paperwork).
    when 'consent_request' then exists (select 1 from public.consent_requests r
      where r.id = p_action.subject_id and r.property_id = p_action.property_id
        and case p_action.kind when 'tenant_form' then r.status = 'requested' and r.token_hash is not null
                               else r.status in ('approved', 'declined') end)
    -- A notice goes only to a number still queued and not opted out since approval.
    when 'notice_recipient' then exists (select 1 from public.notice_recipients r
      where r.id = p_action.subject_id and r.property_id = p_action.property_id and r.outcome = 'queued'
        and not private.sms_opted_out(r.property_id, r.contact_address))
    else false end
$$;

alter function private.notice_tenancies(uuid, jsonb) owner to property_os_command_owner;
alter function private.sms_opted_out(uuid, text) owner to property_os_command_owner;
alter function private.broadcast_json(public.notice_broadcasts) owner to property_os_command_owner;
alter function private.cmd_create_notice_broadcast(uuid, text, jsonb, jsonb, boolean, timestamptz, uuid) owner to property_os_command_owner;
alter function private.cmd_approve_notice_broadcast(uuid, jsonb, uuid) owner to property_os_command_owner;
alter function private.cmd_cancel_notice_broadcast(uuid, uuid) owner to property_os_command_owner;
alter function private.cmd_set_notice_served_by(uuid, text, uuid) owner to property_os_command_owner;
alter function private.agent_recent_notice(uuid, text) owner to property_os_command_owner;
alter function private.notice_action_outcome() owner to property_os_command_owner;

do $$
declare
  f text;
begin
  foreach f in array array['private.notice_tenancies(uuid, jsonb)', 'private.sms_opted_out(uuid, text)',
    'private.broadcast_json(public.notice_broadcasts)', 'private.notice_action_outcome()',
    'private.cmd_create_notice_broadcast(uuid, text, jsonb, jsonb, boolean, timestamptz, uuid)',
    'private.cmd_approve_notice_broadcast(uuid, jsonb, uuid)', 'private.cmd_cancel_notice_broadcast(uuid, uuid)',
    'private.cmd_set_notice_served_by(uuid, text, uuid)', 'private.agent_recent_notice(uuid, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end
$$;
grant execute on function private.cmd_create_notice_broadcast(uuid, text, jsonb, jsonb, boolean, timestamptz, uuid) to authenticated;
grant execute on function private.cmd_approve_notice_broadcast(uuid, jsonb, uuid) to authenticated;
grant execute on function private.cmd_cancel_notice_broadcast(uuid, uuid) to authenticated;
grant execute on function private.cmd_set_notice_served_by(uuid, text, uuid) to authenticated;
grant execute on function private.agent_recent_notice(uuid, text) to service_role;
revoke create on schema private from property_os_command_owner;

create function public.create_notice_broadcast(p_property_id uuid, p_kind text, p_audience jsonb, p_texts jsonb,
  p_urgent boolean default false, p_send_after timestamptz default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_create_notice_broadcast(p_property_id, p_kind, p_audience, p_texts, p_urgent, p_send_after, p_correlation_id) $$;
create function public.approve_notice_broadcast(p_broadcast_id uuid, p_text_sha256 jsonb, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_approve_notice_broadcast(p_broadcast_id, p_text_sha256, p_correlation_id) $$;
create function public.cancel_notice_broadcast(p_broadcast_id uuid, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_cancel_notice_broadcast(p_broadcast_id, p_correlation_id) $$;
create function public.set_notice_served_by(p_notice_id uuid, p_served_by text, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_set_notice_served_by(p_notice_id, p_served_by, p_correlation_id) $$;
create function public.agent_recent_notice(p_property_id uuid, p_contact text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_recent_notice(p_property_id, p_contact) $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.create_notice_broadcast(uuid, text, jsonb, jsonb, boolean, timestamptz, uuid)',
    'public.approve_notice_broadcast(uuid, jsonb, uuid)', 'public.cancel_notice_broadcast(uuid, uuid)',
    'public.set_notice_served_by(uuid, text, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  execute 'revoke all on function public.agent_recent_notice(uuid, text) from public, anon, authenticated, service_role';
  execute 'grant execute on function public.agent_recent_notice(uuid, text) to service_role';
end
$$;
