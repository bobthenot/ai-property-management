-- Tenant paperwork (20261209200000): consent requests, owner-published forms,
-- the tenant's signature and the owner's decision. Nothing reaches the tenant
-- without the owner's approval. All names, numbers and texts are fictional.
begin;
\ir _helpers.psql

select plan(37);
select tests.setup_fixture();
reset role;

create function tests.sha(p text) returns text language sql as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
create function tests.form_payload(p_to text) returns jsonb language sql as $$
  select jsonb_build_object('channel', 'sms', 'to', p_to, 'text', 'Here is the pet form from the landlord: https://example.test/f/T')
$$;

------------------------------------------------------------------------------
-- A request with no published form yet
------------------------------------------------------------------------------
insert into tests.ids select 'req_pet', (public.agent_request_consent(tests.id('prop_a1'), '+15555550400', 'pet',
  'can I get a dog?', 'en', null) -> 'request' ->> 'id')::uuid;
select is((select status from public.consent_requests where id = tests.id('req_pet')), 'requested', 'the tenant''s yes opens a request');
select ok((public.agent_request_consent(tests.id('prop_a1'), '+15555550400', 'pet', 'a dog please', 'en', null) ->> 'existing')::boolean,
  'asking again joins the open request');
select is((select count(*)::int from public.consent_requests where property_id = tests.id('prop_a1')), 1, 'still one request');
select is(public.agent_consent_requests_needing_form(tests.id('prop_a1')), '[]'::jsonb, 'no published form: nothing to propose');
select throws_ok(
  format($$ select public.agent_propose_consent_form(%L, %L, tests.form_payload('+15555550400'), 'Send the pet form') $$,
    tests.id('req_pet'), tests.sha('T')),
  'PT409', 'no_published_form', 'a form cannot be proposed before the owner publishes one');

------------------------------------------------------------------------------
-- Publishing a form: editor or above, validated, immutable
------------------------------------------------------------------------------
select tests.authenticate_as('viewer');
select throws_ok(
  format($$ select public.publish_form_template(%L, 'pet', 'en', 'Pet agreement', '[]', 'The tenant pays for any damage the pet causes.') $$,
    tests.id('prop_a1')),
  'PT403', null, 'a viewer cannot publish a form');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_b');
select throws_ok(
  format($$ select public.publish_form_template(%L, 'pet', 'en', 'Pet agreement', '[{"key":"Bad Key","label":"x","kind":"text"}]',
    'The tenant pays for any damage the pet causes.') $$, tests.id('prop_a1')),
  'PT422', null, 'malformed questions are refused');
select throws_ok(
  format($$ select public.publish_form_template(%L, 'boat', 'en', 'Boat agreement', '[]', 'The tenant pays for any damage the boat causes.') $$,
    tests.id('prop_a1')),
  'PT422', null, 'only known request types');
insert into tests.ids select 'tpl_v1', (public.publish_form_template(tests.id('prop_a1'), 'pet', 'en', 'Pet agreement',
  '[{"key":"pet_name","label":"Pet''s name","kind":"text","required":true},{"key":"breed","label":"Breed","kind":"text"}]',
  'Draft one. The tenant pays for any damage the pet causes.') ->> 'id')::uuid;
insert into tests.ids select 'tpl_v2', (public.publish_form_template(tests.id('prop_a1'), 'pet', 'en', 'Pet agreement',
  '[{"key":"pet_name","label":"Pet''s name","kind":"text","required":true},{"key":"breed","label":"Breed","kind":"text"}]',
  'The tenant pays for any damage, cleaning or noise complaints caused by the pet.') ->> 'id')::uuid;
select tests.clear_claims();
reset role;
select is((select status from public.consent_form_templates where id = tests.id('tpl_v1')), 'retired', 'publishing again retires the old form');
select is((select template_version from public.consent_form_templates where id = tests.id('tpl_v2')), 2, 'the new form is version 2');
select is((select agreement_sha256 from public.consent_form_templates where id = tests.id('tpl_v2')),
  tests.sha('The tenant pays for any damage, cleaning or noise complaints caused by the pet.'), 'the agreement hash is stored');
select throws_ok(
  format($$ update public.consent_form_templates set agreement = 'Changed words for the agreement here.' where id = %L $$, tests.id('tpl_v2')),
  'PT422', null, 'a published form''s words never change');
select tests.authenticate_as('founder_a');
select throws_ok(
  $$ insert into public.consent_requests (workspace_id, property_id, request_type, tenant_contact, summary)
     select workspace_id, id, 'pet', '+15555550499', 'x' from public.properties limit 1 $$,
  '42501', null, 'members cannot write requests directly');
select throws_ok(
  format($$ select public.agent_request_consent(%L, '+15555550401', 'pet', 'x') $$, tests.id('prop_a1')),
  '42501', null, 'a signed-in member cannot call the runtime commands');
select tests.clear_claims();
reset role;

------------------------------------------------------------------------------
-- The agent proposes the form; only the owner's approval sends it
------------------------------------------------------------------------------
select is(jsonb_array_length(public.agent_consent_requests_needing_form(tests.id('prop_a1'))), 1, 'the waiting request now needs its form');
select throws_ok(
  format($$ select public.agent_propose_consent_form(%L, %L, tests.form_payload('+15555550999'), 'Send the pet form') $$,
    tests.id('req_pet'), tests.sha('T')),
  'PT422', null, 'the form goes only to the tenant who asked');
insert into tests.ids select 'a_form', (public.agent_propose_consent_form(tests.id('req_pet'), tests.sha('T'),
  tests.form_payload('+15555550400'), 'Send the pet form to the tenant') ->> 'id')::uuid;
