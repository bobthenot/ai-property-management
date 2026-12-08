-- Property locale (20261207000000_property_locale.sql): a display setting
-- for money and dates, set through its own command by editors and above.
begin;
\ir _helpers.psql

select plan(13);
select tests.setup_fixture();
reset role;

select has_column('public', 'properties', 'locale', 'properties have a locale');
select is((select locale from public.properties where id = tests.id('prop_a1')), null::text,
  'a property starts without a locale (the country default applies)');
select ok(has_function_privilege('authenticated', 'public.set_property_locale(uuid, integer, text, uuid)', 'execute'),
  'members may call set_property_locale');
select ok(not has_function_privilege('anon', 'public.set_property_locale(uuid, integer, text, uuid)', 'execute'),
  'anonymous callers may not');

-- Editor sets it; version, audit and outbox follow the command contract.
select tests.authenticate_as('founder_b');
select is((public.set_property_locale(tests.id('prop_a1'),
  (select version from public.properties where id = tests.id('prop_a1')), 'es-ES')).locale,
  'es-ES', 'an editor sets the locale');
select is((select safe_metadata ->> 'locale' from public.audit_events
           where entity_id = tests.id('prop_a1') and event_type = 'property.updated'
           order by entity_version desc limit 1), 'es-ES', 'the change is audited with the new locale');
select throws_ok($$ select public.set_property_locale(tests.id('prop_a1'), 1, 'en-US') $$,
  'PT409', null, 'a stale version is a conflict');
select throws_ok($$ select public.set_property_locale(tests.id('prop_a1'),
  (select version from public.properties where id = tests.id('prop_a1')), 'spanish please') $$,
  'PT422', null, 'a malformed locale is refused');
select is((public.set_property_locale(tests.id('prop_a1'),
  (select version from public.properties where id = tests.id('prop_a1')), '  ')).locale,
  null::text, 'a blank locale clears it back to the country default');
select is((select currency from public.properties where id = tests.id('prop_a1')), 'EUR',
  'changing the locale never touches the currency');
reset role;

-- Viewers and outsiders cannot change it.
select tests.authenticate_as('viewer');
select throws_ok($$ select public.set_property_locale(tests.id('prop_a1'),
  (select version from public.properties where id = tests.id('prop_a1')), 'en-GB') $$,
  'PT403', null, 'a viewer cannot set the locale');
reset role;
select tests.authenticate_as('outsider');
select throws_ok($$ select public.set_property_locale(tests.id('prop_a1'), 1, 'en-GB') $$,
  'PT404', null, 'an outsider cannot see the property to change it');
reset role;

-- Direct writes stay impossible.
select tests.authenticate_as('founder_a');
select throws_ok($$ update public.properties set locale = 'fr-FR' where id = tests.id('prop_a1') $$,
  '42501', null, 'direct UPDATE of the locale is denied');
reset role;

select * from finish();
rollback;
