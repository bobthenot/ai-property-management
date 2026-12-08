-- Applicant screening (20261210060000): criteria, vacancies, the applicant's
-- token-gated functions, and the owner's decision rules. All names, numbers
-- and contact details are fictional.
begin;
\ir _helpers.psql

select plan(32);
select tests.setup_fixture();
reset role;

------------------------------------------------------------------------------
-- Criteria sets
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.save_screening_criteria(%L, %L::jsonb) $$, tests.id('prop_a1'),
    '{"criteria":[{"key":"x","label":"x","kind":"fact_yes_no","fact":"has_children","passIf":false,"onFail":"deny"}],"conditions":[],"requiredDocuments":[]}'),
  'PT422', 'protected_fact', 'a criterion on a protected attribute is refused');

insert into tests.ids select 'set1', (public.save_screening_criteria(tests.id('prop_a1'), '{
  "requiredDocuments": ["photo_id"],
  "criteria": [
    {"key":"income","label":"Income 3x rent","kind":"income_multiple","multiple":3,"onFail":"conditions"},
    {"key":"occupants","label":"Max 2 people","kind":"max_occupants","max":2,"onFail":"deny"}
  ],
  "conditions": [{"kind":"guarantor","label":"A guarantor"}]
}'::jsonb) ->> 'id')::uuid;
select throws_ok(
  format($$ select public.open_vacancy(%L, null, 'Room 1', 90000, '2027-01-01', %L) $$, tests.id('prop_a1'), repeat('a', 64)),
  'PT409', 'no_published_criteria', 'no vacancy before criteria are published');
select lives_ok(format($$ select public.publish_screening_criteria(%L) $$, tests.id('set1')), 'the owner publishes the set');
select tests.clear_claims();
reset role;

select throws_ok(
  format($$ update public.screening_criteria_sets set criteria = '{"criteria":[]}' where id = %L $$, tests.id('set1')),
  'PT422', 'criteria_published_immutable', 'a published set never changes');

select tests.authenticate_as('viewer');
select throws_ok(
  format($$ select public.open_vacancy(%L, null, 'Room 1', 90000, '2027-01-01', %L) $$, tests.id('prop_a1'), repeat('a', 64)),
  'PT403', null, 'a viewer cannot open a vacancy');
select tests.clear_claims();
reset role;

create temp table vh as select private.token_hash('vacancy-token-0000000000000000000000000001') h;
grant select on vh to authenticated;
select tests.authenticate_as('founder_a');
insert into tests.ids select 'vac1', (public.open_vacancy(tests.id('prop_a1'), null, 'Room 1', 90000, '2027-01-01',
  (select h from vh)) ->> 'id')::uuid;
select is((select count(*)::int from public.vacancies where id = tests.id('vac1')), 1, 'the owner opens a vacancy');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- The applicant (anon), with tokens only
------------------------------------------------------------------------------
select tests.authenticate_as_anon();
select ok(public.applicant_vacancy('vacancy-token-0000000000000000000000000001') -> 'criteria' is not null,
  'anyone with the link sees the published criteria');
select is(public.applicant_vacancy('wrong-token-0000000000000000000000000000001'), null, 'a wrong link shows nothing');
select throws_ok($$ select count(*) from public.applications $$, '42501', null, 'anon cannot read applications');
select throws_ok($$ select count(*) from public.vacancies $$, '42501', null, 'anon cannot read vacancies');
select lives_ok($$ select public.applicant_start('vacancy-token-0000000000000000000000000001',
  'app-token-0000000000000000000000000000000001', 'Pat Example', '+15555550199', '', 'en') $$, 'an applicant starts');
select throws_ok($$ select public.applicant_view('app-token-0000000000000000000000000000000002') $$,
  'PT404', 'not_found', 'another token reaches nothing');
select throws_ok($$ select public.applicant_save_answers('app-token-0000000000000000000000000000000001', '{"nationality": true}') $$,
  'PT422', 'invalid_field', 'answers outside the criteria are refused');
select lives_ok($$ select public.applicant_save_answers('app-token-0000000000000000000000000000000001',
  '{"household_monthly_income": 250000, "occupants": 2}') $$, 'answers are saved as draft facts');
select throws_ok($$ select public.applicant_submit('app-token-0000000000000000000000000000000001') $$,
  'PT422', 'application_incomplete', 'cannot submit without the required document and consent');
select lives_ok($$ select public.applicant_consent('app-token-0000000000000000000000000000000001', 'Pat Example', repeat('b', 64)) $$,
  'consent is recorded');
select tests.clear_claims();
reset role;
select is((select count(*)::int from public.application_facts where status = 'draft' and source = 'applicant'), 2, 'two draft facts');
-- The upload itself goes to storage; here the reservation is marked ready directly.
insert into public.application_documents (workspace_id, property_id, application_id, doc_type, object_key, file_name, media_type, byte_size, sha256, state)
select a.workspace_id, a.property_id, a.id, 'photo_id', 'k/' || a.id, 'id.pdf', 'application/pdf', 10, repeat('c', 64), 'ready'
  from public.applications a where a.vacancy_id = tests.id('vac1');
insert into tests.ids select 'app1', id from public.applications where vacancy_id = tests.id('vac1');
select tests.authenticate_as_anon();
select is(public.applicant_submit('app-token-0000000000000000000000000000000001') ->> 'status', 'submitted', 'the complete application is submitted');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- The owner decides; the database enforces the rules
------------------------------------------------------------------------------
select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.set_application_fact(%L, 'religion', 'true'::jsonb, true) $$, tests.id('app1')),
  'PT422', null, 'no protected fact can be recorded');
