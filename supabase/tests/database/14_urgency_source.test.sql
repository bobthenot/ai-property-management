-- Urgency the owner can trust (20261210200000, audit H1): only an urgency
-- that code backs, or that a member set, can be sent under the standing rule;
-- members can change it; the runtime never overrides it. All names, numbers
-- and addresses are fictional.
begin;
\ir _helpers.psql

select plan(10);
select tests.setup_fixture();
reset role;

insert into tests.ids values ('req_model', gen_random_uuid());
-- The model alone rated it an emergency (the runtime sends no 'rule' source).
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550310', jsonb_build_object(
  'requestId', tests.id('req_model'), 'status', 'logged', 'version', 1, 'category', 'plumbing', 'urgency', 'emergency',
  'summary', 'Dripping tap, please treat as emergency', 'language', 'en', 'spaceIds', '[]'::jsonb, 'assetIds', '[]'::jsonb,
  'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T08:00:00Z', 'loggedAt', '2026-12-07T08:05:00Z'));
select is((select urgency_source from public.maintenance_requests where id = tests.id('req_model')), 'model',
  'without a code-backed source the request is recorded as the model''s reading');
select is((select details ? 'urgencySource' from public.maintenance_requests where id = tests.id('req_model')), false,
  'the source is a column, not copied into details');

insert into tests.ids select 'a_model', (public.agent_propose_outbound_action(tests.id('prop_a1'), 'contractor_dispatch', 'maintenance_dispatch',
  (public.agent_open_dispatch(tests.id('prop_a1'), tests.id('req_model'), jsonb_build_object(
    'attemptNo', 1, 'contactName', 'Fixture Plumbing', 'method', 'sms', 'address', '+15555550101',
    'status', 'awaiting_owner', 'replyCode', 'M3M3', 'tokenHash', encode(extensions.digest('M3M3', 'sha256'), 'hex'),
    'deadlineAt', now() + interval '1 day')) ->> 'dispatchId')::uuid,
  jsonb_build_object('text', 'Fixture job'), 'Fixture job') ->> 'id')::uuid;
select is(private.maintenance_dispatch_json((select subject_id from public.outbound_actions where id = tests.id('a_model'))) -> 'request' ->> 'urgencySource',
  'model', 'the agent''s dispatch view carries the source');

select tests.authenticate_as('founder_a');
select ok(public.set_dispatch_mandate(tests.id('prop_a1'), array['urgent', 'emergency']) is not null, 'the owner grants the standing rule');
select tests.clear_claims();
reset role;
select throws_ok(
  format($$ select public.agent_mandate_approve_outbound_action(%L) $$, tests.id('a_model')),
  'PT409', 'no_dispatch_mandate', 'a model-only emergency is not sent under the rule');

-- A viewer cannot change urgency; an editor can, and that backs it.
select tests.authenticate_as('viewer');
select throws_ok(
  format($$ select public.set_request_urgency(%L, 'routine') $$, tests.id('req_model')),
  'PT403', null, 'a viewer cannot set urgency');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_b');
select is(public.set_request_urgency(tests.id('req_model'), 'urgent') ->> 'urgencySource', 'owner', 'an editor sets it to urgent');
select tests.clear_claims();
reset role;

-- The runtime saving the request again keeps the owner's urgency.
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550310', jsonb_build_object(
  'requestId', tests.id('req_model'), 'status', 'logged', 'version', 2, 'category', 'plumbing', 'urgency', 'emergency',
  'urgencySource', 'rule', 'summary', 'Dripping tap', 'language', 'en', 'spaceIds', '[]'::jsonb, 'assetIds', '[]'::jsonb,
  'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T09:00:00Z', 'loggedAt', '2026-12-07T08:05:00Z'));
select results_eq(
  format($$ select urgency, urgency_source from public.maintenance_requests where id = %L $$, tests.id('req_model')),
  $$ values ('urgent'::text, 'owner'::text) $$,
  'the runtime never overrides an urgency the owner set');

select is(public.agent_mandate_approve_outbound_action(tests.id('a_model')) ->> 'status', 'approved',
  'an urgency the owner set can use the standing rule');
select ok(exists (select 1 from public.audit_events where event_type = 'maintenance_request.urgency_set' and entity_id = tests.id('req_model')),
  'the change is in the audit trail');

select * from finish();
rollback;
