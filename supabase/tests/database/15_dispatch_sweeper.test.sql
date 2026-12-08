-- No stuck dispatches (20261210300000, audit H2 and M10): an interrupted send
-- becomes "unknown" for the owner to settle, an attempt never put to the owner
-- is closed, and a confirmed send gets its reply deadline from the database.
-- All names, numbers and addresses are fictional.
begin;
\ir _helpers.psql

select plan(10);
select tests.setup_fixture();
reset role;

insert into tests.ids values ('req_stuck', gen_random_uuid()), ('req_orphan', gen_random_uuid());
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550320', jsonb_build_object(
  'requestId', tests.id('req_stuck'), 'status', 'logged', 'version', 1, 'category', 'plumbing', 'urgency', 'urgent',
  'urgencySource', 'rule', 'summary', 'Pipe leaking under the sink', 'language', 'en', 'spaceIds', '[]'::jsonb, 'assetIds', '[]'::jsonb,
  'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T08:00:00Z', 'loggedAt', '2026-12-07T08:05:00Z'));
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550321', jsonb_build_object(
  'requestId', tests.id('req_orphan'), 'status', 'logged', 'version', 1, 'category', 'plumbing', 'urgency', 'routine',
  'summary', 'Cupboard door loose', 'language', 'en', 'spaceIds', '[]'::jsonb, 'assetIds', '[]'::jsonb,
  'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T08:00:00Z', 'loggedAt', '2026-12-07T08:05:00Z'));

-- An urgent send approved under the rule, started, then the runtime stopped.
insert into tests.ids select 'd_stuck', (public.agent_open_dispatch(tests.id('prop_a1'), tests.id('req_stuck'), jsonb_build_object(
    'attemptNo', 1, 'contactName', 'Fixture Plumbing', 'method', 'sms', 'address', '+15555550101',
    'status', 'awaiting_owner', 'replyCode', 'S7S7', 'tokenHash', encode(extensions.digest('S7S7', 'sha256'), 'hex'),
    'deadlineAt', now() + interval '1 day')) ->> 'dispatchId')::uuid;
insert into tests.ids select 'a_stuck', (public.agent_propose_outbound_action(tests.id('prop_a1'), 'contractor_dispatch', 'maintenance_dispatch',
  tests.id('d_stuck'), jsonb_build_object('text', 'Fixture job'), 'Fixture job') ->> 'id')::uuid;
select tests.authenticate_as('founder_a');
select public.set_dispatch_mandate(tests.id('prop_a1'), array['urgent']);
select tests.clear_claims();
reset role;
select public.agent_mandate_approve_outbound_action(tests.id('a_stuck'));
select public.agent_begin_outbound_action(tests.id('a_stuck'),
  (select payload_sha256 from public.outbound_actions where id = tests.id('a_stuck')), 'telnyx');

-- An attempt opened, but the runtime stopped before asking for approval.
insert into tests.ids select 'd_orphan', (public.agent_open_dispatch(tests.id('prop_a1'), tests.id('req_orphan'), jsonb_build_object(
    'attemptNo', 1, 'contactName', 'Fixture Handy', 'method', 'sms', 'address', '+15555550102',
    'status', 'awaiting_owner', 'replyCode', 'O8O8', 'tokenHash', encode(extensions.digest('O8O8', 'sha256'), 'hex'),
    'deadlineAt', now() + interval '1 day')) ->> 'dispatchId')::uuid;

select is(jsonb_array_length(public.agent_sweep_stuck_dispatches(tests.id('prop_a1')) -> 'unknownActions'), 0,
  'nothing is swept while it is still recent');

-- Age them (bypassing the immutable-column triggers, test only).
set local session_replication_role = replica;
update public.outbound_actions set execution_started_at = now() - interval '20 minutes' where id = tests.id('a_stuck');
update public.maintenance_dispatches set created_at = now() - interval '20 minutes' where id = tests.id('d_orphan');
set local session_replication_role = origin;

create temp table sweep as select public.agent_sweep_stuck_dispatches(tests.id('prop_a1')) as r;
select is((select r -> 'unknownActions' -> 0 ->> 'actionId' from sweep), tests.id('a_stuck')::text, 'the interrupted send is reported');
select is((select r -> 'unknownActions' -> 0 -> 'dispatch' ->> 'dispatchId' from sweep), tests.id('d_stuck')::text, 'with its dispatch');
select is((select status from public.outbound_actions where id = tests.id('a_stuck')), 'unknown', 'and is now unknown');
select is((select r -> 'orphanedDispatches' -> 0 ->> 'dispatchId' from sweep), tests.id('d_orphan')::text, 'the attempt never put to the owner is reported');
select is((select status from public.maintenance_dispatches where id = tests.id('d_orphan')), 'failed', 'and closed, so a new attempt can open');
select is(public.agent_sweep_stuck_dispatches(tests.id('prop_a1')),
  jsonb_build_object('unknownActions', '[]'::jsonb, 'orphanedDispatches', '[]'::jsonb), 'each is reported once');

-- The owner confirms the contractor got it: the reply deadline starts now (M10).
select tests.authenticate_as('founder_b');
select public.decide_outbound_action(tests.id('a_stuck'),
  (select version from public.outbound_actions where id = tests.id('a_stuck')), 'confirm_sent');
select tests.clear_claims();
reset role;
select is((select status from public.maintenance_dispatches where id = tests.id('d_stuck')), 'sent', 'the confirmed attempt is sent');
select ok((select deadline_at between now() + interval '119 minutes' and now() + interval '121 minutes'
             from public.maintenance_dispatches where id = tests.id('d_stuck')),
  'an urgent job gets two hours from the confirmation to answer');

select tests.authenticate_as('founder_a');
select throws_ok(format($$ select public.agent_sweep_stuck_dispatches(%L) $$, tests.id('prop_a1')),
  '42501', null, 'members cannot run the sweeper');
select tests.clear_claims();
reset role;

select * from finish();
rollback;
