-- Owner texting, the gaps (plan 14, steps 3 and 4 in part). Liam, 9 December
-- 2026: "why isnt this built build it".
--
--   * Questions by text: agent_owner_snapshot gives the owner desk one
--     property's facts (read-only, this property only, no contact details),
--     which the model answers from. It can't write anything.
--   * Weekly digest and DIGEST on request: agent_owner_digest counts what
--     happened since a time; owner_phones.last_digest_at records each send.
--   * Owner instructions to tenants: the agent drafts the tenant text as a
--     tenant_message the owner approves by code. agent_owner_code_item finds
--     the item a code belongs to (a wrong code counts as a failure), and a
--     hand-off whose drafted reply was approved is closed by
--     agent_owner_close_drafted.
--
-- All new commands are agent commands (service role only), scoped to the
-- property they are given.

grant create on schema private to property_os_command_owner;

alter table public.owner_phones add column last_digest_at timestamptz;

------------------------------------------------------------------------------
-- The item a code belongs to, without deciding anything
------------------------------------------------------------------------------
create function private.agent_owner_code_item(p_property_id uuid, p_owner_phone_id uuid, p_code text)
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
begin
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
     and code_hash = private.owner_code_hash(v_phone.id, coalesce(p_code, ''));
  if found then
    select * into v_item from public.owner_inbox_items where id = v_code.item_id and property_id = p_property_id;
  end if;
  if v_item.id is null then
    -- Same failure counting as agent_owner_decide: a code can't be probed for free.
    update public.owner_phones set failed_codes = failed_codes + 1 where id = v_phone.id returning * into v_phone;
    if v_phone.failed_codes >= 5 then
      update public.owner_phones set failed_codes = 0, locked_until = now() + interval '1 hour' where id = v_phone.id returning * into v_phone;
      return jsonb_build_object('status', 'locked', 'until', v_phone.locked_until);
    end if;
    return jsonb_build_object('status', 'bad_code', 'attemptsLeft', 5 - v_phone.failed_codes);
  end if;
  update public.owner_phones set failed_codes = 0 where id = v_phone.id;
  if v_item.status not in ('open', 'notified') then
    return jsonb_build_object('status', 'already_closed', 'item', private.owner_item_json(v_item));
  end if;
  return jsonb_build_object('status', 'ok', 'item', private.owner_item_json(v_item),
    'role', private.owner_member_role(v_phone.workspace_id, v_phone.user_id));
end;
$$;

