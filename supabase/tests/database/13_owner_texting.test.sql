-- Owner texting (20261210010000): members enrol a phone, the agent texts them
-- open items with a 4-digit reply code, and a reply acts as that member with
-- their app role. All names, numbers and addresses are fictional.
begin;
\ir _helpers.psql

select plan(32);
select tests.setup_fixture();
reset role;

------------------------------------------------------------------------------
-- Enrolment: the app shows a 6-digit code, the member texts it from the phone
------------------------------------------------------------------------------
create table tests.enrol (name text primary key, body jsonb);
grant insert, select on tests.enrol to authenticated;
select tests.authenticate_as('founder_a');
insert into tests.enrol select 'founder_a', public.start_owner_phone_enrolment(tests.id('ws_a'), '+15555550900');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_b');
insert into tests.enrol select 'founder_b', public.start_owner_phone_enrolment(tests.id('ws_a'), '+15555550901');
select tests.clear_claims();
reset role;

select ok((select body ->> 'code' from tests.enrol where name = 'founder_a') ~ '^[0-9]{6}$', 'enrolment returns a 6-digit code once');
select is((select count(*)::int from public.owner_phones where phone = '+15555550900' and enrol_code_hash is not null
           and enrol_code_hash <> (select body ->> 'code' from tests.enrol where name = 'founder_a')), 1,
  'only a hash of the code is stored');

select tests.authenticate_as('outsider');
select throws_ok(
  format($$ select public.start_owner_phone_enrolment(%L, '+15555550902') $$, tests.id('ws_a')),
  null, null, 'a member of another workspace cannot enrol a phone in it');
select tests.clear_claims();
reset role;

select is(public.agent_confirm_owner_phone(tests.id('prop_a1'), '+15555550900', '000000') ->> 'status', 'bad_code',
  'a wrong enrolment code is refused');
select is(public.agent_confirm_owner_phone(tests.id('prop_a1'), '+15555550900',
  (select body ->> 'code' from tests.enrol where name = 'founder_a')) ->> 'status', 'active', 'the right code activates the phone');
select is(public.agent_confirm_owner_phone(tests.id('prop_a1'), '+15555550901',
  (select body ->> 'code' from tests.enrol where name = 'founder_b')) ->> 'status', 'active', 'an editor can enrol too');

------------------------------------------------------------------------------
-- Sender lookup: by number, inside the property's workspace only
------------------------------------------------------------------------------
select is(public.agent_owner_sender(tests.id('prop_a1'), '+15555550900') ->> 'role', 'owner', 'the owner phone is recognised');
select is(public.agent_owner_sender(tests.id('prop_a1'), '+15555550999'), null, 'an unknown number is not an owner');
select is(public.agent_owner_sender(tests.id('prop_b1'), '+15555550900'), null,
  'the same phone texting another workspace''s line is not an owner there');
select is((select count(*)::int from jsonb_array_elements(public.agent_owner_approvers(tests.id('prop_a1')))), 1,
  'only owners and admins are approvers (the editor is left out)');

select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.agent_owner_sender(%L, '+15555550900') $$, tests.id('prop_a1')),
  '42501', null, 'a signed-in member cannot call the runtime lookup');
select throws_ok(
  format($$ select public.agent_owner_decide(%L, gen_random_uuid(), '1234', 'approve', null, null) $$, tests.id('prop_a1')),
  '42501', null, 'a signed-in member cannot call the decision command');
select throws_ok($$ select count(*) from public.owner_reply_codes $$, '42501', null, 'members cannot read reply codes');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- A repair job waiting for approval becomes a texted item
------------------------------------------------------------------------------
insert into tests.ids values ('req', gen_random_uuid());
select public.agent_save_maintenance_request(tests.id('prop_a1'), '+15555550300', jsonb_build_object(
  'requestId', tests.id('req'), 'status', 'logged', 'version', 1, 'category', 'plumbing', 'urgency', 'routine',
  'summary', 'Tap dripping', 'language', 'en', 'spaceIds', '[]'::jsonb, 'assetIds', '[]'::jsonb,
  'openedAt', '2026-12-07T08:00:00Z', 'updatedAt', '2026-12-07T08:00:00Z', 'loggedAt', '2026-12-07T08:05:00Z'));
create function tests.propose_job() returns uuid
language plpgsql set search_path = '' as $$
declare
  v_d jsonb;
begin
  v_d := public.agent_open_dispatch(tests.id('prop_a1'), tests.id('req'), jsonb_build_object(
    'attemptNo', 1, 'contactName', 'Fixture Plumbing', 'method', 'sms', 'address', '+15555550101',
    'status', 'awaiting_owner', 'replyCode', 'R1R1', 'tokenHash', encode(extensions.digest('R1R1', 'sha256'), 'hex'),
    'deadlineAt', now() + interval '1 day'));
  return (public.agent_propose_outbound_action(tests.id('prop_a1'), 'contractor_dispatch', 'maintenance_dispatch',
    (v_d ->> 'dispatchId')::uuid, jsonb_build_object('dispatchId', v_d ->> 'dispatchId', 'text', 'Fixture job'),
    'Send the dripping tap to Fixture Plumbing') ->> 'id')::uuid;
end;
$$;
insert into tests.ids select 'action', tests.propose_job();

select is(public.agent_sync_owner_approvals(tests.id('prop_a1')), 1, 'the waiting job opens one owner item');
select is(public.agent_sync_owner_approvals(tests.id('prop_a1')), 0, 'syncing again opens no duplicate');
insert into tests.ids select 'item', (select id from public.owner_inbox_items where subject_id = tests.id('action'));
select is((select e ->> 'actionKind' from jsonb_array_elements(public.agent_owner_open_items(tests.id('prop_a1'))) e
            where e ->> 'id' = tests.id('item')::text), 'contractor_dispatch', 'open items show what will be sent');

