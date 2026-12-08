-- Tenant notices by text (20261211020000): the owner drafts a notice, the
-- database works out who gets it (leaving out opted-out numbers), and the
-- owner approves the exact texts. All names and numbers are fictional.
begin;
\ir _helpers.psql

select plan(16);
select tests.setup_fixture();
reset role;

-- Two active tenancies with one tenant number each, a third that opted out.
insert into tests.ids values ('t1', gen_random_uuid()), ('t2', gen_random_uuid()), ('p1', gen_random_uuid()), ('p2', gen_random_uuid()),
  ('p3', gen_random_uuid()), ('lv1', gen_random_uuid()), ('lv2', gen_random_uuid()), ('ep', gen_random_uuid());
insert into public.tenancies (id, workspace_id, property_id, label, status, start_on, activated_at) values
  (tests.id('t1'), tests.id('ws_a'), tests.id('prop_a1'), 'Room A (fictional)', 'active', '2026-01-01', now()),
  (tests.id('t2'), tests.id('ws_a'), tests.id('prop_a1'), 'Room B (fictional)', 'active', '2026-01-01', now());
-- Lease documents are not what this test is about: the transaction rolls back.
alter table public.lease_versions drop constraint lease_versions_source_document_required;
insert into public.lease_versions (id, workspace_id, property_id, tenancy_id, version_no, title, source_sha256) values
  (tests.id('lv1'), tests.id('ws_a'), tests.id('prop_a1'), tests.id('t1'), 1, 'Lease A', repeat('a', 64)),
  (tests.id('lv2'), tests.id('ws_a'), tests.id('prop_a1'), tests.id('t2'), 1, 'Lease B', repeat('b', 64));
insert into public.parties (id, workspace_id, kind, display_name) values
  (tests.id('p1'), tests.id('ws_a'), 'person', 'Tenant One'),
  (tests.id('p2'), tests.id('ws_a'), 'person', 'Tenant Two'),
  (tests.id('p3'), tests.id('ws_a'), 'person', 'Tenant Three');
insert into public.tenancy_participants (workspace_id, property_id, tenancy_id, party_id, role, effective_from, introduced_by_lease_version_id) values
  (tests.id('ws_a'), tests.id('prop_a1'), tests.id('t1'), tests.id('p1'), 'leaseholder', '2026-01-01', tests.id('lv1')),
  (tests.id('ws_a'), tests.id('prop_a1'), tests.id('t1'), tests.id('p3'), 'co_tenant', '2026-01-01', tests.id('lv1')),
  (tests.id('ws_a'), tests.id('prop_a1'), tests.id('t2'), tests.id('p2'), 'leaseholder', '2026-01-01', tests.id('lv2'));
insert into public.channel_contacts (workspace_id, property_id, channel, address, role, party_id, language) values
  (tests.id('ws_a'), tests.id('prop_a1'), 'sms', '+15555550911', 'tenant', tests.id('p1'), null),
  (tests.id('ws_a'), tests.id('prop_a1'), 'sms', '+15555550912', 'tenant', tests.id('p2'), 'es'),
  (tests.id('ws_a'), tests.id('prop_a1'), 'sms', '+15555550913', 'tenant', tests.id('p3'), null);
insert into public.channel_endpoints (id, workspace_id, property_id, channel, provider, address)
values (tests.id('ep'), tests.id('ws_a'), tests.id('prop_a1'), 'sms', 'telnyx', '+15555550900');
insert into public.sms_consent_events (workspace_id, property_id, endpoint_id, contact_address, status, method, occurred_at)
values (tests.id('ws_a'), tests.id('prop_a1'), tests.id('ep'), '+15555550913', 'opted_out', 'keyword', now());

create table tests.b (name text primary key, body jsonb);
grant select, insert on tests.b to authenticated;

select tests.authenticate_as('viewer');
select throws_ok(
  format($$ select public.create_notice_broadcast(%L, 'water_off', '{"scope":"property"}', '{"en":"Water off"}') $$, tests.id('prop_a1')),
  null, null, 'a viewer cannot draft a notice');
select tests.clear_claims();
reset role;