------------------------------------------------------------------------------
-- Open items, now saying whether a drafted reply is waiting for approval
------------------------------------------------------------------------------
create or replace function private.agent_owner_open_items(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return coalesce((
    select jsonb_agg(private.owner_item_json(i) || jsonb_build_object(
             'actionKind', a.kind, 'actionText', a.payload ->> 'text', 'actionTo', a.payload ->> 'to',
             'draftPending', exists (select 1 from public.outbound_actions d
                                      where d.property_id = i.property_id and d.kind = 'tenant_message'
                                        and d.payload ->> 'ownerItemId' = i.id::text and d.status = 'awaiting_approval'
                                        and d.expires_at > now()))
           order by i.created_at)
      from public.owner_inbox_items i
      left join public.outbound_actions a on i.subject_kind = 'outbound_action' and a.id = i.subject_id
     where i.property_id = p_property_id and i.status in ('open', 'notified')), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- A hand-off whose drafted reply the owner approved is done
------------------------------------------------------------------------------
create function private.agent_owner_close_drafted(p_property_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.owner_inbox_items;
  v_closed integer := 0;
begin
  perform private.agent_property(p_property_id);
  for v_item in
    select i.* from public.owner_inbox_items i
     where i.property_id = p_property_id and i.status in ('open', 'notified')
       and exists (select 1 from public.outbound_actions d
                    where d.property_id = i.property_id and d.kind = 'tenant_message'
                      and d.payload ->> 'ownerItemId' = i.id::text
                      and d.status in ('approved', 'executing', 'confirmed', 'unknown'))
     for update
  loop
    update public.owner_inbox_items set status = 'closed', answer = jsonb_build_object('decision', 'reply', 'drafted', true),
           answered_at = coalesce(answered_at, now()), owner_acknowledged_at = coalesce(owner_acknowledged_at, now())
     where id = v_item.id returning * into v_item;
    update public.owner_reply_codes set revoked_at = now() where item_id = v_item.id and used_at is null and revoked_at is null;
    perform private.owner_item_event(v_item, 'closed', jsonb_build_object('reason', 'drafted_reply_approved'));
    v_closed := v_closed + 1;
  end loop;
  return v_closed;
end;
$$;

------------------------------------------------------------------------------
-- One property's facts, for answering the owner's questions (read-only)
------------------------------------------------------------------------------
-- No phone numbers, email addresses, tokens or document contents. Sensitive
-- legal cases are counted, not described. Lists are capped.
create function private.agent_owner_snapshot(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_since timestamptz := now() - interval '90 days';
begin
  return jsonb_build_object(
    'asOf', now(),
    'property', jsonb_build_object('label', v_property.label, 'timezone', v_property.timezone, 'currency', v_property.currency,
      'jurisdiction', v_property.jurisdiction_code),
    'tenancies', coalesce((
      select jsonb_agg(jsonb_build_object('label', t.label, 'status', t.status, 'startOn', t.start_on, 'endOn', t.end_on,
               'endedOn', t.ended_on, 'people', (
                 select coalesce(jsonb_agg(jsonb_build_object('name', p.display_name, 'role', tp.role) order by tp.role, p.display_name), '[]'::jsonb)
                   from public.tenancy_participants tp join public.parties p on p.id = tp.party_id
                  where tp.tenancy_id = t.id and tp.status = 'active'),
               'leaseTerms', (select lv.confirmed_terms from public.lease_versions lv
                               where lv.tenancy_id = t.id and lv.status = 'verified' order by lv.version_no desc limit 1))
             order by t.label)
        from (select * from public.tenancies where property_id = p_property_id and status <> 'draft'
               order by coalesce(end_on, ended_on, start_on) desc nulls first limit 30) t), '[]'::jsonb),
    'paymentsLast90Days', coalesce((
      select jsonb_agg(jsonb_build_object('tenancy', t.label, 'receivedOn', pr.received_on,
               'amount', pr.amount_minor / 100.0, 'currency', pr.currency, 'status', pr.status) order by pr.received_on desc)
        from (select * from public.payments_received where property_id = p_property_id and received_on >= (v_since)::date
               order by received_on desc limit 60) pr
        left join public.tenancies t on t.id = pr.tenancy_id), '[]'::jsonb),
    'expensesLast90Days', coalesce((
      select jsonb_agg(jsonb_build_object('category', e.category, 'payee', e.payee, 'description', left(e.description, 160),
               'incurredOn', e.incurred_on, 'paidOn', e.paid_on, 'amount', e.amount_minor / 100.0, 'currency', e.currency, 'status', e.status)
             order by e.incurred_on desc)
        from (select * from public.expenses where property_id = p_property_id and incurred_on >= (v_since)::date
               order by incurred_on desc limit 60) e), '[]'::jsonb),
    'repairs', coalesce((
      select jsonb_agg(jsonb_build_object('summary', left(r.summary, 200), 'category', r.category, 'urgency', r.urgency,
               'status', r.status, 'loggedAt', r.logged_at,
               'latestAttempt', (select jsonb_build_object('contact', d.contact_name, 'status', d.status,
                                          'visitStart', d.visit_start, 'visitEnd', d.visit_end)
                                   from public.maintenance_dispatches d where d.request_id = r.id order by d.attempt_no desc limit 1))
             order by r.created_at desc)
        from (select * from public.maintenance_requests where property_id = p_property_id
                 and (created_at >= v_since or exists (select 1 from public.maintenance_dispatches d0
                                                       where d0.request_id = maintenance_requests.id and d0.visit_start >= now()))
               order by created_at desc limit 40) r), '[]'::jsonb),
    'waitingOnOwner', coalesce((
      select jsonb_agg(jsonb_build_object('kind', i.kind, 'summary', i.summary, 'urgency', i.urgency, 'since', i.created_at)
             order by i.created_at)
        from public.owner_inbox_items i where i.property_id = p_property_id and i.status in ('open', 'notified')), '[]'::jsonb),
    'complaints', coalesce((
      select jsonb_agg(jsonb_build_object('category', c.category, 'summary', left(c.summary, 200), 'status', c.status,
               'reports', c.report_count, 'lastReportedAt', c.last_reported_at) order by c.last_reported_at desc)
        from (select * from public.tenant_complaints where property_id = p_property_id
                 and (last_reported_at >= v_since or status not in ('resolved', 'no_action'))
               order by last_reported_at desc limit 20) c), '[]'::jsonb),
    'moveOuts', coalesce((
      select jsonb_agg(jsonb_build_object('tenancy', t.label, 'requestedDate', m.requested_date, 'status', m.status, 'early', m.early))
        from public.move_outs m left join public.tenancies t on t.id = m.tenancy_id
       where m.property_id = p_property_id and (m.created_at >= v_since or m.status not in ('cancelled', 'completed'))), '[]'::jsonb),
    'renewals', coalesce((
      select jsonb_agg(jsonb_build_object('tenancy', t.label, 'termWanted', r.term_wanted, 'leaseEndsOn', r.lease_ends_on,
               'status', r.status))
        from public.renewal_requests r left join public.tenancies t on t.id = r.tenancy_id
       where r.property_id = p_property_id and (r.created_at >= v_since or r.decided_at is null)), '[]'::jsonb),
    'notices', coalesce((
      select jsonb_agg(jsonb_build_object('tenancy', t.label, 'givenBy', n.given_by, 'givenOn', n.given_on, 'endsOn', n.ends_on,
               'status', n.status))
        from public.tenancy_notices n left join public.tenancies t on t.id = n.tenancy_id
       where n.property_id = p_property_id and (n.created_at >= v_since or n.status = 'active')), '[]'::jsonb),
    'openLegalCases', (select count(*) from public.legal_cases where property_id = p_property_id and status <> 'closed'),
    'safetyIncidentsLast90Days', coalesce((
      select jsonb_agg(jsonb_build_object('kinds', s.kinds, 'status', s.status, 'openedAt', s.opened_at) order by s.opened_at desc)
        from (select * from public.safety_incidents where property_id = p_property_id and opened_at >= v_since
               order by opened_at desc limit 20) s), '[]'::jsonb),
    'vacancies', coalesce((
      select jsonb_agg(jsonb_build_object('label', v.label, 'status', v.status, 'availableFrom', v.available_from,
               'monthlyRent', v.monthly_rent_minor / 100.0,
               'applications', (select count(*) from public.applications a where a.vacancy_id = v.id and a.submitted_at is not null)))
        from public.vacancies v where v.property_id = p_property_id and v.status = 'open'), '[]'::jsonb)
  );
end;
$$;

------------------------------------------------------------------------------
-- The digest: what happened since a time, as counts and the few details that matter
------------------------------------------------------------------------------
create function private.agent_owner_digest(p_property_id uuid, p_since timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
begin
  if p_since is null or p_since > now() then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'since'));
  end if;
  return jsonb_build_object(
    'since', p_since, 'until', now(), 'currency', v_property.currency, 'timezone', v_property.timezone,
    'repairsLogged', (select count(*) from public.maintenance_requests where property_id = p_property_id and logged_at >= p_since),
    'visitsBooked', (select count(*) from public.maintenance_dispatches where property_id = p_property_id and status = 'scheduled'
                       and coalesce(responded_at, created_at) >= p_since),
    'visitsComingUp', coalesce((
      select jsonb_agg(jsonb_build_object('contact', d.contact_name, 'start', d.visit_start, 'end', d.visit_end,
               'summary', left(r.summary, 80)) order by d.visit_start)
        from public.maintenance_dispatches d join public.maintenance_requests r on r.id = d.request_id
       where d.property_id = p_property_id and d.status = 'scheduled' and d.visit_start between now() and now() + interval '7 days'), '[]'::jsonb),
    'handedToOwner', (select count(*) from public.owner_inbox_items where property_id = p_property_id and created_at >= p_since),
    'answeredByOwner', (select count(*) from public.owner_inbox_items where property_id = p_property_id and answered_at >= p_since),
    'waitingOnOwner', (select count(*) from public.owner_inbox_items where property_id = p_property_id and status in ('open', 'notified')),
    'paymentsIn', (select count(*) from public.payments_received where property_id = p_property_id and created_at >= p_since and status <> 'reversed'),
    'paymentsTotal', coalesce((select sum(amount_minor) / 100.0 from public.payments_received
                                where property_id = p_property_id and created_at >= p_since and status <> 'reversed'), 0),
    'expensesTotal', coalesce((select sum(amount_minor) / 100.0 from public.expenses
                                where property_id = p_property_id and created_at >= p_since), 0),
    'complaintsNew', (select count(*) from public.tenant_complaints where property_id = p_property_id and opened_at >= p_since),
    'moveOutsNew', (select count(*) from public.move_outs where property_id = p_property_id and created_at >= p_since),
    'renewalsNew', (select count(*) from public.renewal_requests where property_id = p_property_id and created_at >= p_since),
    'safetyIncidents', (select count(*) from public.safety_incidents where property_id = p_property_id and opened_at >= p_since),
    'leasesEndingSoon', coalesce((
      select jsonb_agg(jsonb_build_object('tenancy', t.label, 'endOn', t.end_on) order by t.end_on)
        from public.tenancies t where t.property_id = p_property_id and t.status = 'active'
         and t.end_on between current_date and current_date + 60), '[]'::jsonb)
  );
end;
$$;

create function private.agent_owner_digest_recipients(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('ownerPhoneId', p.id, 'phone', p.phone, 'lastDigestAt', p.last_digest_at,
             'verifiedAt', p.verified_at) order by p.created_at)
      from public.owner_phones p
     where p.workspace_id = v_property.workspace_id and p.status = 'active'
       and private.owner_member_role(p.workspace_id, p.user_id) is not null), '[]'::jsonb);
end;
$$;

create function private.agent_mark_owner_digest(p_property_id uuid, p_owner_phone_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
begin
  update public.owner_phones set last_digest_at = now()
   where id = p_owner_phone_id and workspace_id = v_property.workspace_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'owner_phone'));
  end if;
