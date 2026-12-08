-- Tenant cases from the SMS agent (20261211030000-050000): complaints,
-- move-outs and renewal requests. All names and numbers are fictional.
begin;
\ir _helpers.psql

select plan(27);
select tests.setup_fixture();
reset role;

------------------------------------------------------------------------------
-- Complaints
------------------------------------------------------------------------------
create table tests.r (name text primary key, body jsonb);
grant select, insert on tests.r to authenticated;

insert into tests.r select 'c1', public.agent_open_complaint(tests.id('prop_a1'), jsonb_build_object(
  'contactAddress', '+15555550601', 'category', 'noise', 'summary', 'Loud music upstairs after midnight.', 'happeningNow', true));
insert into tests.r select 'c2', public.agent_open_complaint(tests.id('prop_a1'), jsonb_build_object(
  'contactAddress', '+15555550601', 'category', 'noise', 'summary', 'Music again tonight.'));
insert into tests.r select 'c3', public.agent_open_complaint(tests.id('prop_a1'), jsonb_build_object(
  'contactAddress', '+15555550602', 'category', 'noise', 'summary', 'Noise from the flat above.'));

select is((select body ->> 'created' from tests.r where name = 'c1'), 'true', 'a first report opens a complaint');
select is((select body ->> 'created' from tests.r where name = 'c2'), 'false', 'a repeat within 14 days joins the open complaint');
select is((select (body -> 'complaint' ->> 'reportCount')::int from tests.r where name = 'c2'), 2, 'the repeat is counted');
select is((select (body ->> 'otherReporters')::int from tests.r where name = 'c3'), 1,
  'another tenant''s report is shown as a count');
select ok(not ((select body from tests.r where name = 'c3')::text like '%+15555550601%'),
  'the other reporter''s number is never returned');
select is((select (body -> 'complaint' ->> 'protectedUntil')::date from tests.r where name = 'c1'), (now() + interval '6 months')::date,
  'a complaint is protected activity for 6 months');
select is((select count(*)::int from public.tenant_complaint_events where complaint_id = (select (body -> 'complaint' ->> 'id')::uuid from tests.r where name = 'c1')),
  2, 'reports are kept as events');
select throws_ok(
  format($$ select public.agent_open_complaint(%L, '{"contactAddress":"+15555550603","category":"gossip","summary":"x"}'::jsonb) $$, tests.id('prop_a1')),
  null, null, 'an unknown category is refused');
select throws_ok(
  format($$ select public.agent_complaint_status(%L, %L, '+15555550602') $$, tests.id('prop_a1'),
    (select body -> 'complaint' ->> 'id' from tests.r where name = 'c1')),
  null, null, 'another number cannot read a tenant''s complaint status');

select tests.authenticate_as('viewer');
select throws_ok(
  format($$ select public.update_complaint(%L, 'resolved') $$, (select body -> 'complaint' ->> 'id' from tests.r where name = 'c1')),
  null, null, 'a viewer cannot change a complaint');
select tests.clear_claims();
reset role;
select tests.authenticate_as('outsider');
select is((select count(*)::int from public.tenant_complaints), 0, 'another workspace sees no complaints');
select throws_ok(
  format($$ select public.agent_open_complaint(%L, '{"contactAddress":"+1555","category":"noise","summary":"x"}'::jsonb) $$, tests.id('prop_a1')),
  '42501', null, 'a signed-in member cannot call the agent command');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_b');
select is(public.update_complaint((select (body -> 'complaint' ->> 'id')::uuid from tests.r where name = 'c1'), 'resolved', 'Spoke to them') ->> 'status',
  'resolved', 'an editor resolves a complaint');
select tests.clear_claims();
reset role;
select is((select body ->> 'created' from tests.r where name = 'c1'), 'true', 'fixture intact');
insert into tests.r select 'c4', public.agent_open_complaint(tests.id('prop_a1'), jsonb_build_object(
  'contactAddress', '+15555550601', 'category', 'noise', 'summary', 'It started again.'));
select is((select body ->> 'created' from tests.r where name = 'c4'), 'true', 'a report after the complaint was resolved opens a new one');

------------------------------------------------------------------------------
-- Move-outs
------------------------------------------------------------------------------
insert into tests.ids values ('tenancy', gen_random_uuid());
insert into public.tenancies (id, workspace_id, property_id, label, status, start_on, activated_at)
values (tests.id('tenancy'), tests.id('ws_a'), tests.id('prop_a1'), 'Room A (fictional)', 'active', '2026-01-01', now());