select tests.authenticate_as('founder_b');
insert into tests.b select 'all', public.create_notice_broadcast(tests.id('prop_a1'), 'water_off', '{"scope":"property"}',
  jsonb_build_object('en', 'Water off Tue 9 to 12.', 'es', 'Agua cortada el martes de 9 a 12.'));
insert into tests.b select 'one', public.create_notice_broadcast(tests.id('prop_a1'), 'house_rule_reminder',
  jsonb_build_object('scope', 'tenancies', 'ids', jsonb_build_array(tests.id('t2'))), '{"en":"Quiet hours are 10pm to 8am."}');
select tests.clear_claims();
reset role;

select is((select jsonb_array_length(body -> 'recipients') from tests.b where name = 'all'), 3, 'the whole property reaches every tenant number');
select is((select count(*)::int from public.notice_recipients r join tests.b on (tests.b.body ->> 'id')::uuid = r.broadcast_id
           where tests.b.name = 'all' and r.outcome = 'skipped_opted_out' and r.contact_address = '+15555550913'), 1,
  'a number that texted STOP is left out and shown');
select is((select language from public.notice_recipients where contact_address = '+15555550912'
           and broadcast_id = (select (body ->> 'id')::uuid from tests.b where name = 'all')), 'es', 'a Spanish-speaking tenant gets the Spanish text');
select is((select jsonb_array_length(body -> 'recipients') from tests.b where name = 'one'), 1, 'one tenancy reaches only its tenant');
select is((select count(*)::int from public.outbound_actions where kind = 'tenant_notice'), 0, 'a draft sends nothing');

select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.approve_notice_broadcast(%L, %L) $$, (select body ->> 'id' from tests.b where name = 'all'),
    jsonb_build_object('en', encode(sha256(convert_to('Water off Wed 9 to 12.', 'UTF8')), 'hex'),
                       'es', encode(sha256(convert_to('Agua cortada el martes de 9 a 12.', 'UTF8')), 'hex'))::text),
  null, null, 'approval of a text the owner did not see is refused');
insert into tests.b select 'approved', public.approve_notice_broadcast((select (body ->> 'id')::uuid from tests.b where name = 'all'),
  jsonb_build_object('en', encode(sha256(convert_to('Water off Tue 9 to 12.', 'UTF8')), 'hex'),
                     'es', encode(sha256(convert_to('Agua cortada el martes de 9 a 12.', 'UTF8')), 'hex')));
select tests.clear_claims();
reset role;

select is((select body ->> 'status' from tests.b where name = 'approved'), 'approved', 'the owner approves the exact texts');
select is((select count(*)::int from public.outbound_actions where kind = 'tenant_notice' and status = 'approved'), 2,
  'one approved action per tenant who gets it');
select is((select count(distinct execution_key)::int from public.outbound_actions where kind = 'tenant_notice'), 2, 'each with its own execution key');
select is((select payload ->> 'text' from public.outbound_actions a join public.notice_recipients r on r.action_id = a.id
           where r.contact_address = '+15555550912'), 'Agua cortada el martes de 9 a 12.', 'the action carries the approved text in the tenant''s language');
select is((select decided_by from public.outbound_actions where kind = 'tenant_notice' limit 1), tests.id('user:founder_a'),
  'the approval is the owner''s');

-- The executor confirms one: the recipient is marked sent and the agent sees it.
update public.outbound_actions set status = 'executing', execution_started_at = now(), provider = 'fake'
 where id = (select action_id from public.notice_recipients where contact_address = '+15555550911');
update public.outbound_actions set status = 'confirmed', outcome_at = now()
 where id = (select action_id from public.notice_recipients where contact_address = '+15555550911');
select is((select outcome from public.notice_recipients where contact_address = '+15555550911'), 'sent', 'a confirmed send marks the tenant as sent');
select is(public.agent_recent_notice(tests.id('prop_a1'), '+15555550911') ->> 'text', 'Water off Tue 9 to 12.',
  'the agent sees the notice the tenant just got');
select is(public.agent_recent_notice(tests.id('prop_a1'), '+15555550912'), null, 'nothing for a tenant whose text has not gone yet');

select tests.authenticate_as('outsider');
select is((select count(*)::int from public.notice_broadcasts), 0, 'another workspace sees no notices');
select tests.clear_claims();
reset role;

select * from finish();
rollback;
