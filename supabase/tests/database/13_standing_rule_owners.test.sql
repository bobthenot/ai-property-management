-- Standing rule hardening (20261210000000, audit M2 and M3): only owners
-- grant the rule, it stops working when its granter is no longer an owner,
-- and a new vendor never silently overwrites a same-name one. All names,
-- numbers and addresses are fictional.
begin;
\ir _helpers.psql

select plan(10);
select tests.setup_fixture();
reset role;

insert into tests.ids values ('req_urgent', gen_random_uuid());
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550300', jsonb_build_object(
  'requestId', tests.id('req_urgent'), 'status', 'logged', 'version', 1, 'category', 'plumbing', 'urgency', 'urgent', 'urgencySource', 'rule',
  'summary', 'Kitchen sink leaking', 'language', 'en', 'spaceIds', '[]'::jsonb, 'assetIds', '[]'::jsonb,
  'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T08:00:00Z', 'loggedAt', '2026-12-07T08:05:00Z'));
insert into tests.ids select 'a_urgent', (public.agent_propose_outbound_action(tests.id('prop_a1'), 'contractor_dispatch', 'maintenance_dispatch',
  (public.agent_open_dispatch(tests.id('prop_a1'), tests.id('req_urgent'), jsonb_build_object(
    'attemptNo', 1, 'contactName', 'Fixture Plumbing', 'method', 'sms', 'address', '+15555550101',
    'status', 'awaiting_owner', 'replyCode', 'U2U2', 'tokenHash', encode(extensions.digest('U2U2', 'sha256'), 'hex'),
    'deadlineAt', now() + interval '1 day')) ->> 'dispatchId')::uuid,
  jsonb_build_object('text', 'Fixture job'), 'Fixture job') ->> 'id')::uuid;

-- Editors cannot grant, but can turn it off.
select tests.authenticate_as('founder_b');
select throws_ok(
  format($$ select public.set_dispatch_mandate(%L, array['urgent']) $$, tests.id('prop_a1')),
  'PT403', null, 'an editor cannot grant the standing rule');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_a');
select ok(public.set_dispatch_mandate(tests.id('prop_a1'), array['urgent']) is not null, 'the owner grants it');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_b');
select is(public.set_dispatch_mandate(tests.id('prop_a1'), array[]::text[]), null, 'an editor can turn it off');
select tests.clear_claims();
reset role;

-- A rule whose granter stops being an owner is revoked and stops working.
select tests.authenticate_as('founder_a');
select ok(public.set_dispatch_mandate(tests.id('prop_a1'), array['urgent']) is not null, 'the owner grants it again');
select tests.clear_claims();
reset role;
update public.workspace_memberships set role = 'owner'
 where user_id = tests.id('user:admin_user');
update public.workspace_memberships set role = 'editor'
 where user_id = tests.id('user:founder_a') and workspace_id = (select workspace_id from public.properties where id = tests.id('prop_a1'));
select is(
  (select count(*)::int from public.dispatch_mandates where property_id = tests.id('prop_a1') and revoked_at is null), 0,
  'demoting the granter revokes their rule');
select ok(
  exists (select 1 from public.audit_events where event_type = 'dispatch_mandate.revoked'
           and safe_metadata ->> 'reason' = 'granter_no_longer_owner'),
  'the revocation is in the audit trail');
select throws_ok(
  format($$ select public.agent_mandate_approve_outbound_action(%L) $$, tests.id('a_urgent')),
  'PT409', 'no_dispatch_mandate', 'the runtime can no longer approve under it');

-- Even a rule left active (inserted behind the commands' back) needs an owner granter.
insert into public.dispatch_mandates (workspace_id, property_id, urgencies, granted_by)
select workspace_id, id, array['urgent'], tests.id('user:founder_a') from public.properties where id = tests.id('prop_a1');
select throws_ok(
  format($$ select public.agent_mandate_approve_outbound_action(%L) $$, tests.id('a_urgent')),
  'PT409', 'no_dispatch_mandate', 'approval checks the granter is still an owner');

-- Vendors: a new contact never overwrites a same-name one.
select tests.authenticate_as('founder_b');
select ok(
  jsonb_array_length(public.save_maintenance_contacts(
    (select workspace_id from public.properties where id = tests.id('prop_a1')),
    jsonb_build_array(jsonb_build_object('name', 'Fixture Sparky', 'allProperties', true,
      'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550170')),
      'services', jsonb_build_array(jsonb_build_object('category', 'electrical')))))) = 1,
  'an editor adds a vendor');
select throws_ok(
  format($$ select public.save_maintenance_contacts(%L, %L) $$,
    (select workspace_id from public.properties where id = tests.id('prop_a1')),
    jsonb_build_array(jsonb_build_object('name', 'fixture sparky', 'allProperties', true,
      'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550171')),
      'services', jsonb_build_array(jsonb_build_object('category', 'plumbing'))))),
  'PT409', 'possible_duplicate', 'a second vendor with the same name is refused, not merged');
select tests.clear_claims();
reset role;

select * from finish();
rollback;
