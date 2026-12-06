-- Synthetic lease-intake rows as the CONSOLIDATED schema (20261204010000,
-- 2026-12-04.consolidated) recorded them, loaded on top of the populated M1
-- fixture by `npm run db:check-upgrade` to prove the Phase 2 upgrade:
-- a finalised, verified lease document; the draft tenancy and proposed lease
-- version that finalize_lease_document created; a succeeded extraction run;
-- evidence; one pending and one owner-verified fact.
--
-- Written directly as the database owner because the worker path needs a
-- running Storage service. Fictional values only. Never applied to a hosted
-- database.
\set ON_ERROR_STOP on

begin;

create temporary table c_ids on commit drop as
select w.id as workspace_id, p.id as property_id,
       '00000000-0000-4000-8000-00000000f001'::uuid as owner_id,
       '00000000-0000-4000-8000-0000000c0d01'::uuid as document_id,
       '00000000-0000-4000-8000-0000000c0e01'::uuid as tenancy_id,
       '00000000-0000-4000-8000-0000000c0f01'::uuid as lease_id,
       '00000000-0000-4000-8000-0000000c1001'::uuid as run_id,
       '00000000-0000-4000-8000-0000000c1101'::uuid as evidence_id,
       '00000000-0000-4000-8000-0000000c1201'::uuid as rent_proposal_id,
       '00000000-0000-4000-8000-0000000c1202'::uuid as start_proposal_id
  from public.workspaces w join public.properties p on p.workspace_id = w.id
 where w.slug = 'upgrade-fixture'
 limit 1;

insert into public.documents (id, workspace_id, property_id, original_name, media_type, byte_size, sha256, object_key,
  document_kind, ingestion_state, finalized_at, verified_at, created_by, updated_by)
select document_id, workspace_id, property_id, 'synthetic-lease.txt', 'text/plain', 120, repeat('c', 64),
       workspace_id::text || '/' || property_id::text || '/' || document_id::text || '/original',
       'lease', 'ready', now(), now(), owner_id, owner_id
  from c_ids;

insert into public.tenancies (id, workspace_id, property_id, label, created_by, updated_by)
select tenancy_id, workspace_id, property_id, 'Unit 1 tenancy', owner_id, owner_id from c_ids;

insert into public.lease_versions (id, workspace_id, property_id, tenancy_id, version_no, title, source_sha256,
  source_media_type, source_byte_size, source_document_id, created_by, updated_by)
select lease_id, workspace_id, property_id, tenancy_id, 1, 'synthetic-lease.txt', repeat('c', 64), 'text/plain', 120,
       document_id, owner_id, owner_id
  from c_ids;

insert into public.document_links (workspace_id, property_id, document_id, lease_version_id, link_kind, created_by)
select workspace_id, property_id, document_id, lease_id, 'lease_source', owner_id from c_ids;

insert into public.extraction_runs (id, workspace_id, property_id, document_id, lease_version_id, extraction_kind,
  status, started_at, finished_at, attempts, requested_by)
select run_id, workspace_id, property_id, document_id, lease_id, 'lease', 'succeeded', now(), now(), 1, owner_id from c_ids;

insert into public.evidence (id, workspace_id, property_id, document_id, locator_kind, text_start, text_end, excerpt,
  source_hash, extraction_run_id, extraction_version)
select evidence_id, workspace_id, property_id, document_id, 'text_offset', 0, 24, 'Rent: $1,000 per month', repeat('c', 64),
       run_id, 'fixture-1'
  from c_ids;

insert into public.fact_proposals (id, workspace_id, property_id, subject_kind, lease_version_id, field_key, value_type,
  value_json, extraction_status, status, actor_kind, extraction_run_id)
select rent_proposal_id, workspace_id, property_id, 'lease_version', lease_id, 'rent_amount', 'money',
       '{"amount_minor": 100000, "currency": "AUD"}'::jsonb, 'found', 'pending', 'system', run_id from c_ids
union all
select start_proposal_id, workspace_id, property_id, 'lease_version', lease_id, 'lease_start', 'date',
       '"2026-01-01"'::jsonb, 'found', 'pending', 'system', run_id from c_ids;

insert into public.fact_proposal_evidence (workspace_id, property_id, proposal_id, evidence_id)
select workspace_id, property_id, rent_proposal_id, evidence_id from c_ids
union all
select workspace_id, property_id, start_proposal_id, evidence_id from c_ids;

-- The owner verified the rent before the upgrade.
update public.fact_proposals set status = 'verified' where id = (select rent_proposal_id from c_ids);
insert into public.verified_facts (workspace_id, property_id, proposal_id, subject_kind, lease_version_id, field_key,
  value_type, value_json, verified_by, updated_by)
select workspace_id, property_id, rent_proposal_id, 'lease_version', lease_id, 'rent_amount', 'money',
       '{"amount_minor": 100000, "currency": "AUD"}'::jsonb, owner_id, owner_id from c_ids;

commit;
