-- Owners add their own maintenance vendors (20261209100000): the quick-add
-- form and the contact upload both call save_maintenance_contacts. All names,
-- numbers and addresses are fictional (555 numbers, example.test).
begin;
\ir _helpers.psql

select plan(20);
select tests.setup_fixture();
reset role;

create function tests.owner_save(p_contacts jsonb, p_ws text default 'ws_a') returns jsonb
language sql set search_path = '' as $$
  select public.save_maintenance_contacts(tests.id(p_ws), p_contacts)
$$;

------------------------------------------------------------------------------
-- Who can save
------------------------------------------------------------------------------
select tests.authenticate_as('viewer');
select throws_ok(
  format($$ select public.save_maintenance_contacts(%L, '[{"name":"X","methods":[{"method":"sms","address":"+15555550199"}]}]') $$, tests.id('ws_a')),
  'PT403', 'forbidden', 'a viewer cannot add vendors');
select tests.authenticate_as('outsider');
select throws_ok(
  format($$ select public.save_maintenance_contacts(%L, '[{"name":"X","methods":[{"method":"sms","address":"+15555550199"}]}]') $$, tests.id('ws_a')),
  'PT404', 'not_found', 'a member of another workspace cannot add vendors here');
select tests.authenticate_as_anon();
select throws_ok(
  format($$ select public.save_maintenance_contacts(%L, '[]') $$, tests.id('ws_a')),
  '42501', null, 'anon cannot call save_maintenance_contacts');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- An upload: several vendors at once, in one call
------------------------------------------------------------------------------
select tests.authenticate_as('founder_b');   -- editor
create temp table saved on commit drop as
select tests.owner_save(jsonb_build_array(
  jsonb_build_object('name', 'Fixture Owner Plumbing', 'allProperties', true,
    'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550201'),
                                 jsonb_build_object('method', 'email', 'address', 'jobs@owner-plumbing.example.test')),
    'services', jsonb_build_array(jsonb_build_object('category', 'plumbing'))),
  jsonb_build_object('name', 'Fixture Owner Sparky', 'kind', 'person', 'propertyIds', jsonb_build_array(tests.id('prop_a1')),
    'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550202')),
    'services', jsonb_build_array(jsonb_build_object('category', 'electrical', 'urgencies', jsonb_build_array('routine', 'urgent')))))) as r;
grant select on saved to authenticated;

select is(jsonb_array_length((select r from saved)), 2, 'both vendors are saved and returned in order');
select is((select r -> 0 ->> 'name' from saved), 'Fixture Owner Plumbing', 'first row first');
select is((select r -> 1 -> 'services' -> 0 -> 'urgencies' from saved), '["routine", "urgent"]'::jsonb, 'urgencies kept');
select is((select jsonb_array_length(r -> 1 -> 'propertyIds') from saved), 1, 'property coverage linked');
select tests.clear_claims();
reset role;

select is((select count(*)::int from public.maintenance_contacts c join public.parties p on p.id = c.party_id
            where c.workspace_id = tests.id('ws_a') and p.display_name like 'Fixture Owner %'
              and c.created_by = tests.id('user:founder_b')), 2,
  'the contacts record who added them');
select is((select count(*)::int from public.audit_events
            where entity_type = 'maintenance_contact' and actor_user_id = tests.id('user:founder_b')), 2,
  'each save is audited against the member');
select is((select count(*)::int from public.audit_events
            where entity_type = 'maintenance_contact' and actor_user_id = tests.id('user:founder_b')
              and (safe_metadata::text like '%5555550201%' or safe_metadata::text like '%Fixture Owner%')), 0,
  'audit metadata holds no names or numbers');

-- The agent sees them straight away.
select is(
  (select jsonb_agg(e ->> 'name') from jsonb_array_elements(public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'electrical', 'urgent')) e),
  '["Fixture Owner Sparky"]'::jsonb, 'the maintenance agent finds the new electrician');
select is(
  jsonb_array_length(public.agent_maintenance_contacts_for(tests.id('prop_a1'), 'electrical', 'emergency')), 0,
  'and not for emergencies the owner left off');

