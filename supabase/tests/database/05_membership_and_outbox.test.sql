-- Membership administration (ADR-0013 D) and the outbox worker contract
-- (contract §5): no self-escalation, owner protection, admin operations only
-- with the server-side key, and SKIP LOCKED leasing with bounded retries.
begin;
\ir _helpers.psql

select plan(19);
select tests.setup_fixture();
reset role;

create function tests.membership(p_name text) returns public.workspace_memberships
language sql stable security definer set search_path = '' as $$
  select * from public.workspace_memberships
   where user_id = tests.id('user:' || p_name) and workspace_id = tests.id('ws_a')
$$;

------------------------------------------------------------------------------
-- Role changes
------------------------------------------------------------------------------
select tests.authenticate_as('founder_b');
select throws_ok(
  format($$ select public.change_membership_role(%L, %s, 'owner') $$,
         (tests.membership('founder_b')).id, (tests.membership('founder_b')).version),
  'PT403', 'forbidden', 'an editor cannot promote themselves');
select throws_ok(
  format($$ select public.revoke_membership(%L, %s) $$,
         (tests.membership('founder_a')).id, (tests.membership('founder_a')).version),
  'PT403', 'forbidden', 'an editor cannot revoke the owner');

select tests.authenticate_as('admin_user');
select throws_ok(
  format($$ select public.change_membership_role(%L, %s, 'owner') $$,
         (tests.membership('founder_b')).id, (tests.membership('founder_b')).version),
  'PT403', 'owner_role_requires_owner', 'an admin cannot grant the owner role');
select throws_ok(
  format($$ select public.revoke_membership(%L, %s) $$,
         (tests.membership('founder_a')).id, (tests.membership('founder_a')).version),
  'PT403', 'owner_role_requires_owner', 'an admin cannot revoke an owner');
select throws_ok(
  format($$ select public.change_membership_role(%L, %s, 'owner') $$,
         (tests.membership('admin_user')).id, (tests.membership('admin_user')).version),
  'PT403', 'cannot_change_own_membership', 'an admin cannot change their own role');
select is(
  (public.change_membership_role((tests.membership('viewer')).id, (tests.membership('viewer')).version, 'editor')).role,
  'editor', 'an admin can promote a viewer to editor');

select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.change_membership_role(%L, %s, 'editor') $$,
         (tests.membership('founder_a')).id, (tests.membership('founder_a')).version),
  'PT403', 'cannot_change_own_membership', 'the owner cannot demote themselves');
select is(
  (public.change_membership_role((tests.membership('founder_b')).id, (tests.membership('founder_b')).version, 'owner')).role,
  'owner', 'an owner can make founder B an owner');
select tests.authenticate_as('founder_b');
select is(
  (public.change_membership_role((tests.membership('founder_a')).id, (tests.membership('founder_a')).version, 'editor')).role,
  'editor', 'with two owners, one owner can demote the other');
select throws_ok(
  format($$ select public.change_membership_role(%L, 1, 'viewer') $$, (tests.membership('viewer')).id),
  'PT409', 'version_conflict', 'role changes are version-checked');
select is(
  (public.revoke_membership((tests.membership('viewer')).id, (tests.membership('viewer')).version)).status,
  'revoked', 'an owner can revoke a member');
select is(
  (select event_type || ':' || (safe_metadata ->> 'to_role') from public.audit_events
    where entity_type = 'membership' and event_type = 'membership.role_changed' order by seq desc limit 1),
  'membership.role_changed:editor', 'role changes are audited with from/to roles');

------------------------------------------------------------------------------
-- Admin operations need the server-side key.
------------------------------------------------------------------------------
select throws_ok(
  $$ select public.admin_grant_membership(tests.id('ws_a'), tests.id('user:outsider'), 'owner', 'Sneaky') $$,
  '42501', null, 'an authenticated owner cannot call admin operations through the API');
select throws_ok(
  $$ select private.admin_grant_membership(tests.id('ws_a'), tests.id('user:outsider'), 'owner', 'Sneaky') $$,
  '42501', null, 'nor the private implementation');
select tests.authenticate_as_service_role();
select is(
  (public.admin_grant_membership(tests.id('ws_a'), tests.id('user:revoked'), 'viewer', 'Returning member')).status,
  'active', 'the service role can reactivate a revoked member through the named operation');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- Outbox worker contract.
------------------------------------------------------------------------------
create temp table claimed as select * from private.claim_outbox('internal.event_log', 'worker-1', 5, 60);
select is((select count(*)::int from claimed), 5, 'a worker claims up to its limit');
select is(
  (select count(*)::int from private.claim_outbox('internal.event_log', 'worker-2', 100, 60)
     where id in (select id from claimed)),
  0, 'leased rows are skipped by other workers');
select ok(private.complete_outbox((select min(id) from claimed), 'worker-1'), 'the leasing worker completes a row');
select is(
  (select private.fail_outbox((select max(id) from claimed), 'worker-1', 'temporary_failure', 1, 1)),
  'dead', 'a row that exhausts its attempts is dead-lettered for human inspection');

select * from finish();
rollback;
