-- Synthetic, populated M1 workspace used by `npm run db:check-migrations` to
-- prove the upgrade path from the exact released M1 schema
-- (20261203044859_membership_and_admin_commands.sql, schema 2026-12-03.m1).
--
-- Loaded ONLY into a local database reset to that release point. Every
-- record is written through the released M1 commands as a signed-in member,
-- so audit events, domain events and the outbox are populated the same way
-- they would be on hosted staging. Fictional names and example.test
-- addresses only. Never applied to a hosted database.
\set ON_ERROR_STOP on

begin;

-- Two fictional founders and a viewer.
insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-4000-8000-00000000f001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'upgrade-owner@example.test', '', now(), '{}', '{}', now(), now()),
  ('00000000-0000-4000-8000-00000000f002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'upgrade-editor@example.test', '', now(), '{}', '{}', now(), now()),
  ('00000000-0000-4000-8000-00000000f003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'upgrade-viewer@example.test', '', now(), '{}', '{}', now(), now());

create temporary table upgrade_ids (name text primary key, id uuid not null) on commit drop;
grant select, insert on upgrade_ids to authenticated;

insert into upgrade_ids
select 'workspace', (public.admin_create_workspace('Upgrade fixture (synthetic)', 'upgrade-fixture', 'synthetic')).id;
select public.admin_grant_membership((select id from upgrade_ids where name = 'workspace'),
  '00000000-0000-4000-8000-00000000f001', 'owner', 'Upgrade Owner');
select public.admin_grant_membership((select id from upgrade_ids where name = 'workspace'),
  '00000000-0000-4000-8000-00000000f002', 'editor', 'Upgrade Editor');
select public.admin_grant_membership((select id from upgrade_ids where name = 'workspace'),
  '00000000-0000-4000-8000-00000000f003', 'viewer', 'Upgrade Viewer');

-- Act as the owner, exactly as PostgREST does.
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-00000000f001',
  'role', 'authenticated', 'email', 'upgrade-owner@example.test')::text, true);
set local role authenticated;

insert into upgrade_ids select 'property', (public.create_property(
  (select id from upgrade_ids where name = 'workspace'), 'Fixture House', 'AU-NSW', 'Australia/Sydney', 'AUD')).id;
insert into upgrade_ids select 'building', (public.create_space(
  (select id from upgrade_ids where name = 'property'), 'Main building', 'building', 'shared')).id;
insert into upgrade_ids select 'bedroom_a', (public.create_space(
  (select id from upgrade_ids where name = 'property'), 'Bedroom A', 'bedroom', 'private',
  (select id from upgrade_ids where name = 'building'))).id;
insert into upgrade_ids select 'kitchen', (public.create_space(
  (select id from upgrade_ids where name = 'property'), 'Shared kitchen', 'kitchen', 'shared',
  (select id from upgrade_ids where name = 'building'))).id;
insert into upgrade_ids select 'oven', (public.create_asset(
  (select id from upgrade_ids where name = 'property'), 'Oven', 'appliance',
  (select id from upgrade_ids where name = 'kitchen'))).id;
insert into upgrade_ids select 'smoke_alarm', (public.create_asset(
  (select id from upgrade_ids where name = 'property'), 'Smoke alarm', 'safety',
  (select id from upgrade_ids where name = 'building'))).id;
insert into upgrade_ids select 'contractor', (public.create_party(
  (select id from upgrade_ids where name = 'workspace'), 'organization', 'Fictional Plumbing Co')).id;
insert into upgrade_ids select 'contractor_link', (public.link_property_party(
  (select id from upgrade_ids where name = 'property'), (select id from upgrade_ids where name = 'contractor'),
  'contractor')).id;
select public.record_authority_version((select id from upgrade_ids where name = 'property'), 1,
  'learning_only', null, 'Synthetic upgrade fixture');
-- A second version of a record, so the upgrade carries edited rows too.
select public.update_space((select id from upgrade_ids where name = 'bedroom_a'), 1, 'Bedroom A (renamed)',
  'bedroom', 'private', (select id from upgrade_ids where name = 'building'), null, 0, 'active');

reset role;
commit;