select is((select status from public.outbound_actions where id = tests.id('a_form')), 'awaiting_approval', 'the form link waits for the owner');
select is(public.agent_consent_requests_needing_form(tests.id('prop_a1')), '[]'::jsonb, 'proposed once');
select is(public.agent_consent_form(tests.id('prop_a1'), tests.sha('T')), null, 'the link shows nothing before the owner sends it');
select throws_ok(
  format($$ select public.agent_begin_outbound_action(%L, %L, 'fake') $$, tests.id('a_form'),
    (select payload_sha256 from public.outbound_actions where id = tests.id('a_form'))),
  'PT409', 'action_not_approved', 'the runtime cannot send the form without approval');

select tests.authenticate_as('founder_a');
select is((public.decide_outbound_action(tests.id('a_form'), 1, 'approve',
  (select payload_sha256 from public.outbound_actions where id = tests.id('a_form')))).status, 'approved', 'the owner approves the form text');
select tests.clear_claims();
reset role;
select public.agent_begin_outbound_action(tests.id('a_form'), (select payload_sha256 from public.outbound_actions where id = tests.id('a_form')), 'fake');
select public.agent_finish_outbound_action(tests.id('a_form'), 'confirmed', 'fake:1', '{}'::jsonb, null);
select is((select status from public.consent_requests where id = tests.id('req_pet')), 'form_sent', 'a confirmed send moves the request on');
select ok((select token_expires_at > now() + interval '13 days' from public.consent_requests where id = tests.id('req_pet')),
  'the link lasts 14 days from sending');
select is(public.agent_consent_form(tests.id('prop_a1'), tests.sha('T')) ->> 'agreementSha256',
  tests.sha('The tenant pays for any damage, cleaning or noise complaints caused by the pet.'), 'the page shows the published version');

------------------------------------------------------------------------------
-- The tenant signs
------------------------------------------------------------------------------
select throws_ok(
  format($$ select public.agent_sign_consent_form(%L, %L, 'Rosa Fixture', '{"pet_name":"Luna"}', %L) $$,
    tests.id('prop_a1'), tests.sha('T'), tests.sha('Draft one. The tenant pays for any damage the pet causes.')),
  'PT409', 'agreement_changed', 'a signature must be for the words the page showed');
select throws_ok(
  format($$ select public.agent_sign_consent_form(%L, %L, 'Rosa Fixture', '{"breed":"Labrador"}', %L) $$,
    tests.id('prop_a1'), tests.sha('T'), (select agreement_sha256 from public.consent_form_templates where id = tests.id('tpl_v2'))),
  'PT422', null, 'required answers are required');
select is(public.agent_sign_consent_form(tests.id('prop_a1'), tests.sha('T'), 'Rosa Fixture',
  '{"pet_name":"Luna","breed":"Labrador","extra":"ignored"}',
  (select agreement_sha256 from public.consent_form_templates where id = tests.id('tpl_v2')), '203.0.113.7', 'Fixture browser') ->> 'status',
  'signed', 'the tenant signs');
select is((select answers from public.consent_signatures where request_id = tests.id('req_pet') and signer_kind = 'tenant'),
  '{"pet_name":"Luna","breed":"Labrador"}'::jsonb, 'only the form''s own answers are kept');
select throws_ok(
  format($$ select public.agent_sign_consent_form(%L, %L, 'Rosa Fixture', '{"pet_name":"Luna"}', %L) $$,
    tests.id('prop_a1'), tests.sha('T'), (select agreement_sha256 from public.consent_form_templates where id = tests.id('tpl_v2'))),
  'PT409', 'form_already_signed', 'a form is signed once');
select throws_ok(
  $$ update public.consent_signatures set signer_name = 'Someone Else' $$, null, null, 'signatures never change');

------------------------------------------------------------------------------
-- The owner decides
------------------------------------------------------------------------------
select tests.authenticate_as('viewer');
select throws_ok(
  format($$ select public.decide_consent_request(%L, 3, 'approve') $$, tests.id('req_pet')),
  'PT403', null, 'a viewer cannot decide');
select tests.clear_claims();
reset role;
select tests.authenticate_as('founder_a');
select is(public.decide_consent_request(tests.id('req_pet'), (select version from public.consent_requests where id = tests.id('req_pet')),
  'approve', null, 'Good news, the landlord said yes to your pet.') ->> 'status', 'approved', 'the owner approves');
select tests.clear_claims();
reset role;
select is((select signer_name from public.consent_signatures where request_id = tests.id('req_pet') and signer_kind = 'owner'),
  'Founder A', 'approving a signed form is the owner''s signature');
select is((select status from public.outbound_actions where subject_id = tests.id('req_pet') and kind = 'tenant_message'),
  'approved', 'the reply to the tenant is approved with the decision');
select ok(
  exists (select 1 from public.audit_events where entity_id = tests.id('req_pet') and event_type = 'consent_request.decided'),
  'the decision is in the audit trail');

-- Deciding without a form closes the waiting form link.
insert into tests.ids select 'req_guest', (public.agent_request_consent(tests.id('prop_a1'), '+15555550402', 'guest',
  'my sister is staying 3 weeks', 'en', null) -> 'request' ->> 'id')::uuid;
select tests.authenticate_as('founder_b');
select is(public.decide_consent_request(tests.id('req_guest'), 1, 'decline', 'Too long for this unit') ->> 'status', 'declined',
  'the owner can decide without a form');
select throws_ok(
  format($$ select public.decide_consent_request(%L, 2, 'approve') $$, tests.id('req_guest')),
  'PT409', 'request_not_decidable', 'a decided request stays decided');
select tests.clear_claims();
reset role;

select * from finish();
rollback;
