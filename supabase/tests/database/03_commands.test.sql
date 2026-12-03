-- Command contract (contract §3): direct table writes are impossible; every
-- change goes through a command that takes the actor from the JWT, checks
-- the expected version, and writes audit + domain event + outbox atomically.
begin;
\ir _helpers.psql

select plan(31);
select tests.setup_fixture();
reset role;

select tests.authenticate_as('founder_a');

------------------------------------------------------------------------------
-- Direct Data API writes are denied (no INSERT/UPDATE/DELETE grants).
------------------------------------------------------------------------------
select throws_ok($$ insert into public.spaces (workspace_id, property_id, label, kind)
                    values (tests.id('ws_a'), tests.id('prop_a1'), 'Direct', 'bedroom') $$,
  '42501', null, 'direct INSERT into spaces is denied');
select throws_ok($$ update public.spaces set label = 'Direct' where id = tests.id('kitchen_a1') $$,
  '42501', null, 'direct UPDATE of spaces is denied');
select throws_ok($$ delete from public.properties where id = tests.id('prop_a1') $$,
  '42501', null, 'direct DELETE of properties is denied');
select throws_ok($$ update public.workspace_memberships set role = 'owner' where user_id = tests.id('user:founder_a') $$,
  '42501', null, 'direct membership changes are denied');
select throws_ok($$ insert into public.audit_events (workspace_id, actor_kind, actor_user_id, event_type, entity_type, entity_id, correlation_id)
                    values (tests.id('ws_a'), 'user', tests.id('user:founder_b'), 'space.created', 'space', gen_random_uuid(), gen_random_uuid()) $$,
  '42501', null, 'members cannot forge audit events');
select throws_ok($$ select * from private.domain_events $$, '42501', null,
  'members cannot read the private domain event log');
select throws_ok($$ select private.record_change(tests.id('ws_a'), null, 'user', tests.id('user:founder_b'), 'space.created', 'space', gen_random_uuid(), 1, gen_random_uuid()) $$,
  '42501', null, 'members cannot call the audit writer directly');

------------------------------------------------------------------------------
-- Create: actor comes from the JWT; audit, event and outbox are written.
------------------------------------------------------------------------------
select lives_ok($$ insert into tests.ids select 'bath_a1', (public.create_space(
  tests.id('prop_a1'), 'Bathroom A', 'bathroom', 'private', tests.id('bedroom_a1'), null, 1, 'create-bath-a1', null)).id $$,
  'founder A creates a private bathroom inside Bedroom A');
select is((select created_by from public.spaces where id = tests.id('bath_a1')), tests.id('user:founder_a'),
  'created_by is the authenticated user');
select is(
  (select actor_user_id from public.audit_events where entity_id = tests.id('bath_a1') and event_type = 'space.created'),
  tests.id('user:founder_a'), 'audit actor is the authenticated user');
select is(
  (select safe_metadata ->> 'parent_space_id' from public.audit_events where entity_id = tests.id('bath_a1')),
  tests.id('bedroom_a1')::text, 'audit metadata records references, not free text');

------------------------------------------------------------------------------
-- Idempotency: same key + same request replays; different request is refused.
------------------------------------------------------------------------------
select is(
  (public.create_space(tests.id('prop_a1'), 'Bathroom A', 'bathroom', 'private', tests.id('bedroom_a1'), null, 1, 'create-bath-a1', null)).id,
  tests.id('bath_a1'), 'a retried create with the same idempotency key returns the original row');
select is((select count(*)::int from public.spaces where label = 'Bathroom A'), 1, 'the retry did not create a duplicate');
select throws_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'Different', 'bathroom', 'private', null, null, 1, 'create-bath-a1', null) $$,
  'PT422', 'idempotency_key_reused', 'reusing a key for a different request is rejected');

------------------------------------------------------------------------------
-- Optimistic concurrency.
------------------------------------------------------------------------------
select tests.authenticate_as('founder_b');
select is(
  (public.update_space(tests.id('kitchen_a1'), 1, 'Shared kitchen (ground floor)', 'kitchen', 'shared', null, null, 0, 'active')).version,
  2, 'founder B updates the kitchen at version 1 -> version 2');
select tests.authenticate_as('founder_a');
select throws_like(
  $$ select public.update_space(tests.id('kitchen_a1'), 1, 'Stale kitchen edit', 'kitchen', 'shared', null, null, 0, 'active') $$,
  '%version_conflict%', 'founder A''s stale update (expected version 1) is rejected');
