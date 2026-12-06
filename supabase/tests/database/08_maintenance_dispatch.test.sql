-- Maintenance photos and dispatch (20261204000000): photos stored against a
-- request, and each attempt to get a maintenance person to come, through to a
-- booked visit. All names, numbers and addresses are fictional.
begin;
\ir _helpers.psql

select plan(30);
select tests.setup_fixture();
reset role;

-- A logged request and one still collecting, at prop_a1.
insert into tests.ids values ('req', gen_random_uuid()), ('req_open', gen_random_uuid()), ('photo1', gen_random_uuid());
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550200', jsonb_build_object(
  'requestId', tests.id('req'), 'status', 'logged', 'version', 1, 'category', 'plumbing', 'urgency', 'routine',
  'summary', 'Kitchen tap dripping', 'language', 'en', 'spaceIds', '[]'::jsonb, 'assetIds', '[]'::jsonb,
  'preferredTimes', 'weekday mornings', 'entryPermission', 'no', 'pets', 'a cat',
  'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T08:00:00Z', 'loggedAt', '2026-12-07T08:05:00Z'));
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550201', jsonb_build_object(
  'requestId', tests.id('req_open'), 'status', 'collecting', 'version', 0, 'category', 'other', 'urgency', 'routine',
  'summary', '', 'language', 'en', 'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T08:00:00Z'));

-- Phase 2 (20261205020000): an attempt opens awaiting the owner and is sent
-- only through an approved outbound action. This helper walks that path:
-- open -> propose the action -> an owner's approval (written directly here;
-- the member command is tested in 10_outbound_actions) -> the executor
-- begins it -> the attempt is sent.
create function tests.open(p_request text, p_code text, p_extra jsonb default '{}') returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_d jsonb;
  v_a jsonb;
begin
  v_d := public.agent_open_dispatch(tests.id('prop_a1'), tests.id(p_request), jsonb_build_object(
    'attemptNo', 1, 'contactName', 'Fixture Plumbing', 'method', 'sms', 'address', '+15555550101',
    'status', 'awaiting_owner', 'replyCode', p_code, 'tokenHash', encode(extensions.digest(p_code, 'sha256'), 'hex'),
    'deadlineAt', now() + interval '1 day') || p_extra);
  v_a := public.agent_propose_outbound_action(tests.id('prop_a1'), 'contractor_dispatch', 'maintenance_dispatch',
    (v_d ->> 'dispatchId')::uuid, jsonb_build_object('dispatchId', v_d ->> 'dispatchId', 'text', 'Fixture job'), 'Fixture job');
  update public.outbound_actions set status = 'approved', decided_by = tests.id('user:founder_a'), decided_at = now()
   where id = (v_a ->> 'id')::uuid;
  perform public.agent_begin_outbound_action((v_a ->> 'id')::uuid, v_a ->> 'payload_sha256', 'fake');
  return public.agent_update_dispatch((v_d ->> 'dispatchId')::uuid, (v_d ->> 'version')::integer, 'sent', 'sent');
end;
$$;

------------------------------------------------------------------------------
-- Only the agent runtime can call the commands
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.agent_open_dispatch(%L, %L, '{}') $$, tests.id('prop_a1'), tests.id('req')),
  '42501', null, 'a signed-in member cannot open a dispatch');
select throws_ok(
  format($$ select public.agent_save_maintenance_photo(%L, %L, '{}') $$, tests.id('prop_a1'), tests.id('req')),
  '42501', null, 'a signed-in member cannot save a photo record');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- Photos
------------------------------------------------------------------------------
select is(
  public.agent_save_maintenance_photo(tests.id('prop_a1'), tests.id('req'), jsonb_build_object(
    'photoId', tests.id('photo1'), 'mediaType', 'image/jpeg', 'byteSize', 1234, 'sha256', repeat('a', 64),
    'evidenceRef', 'evidence:sms_media/' || repeat('b', 32))) ->> 'objectKey',
  tests.id('ws_a')::text || '/' || tests.id('prop_a1')::text || '/' || tests.id('req')::text || '/' || tests.id('photo1')::text,
  'a photo is keyed workspace/property/request/photo');
select is(
  public.agent_save_maintenance_photo(tests.id('prop_a1'), tests.id('req'), jsonb_build_object(
    'photoId', gen_random_uuid(), 'mediaType', 'image/jpeg', 'byteSize', 1234, 'sha256', repeat('a', 64),
    'evidenceRef', 'evidence:sms_media/' || repeat('b', 32))) ->> 'photoId',
  tests.id('photo1')::text, 'saving the same evidence ref again returns the stored photo');
select is(jsonb_array_length(public.agent_maintenance_photos(tests.id('prop_a1'), tests.id('req'))), 1, 'one photo listed');
select throws_ok(
  format($$ select public.agent_save_maintenance_photo(%L, %L, jsonb_build_object('photoId', gen_random_uuid(),
    'mediaType', 'application/pdf', 'byteSize', 10, 'sha256', repeat('a', 64), 'evidenceRef', 'evidence:sms_media/x')) $$,
    tests.id('prop_a1'), tests.id('req')),
  'PT422', null, 'only image types are stored');
select throws_ok(
  format($$ select public.agent_save_maintenance_photo(%L, %L, jsonb_build_object('photoId', gen_random_uuid(),
    'mediaType', 'image/jpeg', 'byteSize', 20000000, 'sha256', repeat('a', 64), 'evidenceRef', 'evidence:sms_media/y')) $$,
    tests.id('prop_a1'), tests.id('req')),
  'PT422', null, 'photos over 10 MB are refused');
