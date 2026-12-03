-- Last-active-owner invariant across every path (review item B): admin
-- revocation, admin demotion, the service role, direct SQL, auth-user
-- deletion, reactivation, and the documented recovery order.
-- Concurrent ownership changes are in tests/security/concurrency.test.ts.
begin;
\ir _helpers.psql

select plan(14);
select tests.setup_fixture();
reset role;
-- Fixture: workspace A has exactly one active owner (founder_a).

select throws_ok(
  $$ select private.admin_revoke_membership(tests.id('ws_a'), tests.id('user:founder_a')) $$,
  'PT409', 'last_owner', 'an admin operation cannot revoke the last active owner');
select throws_ok(
  $$ select private.admin_grant_membership(tests.id('ws_a'), tests.id('user:founder_a'), 'editor', 'Founder A') $$,
  'PT409', 'last_owner', 'an admin operation cannot demote the last active owner');

select tests.authenticate_as_service_role();
select throws_ok(
  $$ select public.admin_revoke_membership(tests.id('ws_a'), tests.id('user:founder_a')) $$,
  'PT409', 'last_owner', 'nor can the service key through the Data API wrapper');
select tests.clear_claims();
reset role;

select throws_ok(
  $$ update public.workspace_memberships set role = 'viewer' where user_id = tests.id('user:founder_a') and workspace_id = tests.id('ws_a') $$,
  'PT409', 'last_owner', 'direct SQL by the database owner cannot demote the last owner');
select throws_ok(
  $$ update public.workspace_memberships set status = 'revoked', revoked_at = now() where user_id = tests.id('user:founder_a') and workspace_id = tests.id('ws_a') $$,
  'PT409', 'last_owner', 'direct SQL cannot revoke the last owner');
select throws_ok(
  $$ delete from auth.users where id = tests.id('user:founder_a') $$,
  'PT409', 'last_owner', 'deleting the last owner''s auth account is refused (cascade)');

-- Recovery order: add a replacement owner first, then remove the old one.
select is((private.admin_grant_membership(tests.id('ws_a'), tests.id('user:founder_b'), 'owner', 'Founder B')).role,
  'owner', 'recovery step 1: an admin operation grants a replacement owner');
select is((private.admin_revoke_membership(tests.id('ws_a'), tests.id('user:founder_a'))).status,
  'revoked', 'recovery step 2: the previous owner can now be revoked');
select throws_ok(
  $$ select private.admin_revoke_membership(tests.id('ws_a'), tests.id('user:founder_b')) $$,
  'PT409', 'last_owner', 'the replacement is now the last owner and is protected');

-- Reactivation.
select is((private.admin_grant_membership(tests.id('ws_a'), tests.id('user:founder_a'), 'owner', 'Founder A')).status,
  'active', 'a revoked owner can be reactivated by the named operation');
select is((private.admin_revoke_membership(tests.id('ws_a'), tests.id('user:founder_b'))).status,
  'revoked', 'with two owners again, one can be revoked');
select is(
  (select count(*)::int from public.workspace_memberships where workspace_id = tests.id('ws_a') and role = 'owner' and status = 'active'),
  1, 'exactly one active owner remains');

-- Member commands are protected by the same trigger.
select is((private.admin_grant_membership(tests.id('ws_a'), tests.id('user:founder_b'), 'owner', 'Founder B')).role, 'owner',
  'founder B is an owner again');
select tests.authenticate_as('founder_b');
select is(
  (public.revoke_membership((select id from public.workspace_memberships where user_id = tests.id('user:founder_a') and workspace_id = tests.id('ws_a')),
                            (select version from public.workspace_memberships where user_id = tests.id('user:founder_a') and workspace_id = tests.id('ws_a')))).status,
  'revoked', 'an owner can revoke another owner while one remains');

select tests.clear_claims();
reset role;
select * from finish();
rollback;
