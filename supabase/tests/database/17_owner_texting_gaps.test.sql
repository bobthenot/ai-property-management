-- Owner texting gaps (20261212010000): looking up a code's item, closing a
-- hand-off once its drafted reply is approved, the read-only property
-- snapshot for questions, and the digest. All names, numbers and addresses
-- are fictional.
begin;
\ir _helpers.psql

select plan(17);
select tests.setup_fixture();
reset role;

-- An enrolled owner phone (as in 13_owner_texting).
create table tests.enrol (name text primary key, body jsonb);
grant insert, select on tests.enrol to authenticated;
select tests.authenticate_as('founder_a');
insert into tests.enrol select 'a', public.start_owner_phone_enrolment(tests.id('ws_a'), '+15555550900');
select tests.clear_claims();
reset role;
select public.agent_confirm_owner_phone(tests.id('prop_a1'), '+15555550900', (select body ->> 'code' from tests.enrol));
insert into tests.ids select 'phone', (select id from public.owner_phones where phone = '+15555550900');

-- A tenant conversation and a hand-off on it.
with e as (
  insert into public.channel_endpoints (workspace_id, property_id, channel, provider, address)
  values (tests.id('ws_a'), tests.id('prop_a1'), 'sms', 'fixture', '+15555550800') returning id)
insert into tests.ids select 'endpoint', id from e;
with c as (
  insert into public.conversations (workspace_id, property_id, endpoint_id, contact_address, channel)
  values (tests.id('ws_a'), tests.id('prop_a1'), tests.id('endpoint'), '+15555550300', 'sms') returning id)
insert into tests.ids select 'conv', id from c;
insert into tests.ids select 'item', (public.agent_open_owner_item(tests.id('prop_a1'), jsonb_build_object(
  'kind', 'lease_question', 'summary', 'Tenant asks if a friend can stay three weeks',
  'conversationId', tests.id('conv'), 'contactAddress', '+15555550300')) -> 'item' ->> 'id')::uuid;
create table tests.codes (name text primary key, code text);
insert into tests.codes select 'item', public.agent_issue_owner_code(tests.id('prop_a1'), tests.id('item'), tests.id('phone')) ->> 'code';

------------------------------------------------------------------------------
-- Looking up a code's item
------------------------------------------------------------------------------
select is(public.agent_owner_code_item(tests.id('prop_a1'), tests.id('phone'), (select code from tests.codes)) -> 'item' ->> 'id',
  tests.id('item')::text, 'a code finds its item');
select is(public.agent_owner_code_item(tests.id('prop_a1'), tests.id('phone'), (select code from tests.codes)) ->> 'role',
  'owner', 'with the member''s role');
select is(public.agent_owner_code_item(tests.id('prop_a1'), tests.id('phone'), 'zzzz') ->> 'status', 'bad_code',
  'a wrong code finds nothing');
select is((select failed_codes from public.owner_phones where id = tests.id('phone')), 1, 'and counts as a failed try');
select is(public.agent_owner_code_item(tests.id('prop_a2'), tests.id('phone'), (select code from tests.codes)) ->> 'status', 'bad_code',
  'a code from one property finds nothing at another');

------------------------------------------------------------------------------
-- A drafted reply: the item waits, then closes once the owner approves it
------------------------------------------------------------------------------
insert into tests.ids select 'draft', (public.agent_propose_outbound_action(tests.id('prop_a1'), 'tenant_message', 'conversation',
  tests.id('conv'), jsonb_build_object('channel', 'sms', 'to', '+15555550300', 'text', 'Your landlord says three weeks is fine.',
  'ownerItemId', tests.id('item')), 'Reply to the tenant, written from the owner''s instruction', now() + interval '1 day') ->> 'id')::uuid;
select is((select (e ->> 'draftPending')::boolean from jsonb_array_elements(public.agent_owner_open_items(tests.id('prop_a1'))) e
            where e ->> 'id' = tests.id('item')::text), true, 'open items show a draft is waiting');
select is(public.agent_owner_close_drafted(tests.id('prop_a1')), 0, 'nothing closes before the owner approves the draft');
select tests.authenticate_as('founder_a');
select public.decide_outbound_action(tests.id('draft'), 1, 'approve',
  (select payload_sha256 from public.outbound_actions where id = tests.id('draft')));
select tests.clear_claims();
reset role;
select is(public.agent_owner_close_drafted(tests.id('prop_a1')), 1, 'once approved, the hand-off closes');
select is((select status from public.owner_inbox_items where id = tests.id('item')), 'closed', 'as closed');

------------------------------------------------------------------------------
-- The snapshot for questions: this property only, no contact details
------------------------------------------------------------------------------
select public.agent_open_owner_item(tests.id('prop_a2'), jsonb_build_object('kind', 'general', 'summary', 'Other property: gate broken'));
select public.agent_open_owner_item(tests.id('prop_a1'), jsonb_build_object('kind', 'general', 'summary', 'This property: bins question'));
select ok(public.agent_owner_snapshot(tests.id('prop_a1'))::text like '%bins question%', 'the snapshot has this property''s items');
select ok(public.agent_owner_snapshot(tests.id('prop_a1'))::text not like '%gate broken%', 'and nothing from another property');
select ok(public.agent_owner_snapshot(tests.id('prop_a1'))::text not like '%+1555555%', 'and no phone numbers');

------------------------------------------------------------------------------
-- The digest
------------------------------------------------------------------------------
select is((public.agent_owner_digest(tests.id('prop_a1'), now() - interval '7 days') ->> 'handedToOwner')::int, 2,
  'the digest counts what was handed to the owner');
select throws_ok(format($$ select public.agent_owner_digest(%L, now() + interval '1 day') $$, tests.id('prop_a1')),
  'PT422', null, 'a digest from the future is refused');
select is(jsonb_array_length(public.agent_owner_digest_recipients(tests.id('prop_a1'))), 1, 'linked phones get the digest');
select public.agent_mark_owner_digest(tests.id('prop_a1'), tests.id('phone'));
select isnt((select last_digest_at from public.owner_phones where id = tests.id('phone')), null, 'each send is recorded');

select tests.authenticate_as('founder_a');
select throws_ok(format($$ select public.agent_owner_snapshot(%L) $$, tests.id('prop_a1')),
  '42501', null, 'a signed-in member cannot call the runtime snapshot');
select tests.clear_claims();
reset role;

select * from finish();
rollback;