select is((select label from public.spaces where id = tests.id('kitchen_a1')), 'Shared kitchen (ground floor)',
  'the stale update did not overwrite founder B''s change');
select is(
  (select updated_by from public.spaces where id = tests.id('kitchen_a1')), tests.id('user:founder_b'),
  'updated_by is founder B');
select throws_ok(
  $$ select public.update_space(tests.id('kitchen_a1'), null, 'x', 'kitchen', 'shared', null, null, 0, 'active') $$,
  'PT422', 'expected_version_required', 'updates require an expected version');
select is(
  (select safe_metadata -> 'changed_fields' from public.audit_events
    where entity_id = tests.id('kitchen_a1') and event_type = 'space.updated'),
  '["label"]'::jsonb, 'the update audit lists changed field names only');

-- Conflict detail carries the current version (PostgREST passes it to clients).
select tests.clear_claims();
reset role;
create function tests.conflict_detail() returns jsonb language plpgsql as $$
declare v_detail text;
begin
  perform public.update_space(tests.id('kitchen_a1'), 1, 'Again stale', 'kitchen', 'shared', null, null, 0, 'active');
  return null;
exception when sqlstate 'PT409' then
  get stacked diagnostics v_detail = pg_exception_detail;
  return v_detail::jsonb;
end $$;
select tests.authenticate_as('founder_a');
select is((tests.conflict_detail() ->> 'current_version')::int, 2, '409 detail includes the current version');

------------------------------------------------------------------------------
-- Atomicity: a failed command leaves no audit, event or outbox rows.
------------------------------------------------------------------------------
select tests.clear_claims();
reset role;
create temp table counts_before as
  select (select count(*) from public.audit_events) a, (select count(*) from private.domain_events) e, (select count(*) from private.outbox) o;
select tests.authenticate_as('founder_a');
select throws_ok(
  $$ select public.create_asset(tests.id('prop_a1'), 'Fridge', 'appliance', tests.id('room_a2')) $$,
  'PT422', 'invalid_reference', 'an asset cannot be placed in a space of another property');
select tests.clear_claims();
reset role;
select ok(
  (select (select count(*) from public.audit_events) = a and (select count(*) from private.domain_events) = e
      and (select count(*) from private.outbox) = o from counts_before),
  'the failed command wrote no audit, event or outbox rows');

select is(
  (select count(*)::int from private.outbox o join private.domain_events d on d.id = o.event_id
    where d.aggregate_id = tests.id('kitchen_a1')),
  2, 'each kitchen event has exactly one internal outbox row');
select is_empty(
  $$ select 1 from private.outbox where consumer_key = 'integrations.channels' $$,
  'no outbox rows are written for the disabled external channel consumer');
select ok(
  (select bool_and(d.actor_id = a.actor_user_id and d.correlation_id = a.correlation_id)
     from private.domain_events d join public.audit_events a
       on a.entity_id = d.aggregate_id and a.event_type = d.event_type and a.entity_version is not distinct from d.aggregate_version),
  'domain events and audit events agree on actor and correlation');

------------------------------------------------------------------------------
-- Assets, authority and release gates.
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select lives_ok(
  $$ insert into tests.ids select 'fridge', (public.create_asset(tests.id('prop_a1'), 'Refrigerator', 'appliance', tests.id('kitchen_a1'))).id $$,
  'founder A records a fridge in the shared kitchen');
select is(
  (public.update_asset(tests.id('fridge'), 1, 'Refrigerator', 'appliance', tests.id('bedroom_a1'), 'not_working',
     null, null, null, null, null, 'active')).version,
  2, 'moving the fridge bumps its version');
select is(
  (select event_type || ':' || (safe_metadata ->> 'from_space_id') from public.audit_events
     where entity_id = tests.id('fridge') order by seq desc limit 1),
  'asset.moved:' || tests.id('kitchen_a1')::text, 'asset location history is preserved in the audit trail');

select tests.authenticate_as('founder_b');
select throws_ok(
  $$ select public.record_authority_version(tests.id('prop_a1'), 1, 'self_managed') $$,
  'PT403', 'forbidden', 'editors cannot record authority versions (founder B is an editor)');
select tests.authenticate_as('founder_a');
select is((public.record_authority_version(tests.id('prop_a1'), 1, 'learning_only', null, 'Synthetic note')).version_no, 2,
  'an owner records authority version 2, superseding version 1');

select tests.clear_claims();
reset role;
select * from finish();
rollback;