insert into tests.ids select 'phone_a', (select id from public.owner_phones where phone = '+15555550900');
insert into tests.ids select 'phone_b', (select id from public.owner_phones where phone = '+15555550901');
create table tests.codes (name text primary key, code text);
insert into tests.codes select 'a', public.agent_issue_owner_code(tests.id('prop_a1'), tests.id('item'), tests.id('phone_a')) ->> 'code';
insert into tests.codes select 'b', public.agent_issue_owner_code(tests.id('prop_a1'), tests.id('item'), tests.id('phone_b')) ->> 'code';
select ok((select code from tests.codes where name = 'a') ~ '^[0-9]{4}$', 'a 4-digit reply code is issued');

select is(public.agent_owner_decide(tests.id('prop_a1'), tests.id('phone_b'), (select code from tests.codes where name = 'b'),
  'approve', null, null) ->> 'status', 'forbidden', 'an editor cannot approve by text, as in the app');
select is(public.agent_owner_decide(tests.id('prop_a1'), tests.id('phone_a'), (select code from tests.codes where name = 'b'),
  'approve', null, null) ->> 'status', 'bad_code', 'another phone''s code does not work');
select is(public.agent_owner_decide(tests.id('prop_a1'), tests.id('phone_a'), (select code from tests.codes where name = 'a'),
  'approve', null, null) ->> 'status', 'ok', 'the owner''s code approves the job');
select is((select status from public.outbound_actions where id = tests.id('action')), 'approved', 'the job is approved');
select is((select decided_by from public.outbound_actions where id = tests.id('action')), tests.id('user:founder_a'),
  'the approval is recorded as the owner''s own');
select is((select status from public.owner_inbox_items where id = tests.id('item')), 'closed', 'the item is closed');
select is(public.agent_owner_decide(tests.id('prop_a1'), tests.id('phone_a'), (select code from tests.codes where name = 'a'),
  'approve', null, null) ->> 'status', 'bad_code', 'a used code cannot be replayed');
select ok(exists (select 1 from public.audit_events where event_type = 'owner_text.decision' and entity_id = tests.id('item')
                    and actor_user_id = tests.id('user:founder_a')), 'the decision is in the audit trail');
select is(coalesce(nullif(current_setting('request.jwt.claims', true), ''), 'none'), 'none',
  'acting as the owner does not leak past the command');

------------------------------------------------------------------------------
-- A tenant question handed to the owner, answered in the owner's own words
------------------------------------------------------------------------------
with e as (
  insert into public.channel_endpoints (workspace_id, property_id, channel, provider, address)
  values (tests.id('ws_a'), tests.id('prop_a1'), 'sms', 'fixture', '+15555550800') returning id)
insert into tests.ids select 'endpoint', id from e;
with c as (
  insert into public.conversations (workspace_id, property_id, endpoint_id, contact_address, channel)
  values (tests.id('ws_a'), tests.id('prop_a1'), tests.id('endpoint'), '+15555550300', 'sms') returning id)
insert into tests.ids select 'conv', id from c;

create table tests.handoff (n int primary key, body jsonb);
insert into tests.handoff select 1, public.agent_open_owner_item(tests.id('prop_a1'), jsonb_build_object(
  'kind', 'lease_question', 'summary', 'Tenant asks if a friend can stay for three weeks', 'urgency', 'routine',
  'conversationId', tests.id('conv'), 'contactAddress', '+15555550300', 'tenantPromise', 'I''ll check with the owner'));
insert into tests.handoff select 2, public.agent_open_owner_item(tests.id('prop_a1'), jsonb_build_object(
  'kind', 'lease_question', 'summary', 'Tenant asks again about the friend staying', 'urgency', 'today',
  'conversationId', tests.id('conv'), 'contactAddress', '+15555550300'));
select is((select (body ->> 'created')::boolean from tests.handoff where n = 1), true, 'a hand-off opens an owner item');
select is((select body -> 'item' ->> 'urgency' from tests.handoff where n = 2), 'today',
  'the tenant asking again does not open a second item, and can raise its urgency');
insert into tests.ids select 'q', (select (body -> 'item' ->> 'id')::uuid from tests.handoff where n = 1);

insert into tests.codes select 'q', public.agent_issue_owner_code(tests.id('prop_a1'), tests.id('q'), tests.id('phone_a')) ->> 'code';
select is(public.agent_owner_decide(tests.id('prop_a1'), tests.id('phone_a'), (select code from tests.codes where name = 'q'),
  'reply', 'Sure, three weeks is fine. Just let me know their name.', null) ->> 'status', 'ok', 'the owner replies by text');
select is((select payload ->> 'text' from public.outbound_actions
            where kind = 'tenant_message' and subject_id = tests.id('conv') and status = 'approved'),
  'Sure, three weeks is fine. Just let me know their name.', 'the tenant gets the owner''s exact words, approved as the owner');

-- Wrong codes lock the phone for an hour.
select public.agent_owner_decide(tests.id('prop_a1'), tests.id('phone_a'), '0000', 'approve', null, null) from generate_series(1, 4);
select is(public.agent_owner_decide(tests.id('prop_a1'), tests.id('phone_a'), '0000', 'approve', null, null) ->> 'status',
  'locked', 'five wrong codes lock the phone');

-- Members see their own workspace's items, and nobody else's.
select tests.authenticate_as('outsider');
select is((select count(*)::int from public.owner_inbox_items), 0, 'another workspace sees no owner items');
select tests.clear_claims();
reset role;

select * from finish();
rollback;