------------------------------------------------------------------------------
-- Uploading the same file again (matchByName, 20261210000000) updates, never duplicates
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select from tests.owner_save(jsonb_build_array(
  jsonb_build_object('name', 'fixture owner plumbing', 'matchByName', true, 'allProperties', true,
    'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550201')),
    'services', jsonb_build_array(jsonb_build_object('category', 'plumbing'), jsonb_build_object('category', 'heating_cooling')))));
select tests.clear_claims();
reset role;
select is((select count(*)::int from public.maintenance_contacts c join public.parties p on p.id = c.party_id
            where c.workspace_id = tests.id('ws_a') and lower(p.display_name) = 'fixture owner plumbing' and c.status <> 'archived'), 1,
  'same name (any case) updates the existing vendor');
select is((select count(*)::int from public.maintenance_contact_services s join public.maintenance_contacts c on c.id = s.contact_id
            join public.parties p on p.id = c.party_id where p.display_name = 'fixture owner plumbing' and s.status = 'active'), 2,
  'the update added heating and cooling');

------------------------------------------------------------------------------
-- All or nothing; the error names the row
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.save_maintenance_contacts(%L, %L) $$, tests.id('ws_a'), jsonb_build_array(
    jsonb_build_object('name', 'Fixture Good Row', 'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550203'))),
    jsonb_build_object('name', 'Fixture Bad Row', 'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '0412 not a number'))))),
  'PT422', 'invalid_field', 'a bad phone number refuses the upload');
select tests.clear_claims();
reset role;
select is((select count(*)::int from public.parties where display_name in ('Fixture Good Row', 'Fixture Bad Row')), 0,
  'nothing from a refused upload is saved');

create function tests.error_detail(p_sql text) returns jsonb language plpgsql set search_path = '' as $$
declare v text;
begin
  execute p_sql;
  return null;
exception when others then
  get stacked diagnostics v = pg_exception_detail;
  return v::jsonb;
end;
$$;
select tests.authenticate_as('founder_a');
select is(
  tests.error_detail(format($$ select public.save_maintenance_contacts(%L, %L) $$, tests.id('ws_a'), jsonb_build_array(
    jsonb_build_object('name', 'Fixture Good Row', 'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550203'))),
    jsonb_build_object('name', 'Fixture Bad Row', 'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', 'nope')))))) ->> 'row',
  '2', 'the error says which row');

------------------------------------------------------------------------------
-- Edit with a version check; pause; another workspace's property is refused
------------------------------------------------------------------------------
select throws_ok(
  format($$ select public.save_maintenance_contacts(%L, %L) $$, tests.id('ws_a'), jsonb_build_array(
    jsonb_build_object('contactId', (select r -> 1 ->> 'contactId' from saved), 'expectedVersion', 99, 'name', 'Fixture Owner Sparky',
      'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550202'))))),
  'PT409', 'version_conflict', 'a stale edit is refused');
select is(
  tests.owner_save(jsonb_build_array(
    jsonb_build_object('contactId', (select r -> 1 ->> 'contactId' from saved), 'expectedVersion', (select (r -> 1 ->> 'version')::int from saved),
      'name', 'Fixture Owner Sparky', 'kind', 'person', 'status', 'paused', 'propertyIds', jsonb_build_array(tests.id('prop_a1')),
      'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550202')),
      'services', jsonb_build_array(jsonb_build_object('category', 'electrical'))))) -> 0 ->> 'status',
  'paused', 'the owner can pause a vendor');
select throws_ok(
  format($$ select public.save_maintenance_contacts(%L, %L) $$, tests.id('ws_a'), jsonb_build_array(
    jsonb_build_object('name', 'Fixture Cross Workspace', 'propertyIds', jsonb_build_array(tests.id('prop_b1')),
      'methods', jsonb_build_array(jsonb_build_object('method', 'sms', 'address', '+15555550204'))))),
  'PT422', 'invalid_reference', 'a property in another workspace is refused');
select tests.clear_claims();
reset role;

select * from finish();
rollback;
