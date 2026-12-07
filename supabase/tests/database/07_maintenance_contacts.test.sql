-- Maintenance contacts (20261203233000): who handles what, how to reach
-- them, and the lookup the maintenance agent uses. All names, numbers and
-- addresses are fictional (555 numbers, example.test).
begin;
\ir _helpers.psql

select plan(38);
select tests.setup_fixture();
reset role;

create function tests.save(p_contact jsonb, p_version integer default null, p_ws text default 'ws_a') returns jsonb
language sql set search_path = '' as $$
  select public.agent_save_maintenance_contact(tests.id(p_ws), p_contact, p_version)
$$;
create function tests.names(p_result jsonb) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(e ->> 'name' order by o), '{}') from jsonb_array_elements(p_result) with ordinality as t(e, o)
$$;

------------------------------------------------------------------------------
-- Only the agent runtime (service key) can call the commands
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.agent_save_maintenance_contact(%L, '{"name":"X"}') $$, tests.id('ws_a')),
  '42501', null, 'a signed-in member cannot call agent_save_maintenance_contact');
select throws_ok(
  format($$ select public.agent_maintenance_contacts_for(%L, 'plumbing', 'routine') $$, tests.id('prop_a1')),
  '42501', null, 'a signed-in member cannot call agent_maintenance_contacts_for');
select tests.authenticate_as_anon();
select throws_ok(
  format($$ select public.agent_maintenance_contacts(%L) $$, tests.id('ws_a')),
  '42501', null, 'anon cannot list maintenance contacts');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- Saving
------------------------------------------------------------------------------
select tests.authenticate_as_service_role();

insert into tests.ids select 'plumber', (tests.save(jsonb_build_object(
  'name', 'Fixture Plumbing Co',
  'kind', 'organization',
  'propertyIds', jsonb_build_array(tests.id('prop_a1')),
  'notes', 'Ask for the duty plumber.',
  'methods', jsonb_build_array(
    jsonb_build_object('method', 'email', 'address', 'jobs@plumbing.example.test', 'availability', 'business_hours'),
    jsonb_build_object('method', 'sms', 'address', '+15555550101', 'label', 'Duty mobile'),
    jsonb_build_object('method', 'phone_call', 'address', '+15555550102', 'availability', 'after_hours')),
  'services', jsonb_build_array(
    jsonb_build_object('category', 'plumbing', 'priority', 1),
    jsonb_build_object('category', 'heating_cooling', 'urgencies', jsonb_build_array('routine', 'urgent'), 'priority', 2))
)) ->> 'contactId')::uuid;

select tests.clear_claims();
reset role;
-- The rest runs as the database owner (no claims), which the commands also
-- accept, so the checks below can read the tables directly.

select is(
  (select jsonb_agg(m ->> 'method' order by (m ->> 'rank')::int)
     from jsonb_array_elements(public.agent_maintenance_contacts(tests.id('ws_a')) -> 0 -> 'methods') m),
  '["email", "sms", "phone_call"]'::jsonb,
  'methods are ranked in the order given (1 = how they prefer to be contacted)');

insert into tests.ids select 'handy', (tests.save(jsonb_build_object(
  'name', 'Fixture Handy Person',
  'kind', 'person',
  'allProperties', true,
  'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550103')),
  'services', jsonb_build_array(
    jsonb_build_object('category', 'plumbing', 'urgencies', jsonb_build_array('routine'), 'priority', 3),
    jsonb_build_object('category', 'appliance'),
    jsonb_build_object('category', 'other'))
)) ->> 'contactId')::uuid;

insert into tests.ids select 'sparky', (tests.save(jsonb_build_object(
  'name', 'Fixture Electrical',
  'propertyIds', jsonb_build_array(tests.id('prop_a2')),
  'methods', jsonb_build_array(jsonb_build_object('method', 'phone_call', 'address', '+15555550104')),
  'services', jsonb_build_array(jsonb_build_object('category', 'electrical'), jsonb_build_object('category', 'plumbing'))
)) ->> 'contactId')::uuid;

-- Saving links a contact to its properties from today (in UTC). The lookups
-- below ask about fixed moments in December 2026, so start the links before
-- them; otherwise the result depends on the day the suite runs.
update public.property_parties pp set effective_from = date '2026-11-01'
  from public.maintenance_contacts c
 where c.party_id = pp.party_id and c.workspace_id = tests.id('ws_a') and pp.role = 'contractor';