end;
$$;

------------------------------------------------------------------------------
-- Fix: the runtime's dispatch list never included attempts the owner
-- declined (or whose approval lapsed), so the "try the next contact" follow-up
-- only ever ran in memory. Requests with such an attempt now come back whole,
-- so the follow-up can see which attempt is the latest.
------------------------------------------------------------------------------
create or replace function private.agent_maintenance_dispatches(p_property_id uuid, p_request_id uuid default null)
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
       and (case when p_request_id is null then
              d.status in ('awaiting_owner', 'sent', 'accepted')
              or d.request_id in (select l.request_id from public.maintenance_dispatches l
                                   where l.property_id = p_property_id and l.status in ('owner_declined', 'cancelled')
                                     and l.sent_at is null and l.deadline_at is null)
            else d.request_id = p_request_id end)), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- Ownership, wrappers and grants
------------------------------------------------------------------------------
create function public.agent_owner_code_item(p_property_id uuid, p_owner_phone_id uuid, p_code text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_owner_code_item(p_property_id, p_owner_phone_id, p_code) $$;
create function public.agent_owner_close_drafted(p_property_id uuid)
returns integer language sql security invoker set search_path = ''
as $$ select private.agent_owner_close_drafted(p_property_id) $$;
create function public.agent_owner_snapshot(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_owner_snapshot(p_property_id) $$;
create function public.agent_owner_digest(p_property_id uuid, p_since timestamptz)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_owner_digest(p_property_id, p_since) $$;
create function public.agent_owner_digest_recipients(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_owner_digest_recipients(p_property_id) $$;
create function public.agent_mark_owner_digest(p_property_id uuid, p_owner_phone_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.agent_mark_owner_digest(p_property_id, p_owner_phone_id) $$;

do $$
declare
  v_sig text;
begin
  foreach v_sig in array array[
    'agent_owner_code_item(uuid, uuid, text)', 'agent_owner_open_items(uuid)', 'agent_owner_close_drafted(uuid)',
    'agent_owner_snapshot(uuid)', 'agent_owner_digest(uuid, timestamptz)', 'agent_owner_digest_recipients(uuid)',
    'agent_mark_owner_digest(uuid, uuid)']
  loop
    execute format('alter function private.%s owner to property_os_command_owner', v_sig);
    execute format('revoke all on function private.%s from public, anon, authenticated, service_role', v_sig);
    execute format('grant execute on function private.%s to service_role', v_sig);
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', v_sig);
    execute format('grant execute on function public.%s to service_role', v_sig);
  end loop;
end;
$$;
revoke create on schema private from property_os_command_owner;

------------------------------------------------------------------------------
-- Schema contract version
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-12.owner-texting-gaps') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
