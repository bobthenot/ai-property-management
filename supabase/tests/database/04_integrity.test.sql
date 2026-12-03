-- Relational integrity independent of the UI (contract §2, §8): composite
-- scope keys across workspaces AND across properties in one workspace, tree
-- cycles, immutability, validation and release gates. Several checks run as
-- the database owner to prove the database itself (not only the commands)
-- rejects invalid state.
begin;
\ir _helpers.psql

select plan(32);
select tests.setup_fixture();
reset role;

------------------------------------------------------------------------------
-- Composite keys, enforced even for the database owner.
------------------------------------------------------------------------------
select throws_ok(
  $$ insert into public.spaces (workspace_id, property_id, label, kind)
     values (tests.id('ws_a'), tests.id('prop_b1'), 'Cross-workspace room', 'bedroom') $$,
  '23503', null, 'a space cannot pair workspace A with a workspace B property');
select throws_ok(
  $$ insert into public.spaces (workspace_id, property_id, parent_space_id, label, kind)
     values (tests.id('ws_a'), tests.id('prop_a1'), tests.id('room_a2'), 'Cross-property child', 'bedroom') $$,
  '23503', null, 'a space cannot have a parent in another property of the same workspace');
select throws_ok(
  $$ insert into public.assets (workspace_id, property_id, space_id, label, category)
     values (tests.id('ws_a'), tests.id('prop_a1'), tests.id('room_a2'), 'Cross-property asset', 'appliance') $$,
  '23503', null, 'an asset cannot sit in a space of another property');
select throws_ok(
  $$ insert into public.assets (workspace_id, property_id, space_id, label, category)
     values (tests.id('ws_b'), tests.id('prop_b1'), tests.id('kitchen_a1'), 'Cross-workspace asset', 'appliance') $$,
  '23503', null, 'an asset cannot reference a space in another workspace');
select throws_ok(
  $$ insert into public.audit_events (workspace_id, property_id, actor_kind, event_type, entity_type, entity_id, correlation_id)
     values (tests.id('ws_b'), tests.id('prop_a1'), 'system', 'space.created', 'space', gen_random_uuid(), gen_random_uuid()) $$,
  '23503', null, 'an audit event cannot pair workspace B with a workspace A property');

------------------------------------------------------------------------------
-- The same rules through commands return stable API errors.
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select throws_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'Wrong parent', 'bedroom', 'private', tests.id('room_a2')) $$,
  'PT422', 'invalid_reference', 'create_space rejects a parent from another property');
select throws_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'Other workspace parent', 'bedroom', 'private', tests.id('room_b1')) $$,
  'PT422', 'invalid_reference', 'create_space rejects a parent from another workspace');

------------------------------------------------------------------------------
-- Tree rules.
------------------------------------------------------------------------------
insert into tests.ids select 'floor', (public.create_space(tests.id('prop_a1'), 'First floor', 'floor', 'unassigned')).id;
insert into tests.ids select 'suite', (public.create_space(tests.id('prop_a1'), 'Suite', 'other', 'private', tests.id('floor'))).id;
select throws_ok(
  $$ select public.update_space(tests.id('floor'), 1, 'First floor', 'floor', 'unassigned', tests.id('suite'), null, 0, 'active') $$,
  'PT422', 'space_cycle', 'moving a space under its own descendant is rejected');
select throws_ok(
  $$ select public.update_space(tests.id('floor'), 1, 'First floor', 'floor', 'unassigned', tests.id('floor'), null, 0, 'active') $$,
  'PT422', null, 'a space cannot be its own parent');
select throws_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'shared KITCHEN', 'kitchen', 'shared') $$,
  'PT409', 'duplicate', 'sibling labels are unique (case-insensitive) among active spaces');
select lives_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'Shared kitchen', 'kitchen', 'shared', tests.id('floor')) $$,
  'the same label is allowed under a different parent');
select throws_ok(
  $$ select public.update_space(tests.id('floor'), 1, 'First floor', 'floor', 'unassigned', null, null, 0, 'archived') $$,
  'PT409', 'space_has_active_children', 'a space with active children cannot be archived');

-- Depth limit (12 levels).
create temp table chain (n int, id uuid);
insert into chain values (1, tests.id('floor'));
do $$
declare v uuid := tests.id('suite'); i int;
begin
  for i in 3..12 loop
    v := (public.create_space(tests.id('prop_a1'), 'Level ' || i, 'other', 'unassigned', v)).id;
  end loop;
  insert into chain values (12, v);
end $$;
select throws_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'Level 13', 'other', 'unassigned', (select id from chain where n = 12)) $$,
  'PT422', 'space_tree_too_deep', 'trees deeper than 12 levels are rejected');

