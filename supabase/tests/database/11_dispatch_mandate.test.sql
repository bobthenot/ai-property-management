-- Standing dispatch mandate (20261208010000): the owner lets urgent and
-- emergency repair jobs go out without a per-job approval. Routine jobs, and
-- urgent ones without a mandate, still wait. All names, numbers and
-- addresses are fictional.
begin;
\ir _helpers.psql

select plan(17);
select tests.setup_fixture();
reset role;

insert into tests.ids values ('req_urgent', gen_random_uuid()), ('req_routine', gen_random_uuid());
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550300', jsonb_build_object(
  'requestId', tests.id('req_urgent'), 'status', 'logged', 'version', 1, 'category', 'plumbing', 'urgency', 'urgent', 'urgencySource', 'rule',
  'summary', 'Kitchen sink leaking', 'language', 'en', 'spaceIds', '[]'::jsonb, 'assetIds', '[]'::jsonb,
  'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T08:00:00Z', 'loggedAt', '2026-12-07T08:05:00Z'));
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550301', jsonb_build_object(
  'requestId', tests.id('req_routine'), 'status', 'logged', 'version', 1, 'category', 'plumbing', 'urgency', 'routine',
  'summary', 'Tap dripping', 'language', 'en', 'spaceIds', '[]'::jsonb, 'assetIds', '[]'::jsonb,
  'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T08:00:00Z', 'loggedAt', '2026-12-07T08:05:00Z'));

-- Opens an attempt and proposes its action; returns the action id.
create function tests.propose(p_request text, p_code text) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_d jsonb;
begin
  v_d := public.agent_open_dispatch(tests.id('prop_a1'), tests.id(p_request), jsonb_build_object(
    'attemptNo', 1, 'contactName', 'Fixture Plumbing', 'method', 'sms', 'address', '+15555550101',
    'status', 'awaiting_owner', 'replyCode', p_code, 'tokenHash', encode(extensions.digest(p_code, 'sha256'), 'hex'),
    'deadlineAt', now() + interval '1 day'));
  return (public.agent_propose_outbound_action(tests.id('prop_a1'), 'contractor_dispatch', 'maintenance_dispatch',
    (v_d ->> 'dispatchId')::uuid, jsonb_build_object('dispatchId', v_d ->> 'dispatchId', 'text', 'Fixture job'), 'Fixture job') ->> 'id')::uuid;
end;
$$;
insert into tests.ids select 'a_urgent', tests.propose('req_urgent', 'U1U1');
insert into tests.ids select 'a_routine', tests.propose('req_routine', 'R1R1');

------------------------------------------------------------------------------
-- Without a mandate, nothing is approved by the runtime
------------------------------------------------------------------------------
select throws_ok(
  format($$ select public.agent_mandate_approve_outbound_action(%L) $$, tests.id('a_urgent')),
  'PT409', 'no_dispatch_mandate', 'no mandate: an urgent job still waits for the owner');

------------------------------------------------------------------------------
-- Granting it: owners only (20261210000000), urgent and emergency only
------------------------------------------------------------------------------
select tests.authenticate_as('viewer');
select throws_ok(
  format($$ select public.set_dispatch_mandate(%L, array['urgent']) $$, tests.id('prop_a1')),
  'PT403', null, 'a viewer cannot grant the mandate');
select tests.clear_claims();
reset role;
select tests.authenticate_as('outsider');
select throws_ok(
  format($$ select public.set_dispatch_mandate(%L, array['urgent']) $$, tests.id('prop_a1')),
  null, null, 'a member of another workspace cannot grant it');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.set_dispatch_mandate(%L, array['routine']) $$, tests.id('prop_a1')),
  'PT422', null, 'routine jobs can never skip approval');
select is(
  public.set_dispatch_mandate(tests.id('prop_a1'), array['emergency', 'urgent', 'urgent']) ->> 'urgencies',
  '["emergency", "urgent"]', 'the owner grants it for urgent and emergency jobs');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.agent_mandate_approve_outbound_action(%L) $$, tests.id('a_urgent')),
  '42501', null, 'a signed-in member cannot call the runtime command');
select throws_ok(
  $$ update public.dispatch_mandates set urgencies = array['urgent'] $$, '42501', null, 'members cannot write mandates directly');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- The runtime approves covered jobs only, recording who granted it
------------------------------------------------------------------------------
select is(
  public.agent_mandate_approve_outbound_action(tests.id('a_urgent')) ->> 'status', 'approved',
  'an urgent job is approved under the mandate');
select is(
  (select decided_by from public.outbound_actions where id = tests.id('a_urgent')), tests.id('user:founder_a'),
  'the approval is recorded as the owner who granted the mandate');
select ok(
  (select decision_note like '%standing rule for urgent repairs%' from public.outbound_actions where id = tests.id('a_urgent')),
  'the decision note names the standing rule');
select ok(
  exists (select 1 from public.maintenance_dispatch_events e join public.outbound_actions a on e.dispatch_id = a.subject_id
           where a.id = tests.id('a_urgent') and e.kind = 'owner_approved' and e.detail ? 'mandate_id'),
  'the dispatch event names the mandate');
select ok(
  exists (select 1 from public.audit_events where entity_id = tests.id('a_urgent') and event_type = 'approval.recorded'),
  'the approval is in the audit trail');
select throws_ok(
  format($$ select public.agent_mandate_approve_outbound_action(%L) $$, tests.id('a_urgent')),
  'PT409', 'action_not_awaiting_approval', 'an action is approved once');
select throws_ok(
  format($$ select public.agent_mandate_approve_outbound_action(%L) $$, tests.id('a_routine')),
  'PT409', 'no_dispatch_mandate', 'a routine job still waits for the owner');

------------------------------------------------------------------------------
-- Withdrawing it
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select is(public.set_dispatch_mandate(tests.id('prop_a1'), array[]::text[]), null, 'the owner withdraws the mandate');
select tests.clear_claims();
reset role;
select is(
  (select count(*)::int from public.dispatch_mandates where property_id = tests.id('prop_a1') and revoked_at is null), 0,
  'no active mandate after withdrawal');
select is(
  (select revoked_by from public.dispatch_mandates where property_id = tests.id('prop_a1')), tests.id('user:founder_a'),
  'the withdrawal records who withdrew it');

select * from finish();
rollback;
