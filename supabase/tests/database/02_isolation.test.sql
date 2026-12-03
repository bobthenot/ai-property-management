-- Workspace isolation through RLS, as each identity (contract §3, §8;
-- brief §34): founder A and B (same workspace), viewer, revoked member,
-- outsider in workspace B, and an unauthenticated visitor.
begin;
\ir _helpers.psql

select plan(24);
select tests.setup_fixture();
reset role;

------------------------------------------------------------------------------
-- Founders A and B see the same shared records.
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select results_eq(
  $$ select label from public.properties order by label $$,
  array['Fixture co-living property (fictional)', 'Second fixture property (fictional)'],
  'founder A sees both workspace A properties and nothing else');
select is((select count(*)::int from public.spaces), 3, 'founder A sees workspace A spaces only');
select is((select count(*)::int from public.workspaces), 1, 'founder A sees only workspace A');
select is((select count(*)::int from public.workspace_memberships), 5, 'founder A sees co-members (including revoked) of workspace A');

select tests.authenticate_as('founder_b');
select results_eq(
  $$ select label from public.properties order by label $$,
  array['Fixture co-living property (fictional)', 'Second fixture property (fictional)'],
  'founder B sees the same properties as founder A');
select is((select count(*)::int from public.spaces), 3, 'founder B sees the same spaces');
select ok((select count(*) > 0 from public.audit_events), 'founder B sees workspace A activity');
select is(
  (select count(*)::int from public.activity_events where actor_display_name = 'Founder A' and event_type = 'space.created'),
  3, 'activity identifies founder A as the actor of the spaces A created');

------------------------------------------------------------------------------
-- Viewer reads but cannot write.
------------------------------------------------------------------------------
select tests.authenticate_as('viewer');
select is((select count(*)::int from public.properties), 2, 'viewer can read workspace A properties');
select throws_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'Viewer room', 'bedroom') $$,
  'PT403', 'forbidden', 'viewer cannot create a space');

------------------------------------------------------------------------------
-- Outsider (workspace B) cannot see or touch workspace A.
------------------------------------------------------------------------------
select tests.authenticate_as('outsider');
select results_eq($$ select label from public.properties $$, array['Outsider property (fictional)'],
  'outsider sees only workspace B');
select is_empty($$ select id from public.spaces where property_id = tests.id('prop_a1') $$,
  'outsider cannot read workspace A spaces by ID');
select is_empty($$ select id from public.audit_events where workspace_id = tests.id('ws_a') $$,
  'outsider cannot read workspace A audit events');
select is_empty($$ select id from public.workspace_memberships where workspace_id = tests.id('ws_a') $$,
  'outsider cannot enumerate workspace A members');
select throws_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'Intruder room', 'bedroom') $$,
  'PT404', 'not_found', 'outsider gets 404 (no existence leak) creating a space in workspace A');
select throws_ok(
  $$ select public.update_space(tests.id('kitchen_a1'), 1, 'Hijacked', 'kitchen', 'shared', null, null, 0, 'active') $$,
  'PT404', 'not_found', 'outsider gets 404 updating a workspace A space');
select throws_ok(
  $$ select public.create_property(tests.id('ws_a'), 'Intruder property', 'AU-NSW', 'Australia/Sydney', 'AUD') $$,
  'PT404', 'not_found', 'outsider cannot create a property in workspace A by supplying its ID');

------------------------------------------------------------------------------
-- Revoked member loses access immediately.
------------------------------------------------------------------------------
select tests.authenticate_as('revoked');
select is_empty($$ select id from public.properties $$, 'revoked member sees no properties');
select throws_ok(
  $$ select public.create_space(tests.id('prop_a1'), 'Ghost room', 'bedroom') $$,
  'PT404', 'not_found', 'revoked member cannot write');

-- Revoke founder B mid-session: the next query is already denied.
select tests.clear_claims();
reset role;
select private.admin_revoke_membership(tests.id('ws_a'), tests.id('user:founder_b'));
select tests.authenticate_as('founder_b');
select is_empty($$ select id from public.properties $$, 'revocation takes effect on the next query');

------------------------------------------------------------------------------
-- Unauthenticated visitor.
------------------------------------------------------------------------------
select tests.authenticate_as_anon();
select throws_ok($$ select count(*) from public.properties $$, '42501', null,
  'anon cannot read properties');
select throws_ok($$ select count(*) from public.audit_events $$, '42501', null,
  'anon cannot read audit events');
select throws_ok($$ select public.create_space(gen_random_uuid(), 'x', 'bedroom') $$, '42501', null,
  'anon cannot execute commands');

------------------------------------------------------------------------------
-- Authenticated user with no membership at all.
------------------------------------------------------------------------------
select tests.clear_claims();
reset role;
select tests.create_user('stranger');
select tests.authenticate_as('stranger');
select is_empty($$ select id from public.workspaces union all select id from public.properties $$,
  'an authenticated user without membership sees nothing');

select tests.clear_claims();
reset role;
select * from finish();
rollback;