select throws_ok(
  $$ delete from public.maintenance_photos $$, null, null, 'photo records are append-only');
select is(
  (select public from storage.buckets where id = 'maintenance-photos'), false, 'the photo bucket is private');

------------------------------------------------------------------------------
-- Opening a dispatch
------------------------------------------------------------------------------
select throws_ok(
  $$ select tests.open('req_open', 'AAAA') $$, 'PT409', 'request_not_logged', 'a request still collecting is not dispatched');
insert into tests.ids select 'd1', (tests.open('req', 'K4X9') ->> 'dispatchId')::uuid;
select is(
  (select status || ':' || attempt_no from public.maintenance_dispatches where id = tests.id('d1')), 'sent:1', 'the first attempt is sent');
select throws_ok(
  $$ select tests.open('req', 'B2C3') $$, 'PT409', 'dispatch_open', 'only one open attempt per request');
select is(
  (select array_agg(kind order by created_at, kind) from public.maintenance_dispatch_events where dispatch_id = tests.id('d1')),
  array['approval_requested', 'created', 'sent'], 'opening records created, approval requested, then sent');
select is(
  public.agent_find_dispatch(tests.id('prop_a1'), '{"replyCode":"k4x9"}') ->> 'dispatchId', tests.id('d1')::text,
  'a reply code finds the attempt, any case');
select is(
  public.agent_find_dispatch(tests.id('prop_a1'), jsonb_build_object('tokenHash', encode(extensions.digest('K4X9', 'sha256'), 'hex'))) -> 'request' ->> 'summary',
  'Kitchen tap dripping', 'a link token finds the attempt with its request');
select is(
  public.agent_find_dispatch(tests.id('prop_a1'), '{"address":"+15555550101"}') -> 'request' -> 'details' ->> 'preferredTimes',
  'weekday mornings', 'the sender''s number finds it, with the tenant''s times');
select is(
  public.agent_find_dispatch(tests.id('prop_a2'), '{"replyCode":"K4X9"}'), null, 'a code only works at its own property');
select is(
  public.agent_find_dispatch(tests.id('prop_a1'), '{"address":"+15555550101"}') -> 'request' ->> 'tenantAddress',
  '+15555550200', 'the runtime gets the tenant''s number to send the notice (never shown to the contact)');

------------------------------------------------------------------------------
-- Answers and the visit
------------------------------------------------------------------------------
select throws_ok(
  format($$ select public.agent_update_dispatch(%L, 2, 'scheduled', 'scheduled', '{}', null,
    jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 2 hours', 'noticeHours', 24)) $$, tests.id('d1')),
  'PT409', 'invalid_transition', 'a visit can''t be booked before the job is accepted');
select is(
  public.agent_update_dispatch(tests.id('d1'), 2, 'accepted', 'accepted', '{}', now() + interval '1 day') ->> 'status',
  'accepted', 'YES moves it to accepted');
select throws_ok(
  format($$ select public.agent_update_dispatch(%L, 2, 'accepted', 'time_requested') $$, tests.id('d1')),
  'PT409', 'version_conflict', 'a stale version is a conflict');
select isnt(
  public.agent_update_dispatch(tests.id('d1'), 3, 'accepted', 'time_requested', '{"noticeHours":24}', now() + interval '1 day') ->> 'deadlineAt',
  null, 'an event-only update can keep the deadline');
select is(
  jsonb_array_length(public.agent_maintenance_dispatches(tests.id('prop_a1'))), 1, 'an accepted attempt waiting for a time is still in play');
select throws_ok(
  format($$ select public.agent_update_dispatch(%L, 4, 'accepted', 'time_proposed', '{}', null,
    jsonb_build_object('start', now(), 'end', now() + interval '1 hour', 'noticeHours', 24)) $$, tests.id('d1')),
  'PT422', 'invalid_field', 'a visit only goes with scheduled');
select throws_ok(
  format($$ select public.agent_update_dispatch(%L, 4, 'scheduled', 'scheduled', '{}', null,
    jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '1 day', 'noticeHours', 24)) $$, tests.id('d1')),
  'PT422', 'invalid_field', 'the visit must end after it starts');
select is(
  public.agent_update_dispatch(tests.id('d1'), 4, 'scheduled', 'scheduled', '{"noticeHours":24,"noticeSource":"lease"}', null,
    jsonb_build_object('start', '2026-12-09T08:00:00Z', 'end', '2026-12-09T10:00:00Z', 'noticeHours', 24)) ->> 'noticeHours',
  '24', 'a time is booked with the notice it gave');
select is(
  (select visit_start from public.maintenance_dispatches where id = tests.id('d1')), '2026-12-09T08:00:00Z'::timestamptz,
  'the visit start is stored');
select is(
  public.agent_update_dispatch(tests.id('d1'), 5, null, 'tenant_notified', '{"sent":true}') ->> 'status',
  'scheduled', 'the tenant notice is recorded without moving the status');
select is(
  (select count(*)::int from private.domain_events where aggregate_id = tests.id('d1') and event_type like 'maintenance_dispatch.%'),
  7, 'each step is a domain event (now including the approval request)');
select is(
  (select count(*)::int from public.audit_events where entity_id = tests.id('d1') and safe_metadata::text like '%5555550101%'),
  0, 'the contact''s number never goes in the audit log');

select * from finish();
rollback;