insert into tests.r select 'm1', public.agent_open_move_out(tests.id('prop_a1'), jsonb_build_object(
  'contactAddress', '+15555550701', 'requestedDate', '2027-03-31', 'earliestValidDate', '2027-03-22', 'early', false));
insert into tests.r select 'm2', public.agent_open_move_out(tests.id('prop_a1'), jsonb_build_object(
  'contactAddress', '+15555550701', 'requestedDate', '2027-04-30'));
select is((select body ->> 'created' from tests.r where name = 'm2'), 'false', 'a second date updates the open move-out');
select is((select requested_date from public.move_outs where id = (select (body -> 'moveOut' ->> 'id')::uuid from tests.r where name = 'm1')),
  '2027-04-30'::date, 'the newer date is kept');

select tests.authenticate_as('viewer');
select throws_ok(
  format($$ select public.confirm_move_out_notice(%L, %L, current_date, '2027-04-30') $$,
    (select body -> 'moveOut' ->> 'id' from tests.r where name = 'm1'), tests.id('tenancy')),
  null, null, 'a viewer cannot confirm a notice');
select tests.clear_claims();
reset role;

select tests.authenticate_as('founder_a');
insert into tests.r select 'm3', public.confirm_move_out_notice((select (body -> 'moveOut' ->> 'id')::uuid from tests.r where name = 'm1'),
  tests.id('tenancy'), current_date, '2027-04-30');
select tests.clear_claims();
reset role;
select is((select body ->> 'status' from tests.r where name = 'm3'), 'notice_confirmed', 'the owner confirms the notice');
select is((select count(*)::int from public.tenancy_notices where tenancy_id = tests.id('tenancy') and given_by = 'tenant' and ends_on = '2027-04-30'),
  1, 'confirming records the tenant''s tenancy notice in the same step');
select throws_ok(
  format($$ select public.agent_cancel_move_out(%L, %L, '+15555550701') $$, tests.id('prop_a1'),
    (select body -> 'moveOut' ->> 'id' from tests.r where name = 'm1')),
  null, null, 'the agent cannot cancel a notice the owner confirmed');

insert into tests.r select 'm4', public.agent_open_move_out(tests.id('prop_a1'), jsonb_build_object('contactAddress', '+15555550702'));
select is(public.agent_cancel_move_out(tests.id('prop_a1'), (select (body -> 'moveOut' ->> 'id')::uuid from tests.r where name = 'm4'), '+15555550702') ->> 'status',
  'cancelled', 'the tenant can cancel before the owner confirms');

------------------------------------------------------------------------------
-- Renewal requests
------------------------------------------------------------------------------
insert into tests.r select 'r1', public.agent_open_renewal_request(tests.id('prop_a1'), jsonb_build_object(
  'contactAddress', '+15555550801', 'question', 'Will the rent go up?'));
insert into tests.r select 'r2', public.agent_open_renewal_request(tests.id('prop_a1'), jsonb_build_object(
  'contactAddress', '+15555550801', 'termWanted', '12 months'));
select is((select body ->> 'created' from tests.r where name = 'r2'), 'false', 'the answer joins the open request');
select is((select body -> 'request' ->> 'termWanted' from tests.r where name = 'r2'), '12 months', 'the term is recorded');
select throws_ok(
  format($$ select public.agent_record_renewal_reply(%L, %L, '+15555550801', 'accepted') $$, tests.id('prop_a1'),
    (select body -> 'request' ->> 'id' from tests.r where name = 'r1')),
  null, null, 'a tenant cannot accept before the owner offers');
select tests.authenticate_as('founder_a');
select is(public.answer_renewal_request((select (body -> 'request' ->> 'id')::uuid from tests.r where name = 'r1'), 'offered') ->> 'status',
  'offered', 'the owner offers a renewal');
select tests.clear_claims();
reset role;
select is(public.agent_record_renewal_reply(tests.id('prop_a1'), (select (body -> 'request' ->> 'id')::uuid from tests.r where name = 'r1'),
  '+15555550801', 'accepted') ->> 'status', 'accepted', 'the tenant accepts the offer');

select * from finish();
rollback;