select is(jsonb_array_length(public.agent_maintenance_contacts(tests.id('ws_a'))), 3, 'three contacts on file');
select is(
  (select count(*)::int from public.property_parties where party_id = (select party_id from public.maintenance_contacts where id = tests.id('plumber'))
     and role = 'contractor' and status = 'active' and property_id = tests.id('prop_a1')),
  1, 'propertyIds become active contractor links (M1 property_parties)');

------------------------------------------------------------------------------
-- Lookup: who to contact for a request
------------------------------------------------------------------------------
select is(
  tests.names(public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'plumbing', 'routine', '2026-12-07 10:00+01')),
  array['Fixture Plumbing Co', 'Fixture Handy Person'],
  'routine plumbing at property 1: the plumber first (priority 1), then the all-properties handy person');
select is(
  tests.names(public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'plumbing', 'emergency', '2026-12-07 10:00+01')),
  array['Fixture Plumbing Co'],
  'emergency plumbing: the routine-only handy person is left out');
select is(
  tests.names(public.agent_maintenance_contacts_for(tests.id('prop_a2'), 'plumbing', 'emergency', '2026-12-07 10:00+01')),
  array['Fixture Electrical'],
  'property 2: only contacts that cover property 2');
select is(
  public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'pest', 'routine'),
  '[]'::jsonb,
  'nobody on file for pest: empty list (the agent escalates to the owner)');
select is(
  tests.names(public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'heating_cooling', 'urgent', '2026-12-07 10:00+01')),
  array['Fixture Plumbing Co'],
  'a second category with its own urgencies');
select is(
  tests.names(public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'heating_cooling', 'emergency', '2026-12-07 10:00+01')),
  '{}'::text[],
  'heating emergencies are not in that service''s urgencies');

-- contactNow follows preference and availability in the property's time
-- zone (property 1 is Europe/Madrid). Monday 7 December 2026.
select is(
  public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'plumbing', 'routine', '2026-12-07 10:00+01') -> 0 -> 'contactNow' ->> 'method',
  'email', 'weekday 10:00: their preferred method (email, business hours)');
select is(
  public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'plumbing', 'routine', '2026-12-05 10:00+01') -> 0 -> 'contactNow' ->> 'method',
  'sms', 'Saturday: email is business-hours only, so the next preference (SMS, any time)');
select is(
  public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'plumbing', 'routine', '2026-12-07 17:59+01') -> 0 -> 'contactNow' ->> 'method',
  'email', '17:59 local is still business hours');
select is(
  public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'plumbing', 'routine', '2026-12-07 17:30+00') -> 0 -> 'contactNow' ->> 'method',
  'sms', '17:30 UTC is 18:30 in Madrid: after hours');
select is(
  jsonb_array_length(public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'plumbing', 'routine') -> 0 -> 'methods'),
  3, 'every method is still listed for fallbacks');

select throws_ok(
  format($$ select public.agent_maintenance_contacts_for(%L, 'roofing', 'routine') $$, tests.id('prop_a1')),
  'PT422', 'invalid_field', 'an unknown category is rejected');
select throws_ok(
  format($$ select public.agent_maintenance_contacts_for(%L, 'plumbing', 'soon') $$, tests.id('prop_a1')),
  'PT422', 'invalid_field', 'an unknown urgency is rejected');

------------------------------------------------------------------------------
-- Updating
------------------------------------------------------------------------------
select is(
  (tests.save(jsonb_build_object(
    'name', 'fixture plumbing co',
    'kind', 'organization',
    'propertyIds', jsonb_build_array(tests.id('prop_a1'), tests.id('prop_a2')),
    'methods', jsonb_build_array(
      jsonb_build_object('method', 'sms', 'address', '+15555550101', 'label', 'Duty mobile'),
      jsonb_build_object('method', 'email', 'address', 'jobs@plumbing.example.test', 'availability', 'business_hours')),
    'services', jsonb_build_array(jsonb_build_object('category', 'plumbing', 'priority', 1)))) ->> 'contactId')::uuid,
  tests.id('plumber'), 'saving again by name (any case) updates the same contact (and its spelling), no duplicate');