------------------------------------------------------------------------------
-- Validation.
------------------------------------------------------------------------------
select throws_ok(
  $$ select public.create_property(tests.id('ws_a'), 'Bad tz', 'AU-NSW', 'Mars/Olympus', 'AUD') $$,
  'PT422', 'invalid_timezone', 'non-IANA time zones are rejected');
select throws_ok(
  $$ select public.create_property(tests.id('ws_a'), 'Bad currency', 'AU-NSW', 'Australia/Sydney', 'dollars') $$,
  'PT422', 'invalid_field', 'currency must be an ISO 4217 code');
select throws_ok(
  $$ select public.create_property(tests.id('ws_a'), '  padded  ', 'AU-NSW', 'Australia/Sydney', 'AUD') $$,
  'PT422', 'invalid_field', 'labels must be trimmed');
select throws_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'Dungeon', 'dungeon', 'private') $$,
  'PT422', 'invalid_field', 'unknown space kinds are rejected');
select is(
  (public.update_property(tests.id('prop_a1'), 1, 'Renamed fixture property (fictional)', 'not_recorded', 'Europe/Madrid',
     null, null, null, null, null, null, 'active')).version,
  2, 'a property update at the current version succeeds');
select throws_ok(
  $$ select public.update_property(tests.id('prop_a1'), 1, 'Stale rename', 'not_recorded', 'Europe/Madrid',
       null, null, null, null, null, null, 'active') $$,
  'PT409', 'version_conflict', 'a stale property update is rejected');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- Immutability, even for the database owner.
------------------------------------------------------------------------------
select throws_ok(
  $$ update public.spaces set workspace_id = tests.id('ws_b') where id = tests.id('kitchen_a1') $$,
  'PT422', 'immutable_field', 'scope columns cannot be changed');
select throws_ok(
  $$ update public.properties set currency = 'USD' where id = tests.id('prop_a1') $$,
  'PT422', 'immutable_field', 'property currency is fixed after creation');
select throws_ok(
  $$ update public.properties set jurisdiction_code = 'AU-VIC' where id = tests.id('prop_a1') $$,
  'PT422', 'immutable_field', 'property jurisdiction is fixed after creation');
select throws_ok(
  $$ update public.audit_events set event_type = 'space.deleted' $$,
  'PT409', 'append_only', 'audit events cannot be updated');
select throws_ok($$ delete from public.audit_events $$, 'PT409', 'append_only', 'audit events cannot be deleted');
select throws_ok($$ update private.domain_events set payload = '{}' $$, 'PT409', 'append_only', 'domain events are immutable');
select throws_ok($$ update public.authority_versions set mode = 'self_managed' $$, 'PT409', 'append_only', 'authority versions are append-only');

------------------------------------------------------------------------------
-- Release gates hold even for the database owner.
------------------------------------------------------------------------------
select throws_ok(
  $$ update public.properties set usage_mode = 'operational' where id = tests.id('prop_a1') $$,
  '23514', null, 'properties cannot leave learning-only mode without a reviewed migration');
select throws_ok(
  $$ update public.properties set external_actions_enabled = true where id = tests.id('prop_a1') $$,
  '23514', null, 'external actions cannot be enabled');
select throws_ok(
  $$ update private.event_consumers set enabled = true where consumer_key = 'integrations.channels' $$,
  '23514', null, 'the external channel consumer cannot be enabled');

------------------------------------------------------------------------------
-- Liveness rules for spaces and assets (review item C), enforced in the
-- database even for the owner.
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
insert into tests.ids select 'fridge04', (public.create_asset(tests.id('prop_a1'), 'Fridge', 'appliance', tests.id('kitchen_a1'))).id;
select throws_ok(
  $$ select public.update_space(s.id, s.version, s.label, s.kind, s.access_class, s.parent_space_id, s.description, s.sort_order, 'archived')
       from public.spaces s where s.id = tests.id('kitchen_a1') $$,
  'PT409', 'space_has_active_assets', 'a space holding active assets cannot be archived');
select tests.clear_claims();
reset role;
update public.spaces set status = 'archived' where id = tests.id('room_a2');
select throws_ok(
  $$ insert into public.spaces (workspace_id, property_id, parent_space_id, label, kind)
     values (tests.id('ws_a'), tests.id('prop_a2'), tests.id('room_a2'), 'Under archived', 'bedroom') $$,
  'PT422', 'parent_archived', 'no active space can be created under an archived parent, even directly');
select throws_ok(
  $$ insert into public.assets (workspace_id, property_id, space_id, label, category)
     values (tests.id('ws_a'), tests.id('prop_a2'), tests.id('room_a2'), 'Lamp', 'furniture') $$,
  'PT422', 'space_archived', 'no active asset can be placed in an archived space, even directly');

select * from finish();
rollback;