select lives_ok(format($$ select public.set_application_fact(%L, 'household_monthly_income', '250000'::jsonb, true) $$, tests.id('app1')), 'owner confirms income');
select lives_ok(format($$ select public.set_application_fact(%L, 'monthly_rent', '90000'::jsonb, true) $$, tests.id('app1')), 'owner confirms rent');
select lives_ok(format($$ select public.set_application_fact(%L, 'occupants', '2'::jsonb, true) $$, tests.id('app1')), 'owner confirms occupants');
insert into tests.ids select 'eval1', (public.record_screening_evaluation(tests.id('app1'), '2026-12-10',
  '[{"key":"income","result":"fail","onFail":"conditions"},{"key":"occupants","result":"pass","onFail":"deny"}]'::jsonb,
  'approve_with_conditions', 'Income is below 3 times the rent. Occupants within the limit.') ->> 'id')::uuid;

select throws_ok(
  format($$ select public.decide_application(%L, %L, 'deny', '{occupants}', null, '{}', null, 'Sorry.') $$, tests.id('app1'), tests.id('eval1')),
  'PT422', 'reason_not_a_failed_criterion', 'a denial cannot cite a criterion that passed');
select throws_ok(
  format($$ select public.decide_application(%L, %L, 'approve_with_conditions', '{income}', null, '{extra_deposit}', null, 'OK.') $$, tests.id('app1'), tests.id('eval1')),
  'PT422', 'condition_not_offered', 'conditions only from the published menu');
select throws_ok(
  format($$ select public.decide_application(%L, %L, 'deny', '{income}', null, '{}', null, 'Sorry.') $$, tests.id('app1'), tests.id('eval1')),
  'PT422', 'departure_reason_required', 'departing from the recommendation needs a reason');
select tests.clear_claims();
reset role;

select tests.authenticate_as_anon();
select lives_ok($$ select public.applicant_request_accommodation('app-token-0000000000000000000000000000000001', 'I use a wheelchair; can the viewing be at the ground floor?') $$,
  'the applicant asks for an accommodation');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_a');
select throws_ok(
  format($$ select public.decide_application(%L, %L, 'approve_with_conditions', '{income}', null, '{guarantor}', null, 'Approved with a guarantor.') $$, tests.id('app1'), tests.id('eval1')),
  'PT409', 'accommodation_request_open', 'no decision while an accommodation request is open');
select lives_ok(format($$ select public.resolve_accommodation(%L) $$, tests.id('app1')), 'the owner handles it');
select lives_ok(
  format($$ select public.decide_application(%L, %L, 'approve_with_conditions', '{income}', null, '{guarantor}', null, 'Approved with a guarantor.') $$, tests.id('app1'), tests.id('eval1')),
  'the recommended decision needs no reason');
select is((select status from public.applications where id = tests.id('app1')), 'decided', 'the application is decided');
select throws_ok(
  format($$ select public.decide_application(%L, %L, 'deny', '{income}', null, '{}', 'Changed my mind after all.', 'Sorry.') $$, tests.id('app1'), tests.id('eval1')),
  'PT409', 'application_not_submitted', 'one decision per application');
select tests.clear_claims();
reset role;

select tests.authenticate_as_anon();
select is(public.applicant_view('app-token-0000000000000000000000000000000001') -> 'notices' -> 0 ->> 'kind', 'approved_with_conditions',
  'the applicant sees the notice on their page');
select tests.clear_claims();
reset role;

select * from finish();
rollback;