select is(
  (select array_agg(method || ':' || status order by method) from public.maintenance_contact_methods where contact_id = tests.id('plumber')),
  array['email:active', 'phone_call:retired', 'sms:active'], 'a method left out is retired, not deleted');
select is(
  (select rank from public.maintenance_contact_methods where contact_id = tests.id('plumber') and method = 'sms' and status = 'active'),
  1::smallint, 'reordering changes the preference');
select is(
  (select array_agg(category || ':' || status order by category) from public.maintenance_contact_services where contact_id = tests.id('plumber')),
  array['heating_cooling:retired', 'plumbing:active'], 'a service left out is retired');
select is(
  tests.names(public.agent_maintenance_contacts_for(tests.id('prop_a2'), 'plumbing', 'emergency')),
  array['Fixture Electrical', 'fixture plumbing co'], 'a new property link takes effect (ties on priority go by name)');

select throws_ok(
  format($$ select tests.save(jsonb_build_object('contactId', %L, 'name', 'Fixture Plumbing Co',
    'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550101'))), 1) $$, tests.id('plumber')),
  'PT409', 'version_conflict', 'saving by id with a stale version is a conflict');

select is(
  tests.save(jsonb_build_object('name', 'Fixture Electrical', 'status', 'paused',
  'propertyIds', jsonb_build_array(tests.id('prop_a2')),
  'methods', jsonb_build_array(jsonb_build_object('method', 'phone_call', 'address', '+15555550104')),
  'services', jsonb_build_array(jsonb_build_object('category', 'electrical'), jsonb_build_object('category', 'plumbing')))) ->> 'status',
  'paused', 'a contact can be paused');
select is(
  tests.names(public.agent_maintenance_contacts_for(tests.id('prop_a2'), 'plumbing', 'emergency')),
  array['fixture plumbing co'], 'a paused contact is not offered');

------------------------------------------------------------------------------
-- Validation and scope
------------------------------------------------------------------------------
select throws_ok(
  $$ select tests.save('{"name":"Bad Number","methods":[{"method":"sms","address":"0400 000 000"}]}') $$,
  'PT422', 'invalid_field', 'phone numbers must be E.164');
select throws_ok(
  $$ select tests.save('{"name":"Bad Category","methods":[{"method":"sms","address":"+15555550109"}],"services":[{"category":"roofing"}]}') $$,
  'PT422', 'invalid_field', 'categories must be the maintenance request categories');
select throws_ok(
  format($$ select tests.save(jsonb_build_object('name', 'Wrong Workspace', 'propertyIds', jsonb_build_array(%L),
    'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550109')))) $$, tests.id('prop_b1')),
  'PT422', 'invalid_reference', 'a property from another workspace is rejected');

select is(
  (select count(*)::int from public.audit_events
    where entity_type = 'maintenance_contact'
      and (safe_metadata::text like '%5555550%' or safe_metadata::text like '%example.test%' or safe_metadata::text like '%Fixture%')),
  0, 'audit metadata carries no names, numbers or addresses');

------------------------------------------------------------------------------
-- Members read their own workspace's contacts; outsiders see nothing
------------------------------------------------------------------------------
select tests.authenticate_as('viewer');
select is((select count(*)::int from public.maintenance_contact_methods where status = 'active'), 4,
  'a workspace member can read its contact methods');
select tests.authenticate_as('outsider');
select is((select count(*)::int from public.maintenance_contacts), 0, 'an outsider sees no contacts');
select throws_ok($$ insert into public.maintenance_contacts (workspace_id, party_id) values (gen_random_uuid(), gen_random_uuid()) $$,
  '42501', null, 'members cannot write directly');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- Archiving
------------------------------------------------------------------------------
select is(tests.save(jsonb_build_object('name', 'fixture plumbing co', 'status', 'archived')) ->> 'status',
  'archived', 'a contact can be archived without listing its methods');
select is(
  tests.names(public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'plumbing', 'routine')),
  array['Fixture Handy Person'], 'an archived contact is not offered');
select is(
  (select count(*)::int from public.property_parties
    where party_id = (select party_id from public.maintenance_contacts where id = tests.id('plumber'))
      and role = 'contractor' and status = 'active'),
  0, 'archiving ends its property links');
select is(jsonb_array_length(public.agent_maintenance_contacts(tests.id('ws_a'))), 2,
  'archived contacts are left out of the list unless asked for');

select * from finish();
rollback;
