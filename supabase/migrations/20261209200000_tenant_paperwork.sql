-- =============================================================================
-- Tenant paperwork (plan 7; founder decisions, 8 December 2026). Forward-only.
--
-- A tenant asks for something the lease says needs the landlord's OK (a pet,
-- a sublet, a long-stay guest, an alteration). The agent records a consent
-- request. Every request waits for the owner:
--
--   requested --(owner approves sending the form)--> form_sent
--             --(tenant signs on the link page)----> signed
--             --(owner approves or declines)-------> approved | declined
--
-- The owner may also decide a request directly, without a form. Nothing goes
-- to the tenant unless the owner approved it: the form link is an
-- outbound_actions row of kind tenant_form (awaiting approval), and the reply
-- after a decision is a tenant_message the owner's click approves.
--
-- Forms come from templates the owner publishes per property and request
-- type. Published templates never change (a new version is published
-- instead), and the tenant's signature records the SHA-256 of the exact
-- agreement text they saw. Signatures are append-only. The owner's approval
-- of a signed form is recorded as the owner's signature.
--
-- The tenant's form page is served by the agent runtime (like the job page,
-- /j/<token>), so these token functions are for service_role only; anon has
-- no access to anything here.
-- =============================================================================

grant create on schema private to property_os_command_owner;

------------------------------------------------------------------------------
-- 1. Form templates
------------------------------------------------------------------------------
create table public.consent_form_templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  request_type text not null,
  template_version integer not null,
  language text not null,
  title text not null,
  -- [{ "key": "pet_name", "label": "Pet's name", "kind": "text", "required": true }, ...]
  questions jsonb not null,
  agreement text not null,
  agreement_sha256 text not null,
  status text not null default 'published',
  published_by uuid not null,
  published_at timestamptz not null default now(),
  retired_by uuid,
  retired_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint consent_form_templates_workspace_id_id_key unique (workspace_id, id),
  constraint consent_form_templates_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint consent_form_templates_version_key unique (property_id, request_type, template_version),
  constraint consent_form_templates_type_check check (request_type in ('pet', 'sublet', 'guest', 'alteration')),
  constraint consent_form_templates_language_check check (language in ('en', 'es')),
  constraint consent_form_templates_title_check check (private.is_clean_text(title, 1, 120)),
  constraint consent_form_templates_agreement_check check (private.is_clean_text(agreement, 20, 20000)),
  constraint consent_form_templates_sha_check check (agreement_sha256 ~ '^[0-9a-f]{64}$'),
  constraint consent_form_templates_status_check check (status in ('published', 'retired')),
  constraint consent_form_templates_retired_check check ((status = 'retired') = (retired_at is not null)),
  constraint consent_form_templates_template_version_check check (template_version >= 1),
  constraint consent_form_templates_row_version_check check (version >= 1)
);
create unique index consent_form_templates_one_published on public.consent_form_templates (property_id, request_type)
  where status = 'published';

-- A published template's words never change; it can only be retired.
create function private.consent_form_templates_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.request_type, new.template_version, new.language, new.title, new.questions, new.agreement, new.agreement_sha256,
      new.published_by, new.published_at)
     is distinct from
     (old.request_type, old.template_version, old.language, old.title, old.questions, old.agreement, old.agreement_sha256,
      old.published_by, old.published_at) then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'consent_form_template'));
  end if;
  if old.status = 'retired' and new.status <> 'retired' then
    perform private.raise_error(409, 'invalid_transition', jsonb_build_object('state', old.status));
  end if;
  return new;
end;
$$;
create trigger consent_form_templates_guard before update on public.consent_form_templates
  for each row execute function private.consent_form_templates_guard();
create trigger consent_form_templates_prevent_scope_change before update on public.consent_form_templates
  for each row execute function private.prevent_scope_change();
create trigger consent_form_templates_touch before update on public.consent_form_templates
  for each row execute function private.touch_version();
create trigger consent_form_templates_no_delete before delete on public.consent_form_templates
  for each row execute function private.reject_mutation();

-- Questions: 0 to 15, each a short key, a label, a kind and required.
create function private.valid_form_questions(p_questions jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_questions) = 'array'
     and jsonb_array_length(p_questions) <= 15
     and not exists (
       select 1 from jsonb_array_elements(p_questions) q
        where jsonb_typeof(q) <> 'object'
           or not (q ? 'key' and q ? 'label' and q ? 'kind')
           or (q ->> 'key') !~ '^[a-z][a-z0-9_]{0,39}$'
           or not private.is_clean_text(q ->> 'label', 1, 120)
           or (q ->> 'kind') not in ('text', 'long_text', 'number', 'date', 'yes_no')
           or (q ? 'required' and jsonb_typeof(q -> 'required') <> 'boolean')
           or exists (select 1 from jsonb_object_keys(q) k where k not in ('key', 'label', 'kind', 'required')))
     and (select count(distinct q ->> 'key') from jsonb_array_elements(p_questions) q) = jsonb_array_length(p_questions)
$$;
alter table public.consent_form_templates
  add constraint consent_form_templates_questions_check check (private.valid_form_questions(questions));

------------------------------------------------------------------------------
-- 2. Consent requests
------------------------------------------------------------------------------
create table public.consent_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  request_type text not null,
  tenant_contact text not null,
  conversation_id uuid,
  language text not null default 'en',
  -- What the tenant asked, in their words (for the owner).
  summary text not null,
  status text not null default 'requested',
  -- The template the form link was made from, and the link's token (hash only).
  template_id uuid,
  token_hash text,
  form_sent_at timestamptz,
  token_expires_at timestamptz,
  signed_at timestamptz,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint consent_requests_workspace_id_id_key unique (workspace_id, id),
  constraint consent_requests_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint consent_requests_template_fkey foreign key (workspace_id, template_id)
    references public.consent_form_templates (workspace_id, id),
  constraint consent_requests_token_key unique (token_hash),
  constraint consent_requests_type_check check (request_type in ('pet', 'sublet', 'guest', 'alteration')),
  constraint consent_requests_contact_check check (private.is_clean_text(tenant_contact, 3, 254)),
  constraint consent_requests_language_check check (language in ('en', 'es')),
  constraint consent_requests_summary_check check (private.is_clean_text(summary, 1, 300)),
  constraint consent_requests_status_check check (status in ('requested', 'form_sent', 'signed', 'approved', 'declined')),
  constraint consent_requests_token_check check (token_hash is null or (token_hash ~ '^[0-9a-f]{64}$' and template_id is not null)),
  constraint consent_requests_sent_check check (status not in ('form_sent', 'signed') or (form_sent_at is not null and token_hash is not null)),
  constraint consent_requests_signed_check check (status <> 'signed' or signed_at is not null),
  constraint consent_requests_decided_check check ((status in ('approved', 'declined')) = (decided_at is not null and decided_by is not null)),
  constraint consent_requests_note_check check (decision_note is null or private.is_clean_text(decision_note, 1, 500)),
  constraint consent_requests_version_check check (version >= 1)
);
-- One open request per tenant and type: asking twice joins the first.
create unique index consent_requests_one_open on public.consent_requests (property_id, tenant_contact, request_type)
  where status in ('requested', 'form_sent', 'signed');
create index consent_requests_open_idx on public.consent_requests (workspace_id, status)
  where status in ('requested', 'form_sent', 'signed');

create function private.consent_requests_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.request_type, new.tenant_contact, new.conversation_id, new.summary)
     is distinct from (old.request_type, old.tenant_contact, old.conversation_id, old.summary) then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'consent_request'));
  end if;
  if new.status <> old.status and not (
       (old.status = 'requested' and new.status in ('form_sent', 'approved', 'declined'))
    or (old.status = 'form_sent' and new.status in ('signed', 'declined'))
    or (old.status = 'signed' and new.status in ('approved', 'declined'))) then
    perform private.raise_error(409, 'invalid_transition', jsonb_build_object('state', old.status, 'field', new.status));
  end if;
  -- Once the form is out, the link and the template it came from are fixed.
  if old.status <> 'requested' and (new.template_id, new.token_hash) is distinct from (old.template_id, old.token_hash) then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'token'));
  end if;
  return new;
end;
$$;
create trigger consent_requests_guard before update on public.consent_requests
  for each row execute function private.consent_requests_guard();
create trigger consent_requests_prevent_scope_change before update on public.consent_requests
  for each row execute function private.prevent_scope_change();
create trigger consent_requests_touch before update on public.consent_requests
  for each row execute function private.touch_version();
create trigger consent_requests_no_delete before delete on public.consent_requests
  for each row execute function private.reject_mutation();

------------------------------------------------------------------------------
-- 3. Signatures (append-only)
------------------------------------------------------------------------------
create table public.consent_signatures (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  request_id uuid not null,
  signer_kind text not null,
  signer_name text not null,
  signer_user_id uuid,
  answers jsonb not null default '{}'::jsonb,
  agreement_sha256 text not null,
  ip text,
  user_agent text,
  signed_at timestamptz not null default now(),
  constraint consent_signatures_request_fkey foreign key (workspace_id, request_id)
    references public.consent_requests (workspace_id, id),
  constraint consent_signatures_one_per_signer unique (request_id, signer_kind),
  constraint consent_signatures_kind_check check (signer_kind in ('tenant', 'owner')),
  constraint consent_signatures_user_check check ((signer_kind = 'owner') = (signer_user_id is not null)),
  constraint consent_signatures_name_check check (private.is_clean_text(signer_name, 2, 120)),
  constraint consent_signatures_answers_check check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 16384),
  constraint consent_signatures_sha_check check (agreement_sha256 ~ '^[0-9a-f]{64}$'),
  constraint consent_signatures_ip_check check (ip is null or private.is_clean_text(ip, 2, 64)),
  constraint consent_signatures_ua_check check (user_agent is null or private.is_clean_text(user_agent, 1, 400))
);
create trigger consent_signatures_no_update before update on public.consent_signatures
  for each row execute function private.reject_mutation();
create trigger consent_signatures_no_delete before delete on public.consent_signatures
  for each row execute function private.reject_mutation();

------------------------------------------------------------------------------
-- 4. Access: members read; writes only through the commands below
------------------------------------------------------------------------------
alter table public.consent_form_templates enable row level security;
alter table public.consent_requests enable row level security;
alter table public.consent_signatures enable row level security;
revoke all on table public.consent_form_templates, public.consent_requests, public.consent_signatures
  from public, anon, authenticated, service_role;
grant select on table public.consent_form_templates, public.consent_requests, public.consent_signatures to authenticated;
grant select, insert, update on table public.consent_form_templates, public.consent_requests to property_os_command_owner;
grant select, insert on table public.consent_signatures to property_os_command_owner;
create policy consent_form_templates_select_member on public.consent_form_templates for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy consent_requests_select_member on public.consent_requests for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy consent_signatures_select_member on public.consent_signatures for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy consent_form_templates_command_owner on public.consent_form_templates for all to property_os_command_owner
  using (true) with check (true);
create policy consent_requests_command_owner on public.consent_requests for all to property_os_command_owner
  using (true) with check (true);
create policy consent_signatures_command_owner on public.consent_signatures for all to property_os_command_owner
  using (true) with check (true);

------------------------------------------------------------------------------
-- 5. Outbound actions: the form link and the reply after a decision
------------------------------------------------------------------------------
alter table public.outbound_actions drop constraint outbound_actions_kind_check;
alter table public.outbound_actions add constraint outbound_actions_kind_check
  check (kind in ('contractor_dispatch', 'contractor_message', 'tenant_message', 'tenant_form'));
alter table public.outbound_actions drop constraint outbound_actions_subject_check;
alter table public.outbound_actions add constraint outbound_actions_subject_check
  check (subject_kind in ('maintenance_dispatch', 'maintenance_case', 'conversation', 'consent_request'));

create or replace function private.outbound_subject_live(p_action public.outbound_actions)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case p_action.subject_kind
    when 'maintenance_dispatch' then exists (select 1 from public.maintenance_dispatches d
      where d.id = p_action.subject_id and d.property_id = p_action.property_id and d.status = 'awaiting_owner')
    when 'maintenance_case' then exists (select 1 from public.maintenance_cases c
      where c.id = p_action.subject_id and c.property_id = p_action.property_id
        and c.repair_status in ('reported', 'triaged', 'awaiting_quote', 'awaiting_approval', 'approved', 'scheduled'))
    when 'conversation' then exists (select 1 from public.conversations c
      where c.id = p_action.subject_id and c.property_id = p_action.property_id)
    -- A form link is live only while the request still waits for it; the
    -- reply after a decision is live once the request is decided.
    when 'consent_request' then exists (select 1 from public.consent_requests r
      where r.id = p_action.subject_id and r.property_id = p_action.property_id
        and case p_action.kind when 'tenant_form' then r.status = 'requested' and r.token_hash is not null
                               else r.status in ('approved', 'declined') end)
    else false end
$$;

-- When the form link is confirmed sent, the request moves to form_sent and
-- the link's 14 days start.
create function private.consent_form_sent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.consent_requests;
begin
  if new.subject_kind = 'consent_request' and new.kind = 'tenant_form' and new.status = 'confirmed' and old.status <> 'confirmed' then
    update public.consent_requests set status = 'form_sent', form_sent_at = now(), token_expires_at = now() + interval '14 days'
     where id = new.subject_id and status = 'requested'
     returning * into v_req;
    if v_req.id is not null then
      perform private.record_change(v_req.workspace_id, v_req.property_id, 'system', null,
        'consent_request.form_sent', 'consent_request', v_req.id, v_req.version, null,
        jsonb_build_object('action_id', new.id, 'template_id', v_req.template_id));
    end if;
  end if;
  return null;
end;
$$;
create trigger outbound_actions_consent_form_sent after update on public.outbound_actions
  for each row execute function private.consent_form_sent();

------------------------------------------------------------------------------
-- 6. Owner commands
------------------------------------------------------------------------------
-- Publishes a new version of a form; the previous one is retired. Editor or above.
create function private.cmd_publish_form_template(
  p_property_id uuid, p_request_type text, p_language text, p_title text, p_questions jsonb, p_agreement text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_old public.consent_form_templates;
  v_row public.consent_form_templates;
  v_agreement text := btrim(replace(coalesce(p_agreement, ''), E'\r\n', E'\n'));
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'editor', true);
  if p_request_type is null or p_request_type not in ('pet', 'sublet', 'guest', 'alteration') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'request_type'));
  end if;
  if p_questions is null or not private.valid_form_questions(p_questions) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'questions'));
  end if;
  select * into v_old from public.consent_form_templates
   where property_id = p_property_id and request_type = p_request_type and status = 'published' for update;
  if found then
    update public.consent_form_templates set status = 'retired', retired_by = v_actor, retired_at = now()
     where id = v_old.id;
  end if;
  begin
    insert into public.consent_form_templates (workspace_id, property_id, request_type, template_version, language, title,
      questions, agreement, agreement_sha256, published_by)
    values (v_property.workspace_id, p_property_id, p_request_type,
      coalesce((select max(template_version) from public.consent_form_templates
                 where property_id = p_property_id and request_type = p_request_type), 0) + 1,
      p_language, btrim(p_title), p_questions, v_agreement,
      encode(sha256(convert_to(v_agreement, 'UTF8')), 'hex'), v_actor)
    returning * into v_row;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', coalesce(nullif(v_column, ''),
      regexp_replace(coalesce(v_constraint, ''), '^consent_form_templates_(.*)_check$', '\1'))));
  end;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'consent_form.published', 'consent_form_template', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('request_type', v_row.request_type, 'template_version', v_row.template_version,
      'agreement_sha256', v_row.agreement_sha256));
  return to_jsonb(v_row);
end;
$$;

-- The owner approves or declines a request. A signed form's approval is the
-- owner's signature. p_message is the text the tenant gets; the owner's click
-- approves it, so it is queued as an approved tenant_message.
create function private.cmd_decide_consent_request(
  p_request_id uuid, p_expected_version integer, p_decision text, p_note text, p_message text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.consent_requests;
  v_tpl public.consent_form_templates;
  v_name text;
  v_payload jsonb;
begin
  select * into v_row from public.consent_requests where id = p_request_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'consent_request'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', true);
  select * into v_row from public.consent_requests where id = p_request_id for update;
  if p_decision is null or p_decision not in ('approve', 'decline') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'decision'));
  end if;
  if p_expected_version is distinct from v_row.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'consent_request', 'current_version', v_row.version));
  end if;
  -- Approve before the form is back would skip the tenant's signature.
  if (p_decision = 'approve' and v_row.status not in ('requested', 'signed'))
     or (p_decision = 'decline' and v_row.status not in ('requested', 'form_sent', 'signed')) then
    perform private.raise_error(409, 'request_not_decidable', jsonb_build_object('state', v_row.status));
  end if;
  if p_note is not null and btrim(p_note) <> '' and not private.is_clean_text(btrim(p_note), 1, 500) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'note'));
  end if;
  if p_message is not null and not private.is_clean_text(btrim(p_message), 1, 480) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'message'));
  end if;

  if p_decision = 'approve' and v_row.status = 'signed' then
    select display_name into v_name from public.workspace_memberships
     where workspace_id = v_row.workspace_id and user_id = v_actor and status = 'active';
    select * into v_tpl from public.consent_form_templates where id = v_row.template_id;
    insert into public.consent_signatures (workspace_id, property_id, request_id, signer_kind, signer_name, signer_user_id,
      agreement_sha256)
    values (v_row.workspace_id, v_row.property_id, v_row.id, 'owner', coalesce(v_name, 'Owner'), v_actor, v_tpl.agreement_sha256);
  end if;

  update public.consent_requests
     set status = case p_decision when 'approve' then 'approved' else 'declined' end,
         decided_by = v_actor, decided_at = now(), decision_note = nullif(btrim(p_note), '')
   where id = v_row.id returning * into v_row;

  -- A form link still waiting for approval is no longer needed.
  update public.outbound_actions set status = 'rejected', decided_by = v_actor, decided_at = now(),
         decision_note = 'The request was decided without the form.', updated_by = v_actor
   where subject_kind = 'consent_request' and subject_id = v_row.id and kind = 'tenant_form' and status = 'awaiting_approval';

  if p_message is not null then
    v_payload := jsonb_build_object('channel', 'sms', 'to', v_row.tenant_contact, 'text', btrim(p_message), 'consentRequestId', v_row.id);
    insert into public.outbound_actions (workspace_id, property_id, kind, subject_kind, subject_id, payload, payload_sha256, summary,
      status, proposed_by_kind, proposed_by, decided_by, decided_at, decision_note, expires_at, updated_by)
    values (v_row.workspace_id, v_row.property_id, 'tenant_message', 'consent_request', v_row.id, v_payload,
      private.payload_sha256(v_payload),
      left('Tell the tenant: request ' || v_row.status || ' (' || v_row.request_type || ')', 300),
      'approved', 'user', v_actor, v_actor, now(), 'Sent with the owner''s decision.', now() + interval '48 hours', v_actor);
  end if;

  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'consent_request.decided', 'consent_request', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('decision', v_row.status, 'request_type', v_row.request_type, 'signed', v_row.signed_at is not null));
  return to_jsonb(v_row);
end;
$$;

------------------------------------------------------------------------------
-- 7. Agent runtime
------------------------------------------------------------------------------
-- The tenant said yes to "want me to ask the landlord?". Joins an open
-- request of the same type instead of opening a second one.
create function private.agent_request_consent(
  p_property_id uuid, p_contact text, p_request_type text, p_summary text, p_language text, p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.consent_requests;
  v_existing boolean := false;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_row from public.consent_requests
   where property_id = p_property_id and tenant_contact = p_contact and request_type = p_request_type
     and status in ('requested', 'form_sent', 'signed');
  if found then
    v_existing := true;
  else
    begin
      insert into public.consent_requests (workspace_id, property_id, request_type, tenant_contact, conversation_id, language, summary)
      values (v_property.workspace_id, p_property_id, p_request_type, p_contact,
        case when exists (select 1 from public.conversations c where c.id = p_conversation_id and c.property_id = p_property_id)
             then p_conversation_id end,
        coalesce(p_language, 'en'), left(btrim(regexp_replace(coalesce(p_summary, ''), '\s+', ' ', 'g')), 300))
      returning * into v_row;
    exception when check_violation or not_null_violation or unique_violation then
      get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
      perform private.agent_constraint_error(v_state, v_constraint, v_column);
    end;
    perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
      'consent_request.opened', 'consent_request', v_row.id, v_row.version, null,
      jsonb_build_object('request_type', v_row.request_type));
  end if;
  return jsonb_build_object('request', to_jsonb(v_row), 'existing', v_existing,
    'template', (select jsonb_build_object('id', t.id, 'title', t.title, 'templateVersion', t.template_version)
                   from public.consent_form_templates t
                  where t.property_id = p_property_id and t.request_type = v_row.request_type and t.status = 'published'));
end;
$$;

-- Requests still waiting for a form, where the owner has published one and
-- no form link has been proposed (or the last one expired unanswered).
create function private.agent_consent_requests_needing_form(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('request', to_jsonb(r), 'template',
             jsonb_build_object('id', t.id, 'title', t.title, 'templateVersion', t.template_version)) order by r.created_at)
      from public.consent_requests r
      join public.consent_form_templates t
        on t.property_id = r.property_id and t.request_type = r.request_type and t.status = 'published'
     where r.property_id = p_property_id and r.status = 'requested'
       and not exists (select 1 from public.outbound_actions a
                        where a.subject_kind = 'consent_request' and a.subject_id = r.id and a.kind = 'tenant_form'
                          and a.status <> 'expired')), '[]'::jsonb);
end;
$$;

-- Attaches the current published form and a new link token to a waiting
-- request and proposes the text with the link, in one step. The owner
-- approves the text before it is sent.
create function private.agent_propose_consent_form(
  p_request_id uuid, p_token_hash text, p_payload jsonb, p_summary text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.consent_requests;
  v_tpl public.consent_form_templates;
  v_action public.outbound_actions;
begin
  perform private.require_agent_operation();
  select * into v_row from public.consent_requests where id = p_request_id for update;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'consent_request'));
  end if;
  perform private.agent_property(v_row.property_id);
  if v_row.status <> 'requested' then
    perform private.raise_error(409, 'request_not_waiting', jsonb_build_object('state', v_row.status));
  end if;
  if exists (select 1 from public.outbound_actions a where a.subject_kind = 'consent_request' and a.subject_id = v_row.id
              and a.kind = 'tenant_form' and a.status in ('proposed', 'awaiting_approval', 'approved', 'executing', 'unknown')) then
    perform private.raise_error(409, 'action_open');
  end if;
  select * into v_tpl from public.consent_form_templates
   where property_id = v_row.property_id and request_type = v_row.request_type and status = 'published';
  if not found then
    perform private.raise_error(409, 'no_published_form');
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'token_hash'));
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or p_payload ->> 'to' is distinct from v_row.tenant_contact then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'payload'));
  end if;
  if p_summary is null or not private.is_clean_text(btrim(p_summary), 1, 300) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'summary'));
  end if;
  update public.consent_requests set template_id = v_tpl.id, token_hash = p_token_hash where id = v_row.id;
  -- Only this command proposes tenant_form actions (the generic propose
  -- command refuses the kind), so a form link always has a live token.
  insert into public.outbound_actions (workspace_id, property_id, kind, subject_kind, subject_id, payload, payload_sha256, summary,
    proposed_by_kind, expires_at)
  values (v_row.workspace_id, v_row.property_id, 'tenant_form', 'consent_request', v_row.id, p_payload,
    private.payload_sha256(p_payload), btrim(p_summary), 'agent', now() + interval '7 days')
  returning * into v_action;
  perform private.record_change(v_action.workspace_id, v_action.property_id, 'system', null,
    'action.proposed', 'outbound_action', v_action.id, v_action.version, null,
    jsonb_build_object('kind', v_action.kind, 'subject_kind', v_action.subject_kind));
  return to_jsonb(v_action);
end;
$$;

-- What the tenant's form page shows, by token (hash). Null for an unknown
-- token, or one whose form the owner has not sent.
create function private.agent_consent_form(p_property_id uuid, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.consent_requests;
  v_tpl public.consent_form_templates;
  v_property public.properties := private.agent_property(p_property_id);
begin
  select * into v_row from public.consent_requests where token_hash = p_token_hash and property_id = p_property_id;
  if not found or v_row.status = 'requested' then
    return null;
  end if;
  select * into v_tpl from public.consent_form_templates where id = v_row.template_id;
  return jsonb_build_object(
    'requestId', v_row.id,
    'requestType', v_row.request_type,
    'status', v_row.status,
    'expired', v_row.status = 'form_sent' and v_row.token_expires_at <= now(),
    'language', v_tpl.language,
    'propertyLabel', v_property.label,
    'title', v_tpl.title,
    'templateVersion', v_tpl.template_version,
    'questions', v_tpl.questions,
    'agreement', v_tpl.agreement,
    'agreementSha256', v_tpl.agreement_sha256,
    'formSentAt', v_row.form_sent_at,
    'decidedAt', v_row.decided_at,
    'signatures', coalesce((select jsonb_agg(jsonb_build_object('signerKind', s.signer_kind, 'signerName', s.signer_name,
                     'answers', s.answers, 'signedAt', s.signed_at, 'agreementSha256', s.agreement_sha256) order by s.signed_at)
                   from public.consent_signatures s where s.request_id = v_row.id), '[]'::jsonb));
end;
$$;

-- The tenant signs. The hash must be the agreement they were shown, the
-- answers must fit the form, and a form is signed once, before its link expires.
create function private.agent_sign_consent_form(
  p_property_id uuid, p_token_hash text, p_signer_name text, p_answers jsonb, p_agreement_sha256 text, p_ip text, p_user_agent text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.consent_requests;
  v_tpl public.consent_form_templates;
  v_q jsonb;
  v_answers jsonb := '{}'::jsonb;
  v_value text;
begin
  perform private.agent_property(p_property_id);
  select * into v_row from public.consent_requests where token_hash = p_token_hash and property_id = p_property_id for update;
  if not found or v_row.status = 'requested' then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'consent_form'));
  end if;
  if v_row.status <> 'form_sent' then
    perform private.raise_error(409, 'form_already_signed', jsonb_build_object('state', v_row.status));
  end if;
  if v_row.token_expires_at <= now() then
    perform private.raise_error(409, 'form_expired');
  end if;
  select * into v_tpl from public.consent_form_templates where id = v_row.template_id;
  if p_agreement_sha256 is distinct from v_tpl.agreement_sha256 then
    perform private.raise_error(409, 'agreement_changed');
  end if;
  if p_signer_name is null or not private.is_clean_text(btrim(p_signer_name), 2, 120) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'signer_name'));
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'answers'));
  end if;
  -- Only the form's own questions are kept; required ones must be answered.
  for v_q in select * from jsonb_array_elements(v_tpl.questions) loop
    v_value := nullif(btrim(coalesce(p_answers ->> (v_q ->> 'key'), '')), '');
    if v_value is null then
      if coalesce((v_q ->> 'required')::boolean, false) then
        perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', v_q ->> 'key'));
      end if;
      continue;
    end if;
    if not private.is_clean_text(v_value, 1, 2000) then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', v_q ->> 'key'));
    end if;
    v_answers := v_answers || jsonb_build_object(v_q ->> 'key', v_value);
  end loop;
  insert into public.consent_signatures (workspace_id, property_id, request_id, signer_kind, signer_name, answers,
    agreement_sha256, ip, user_agent)
  values (v_row.workspace_id, v_row.property_id, v_row.id, 'tenant', btrim(p_signer_name), v_answers, v_tpl.agreement_sha256,
    nullif(left(btrim(coalesce(p_ip, '')), 64), ''), nullif(left(btrim(regexp_replace(coalesce(p_user_agent, ''), '[\x01-\x1F\x7F]', '', 'g')), 400), ''));
  update public.consent_requests set status = 'signed', signed_at = now() where id = v_row.id returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'consent_request.signed', 'consent_request', v_row.id, v_row.version, null,
    jsonb_build_object('request_type', v_row.request_type, 'agreement_sha256', v_tpl.agreement_sha256));
  return to_jsonb(v_row);
end;
$$;

------------------------------------------------------------------------------
-- 8. Ownership, grants, wrappers
------------------------------------------------------------------------------
alter function private.consent_form_sent() owner to property_os_command_owner;
alter function private.cmd_publish_form_template(uuid, text, text, text, jsonb, text, uuid) owner to property_os_command_owner;
alter function private.cmd_decide_consent_request(uuid, integer, text, text, text, uuid) owner to property_os_command_owner;
alter function private.agent_request_consent(uuid, text, text, text, text, uuid) owner to property_os_command_owner;
alter function private.agent_consent_requests_needing_form(uuid) owner to property_os_command_owner;
alter function private.agent_propose_consent_form(uuid, text, jsonb, text) owner to property_os_command_owner;
alter function private.agent_consent_form(uuid, text) owner to property_os_command_owner;
alter function private.agent_sign_consent_form(uuid, text, text, jsonb, text, text, text) owner to property_os_command_owner;

revoke all on function private.consent_form_templates_guard() from public, anon, authenticated, service_role;
revoke all on function private.consent_requests_guard() from public, anon, authenticated, service_role;
revoke all on function private.valid_form_questions(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.valid_form_questions(jsonb) to property_os_command_owner;
revoke all on function private.consent_form_sent() from public, anon, authenticated, service_role;
revoke all on function private.cmd_publish_form_template(uuid, text, text, text, jsonb, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.cmd_decide_consent_request(uuid, integer, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.agent_request_consent(uuid, text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.agent_consent_requests_needing_form(uuid) from public, anon, authenticated, service_role;
revoke all on function private.agent_propose_consent_form(uuid, text, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function private.agent_consent_form(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.agent_sign_consent_form(uuid, text, text, jsonb, text, text, text) from public, anon, authenticated, service_role;
grant execute on function private.cmd_publish_form_template(uuid, text, text, text, jsonb, text, uuid) to authenticated;
grant execute on function private.cmd_decide_consent_request(uuid, integer, text, text, text, uuid) to authenticated;
grant execute on function private.agent_request_consent(uuid, text, text, text, text, uuid) to service_role;
grant execute on function private.agent_consent_requests_needing_form(uuid) to service_role;
grant execute on function private.agent_propose_consent_form(uuid, text, jsonb, text) to service_role;
grant execute on function private.agent_consent_form(uuid, text) to service_role;
grant execute on function private.agent_sign_consent_form(uuid, text, text, jsonb, text, text, text) to service_role;

revoke create on schema private from property_os_command_owner;

create function public.publish_form_template(p_property_id uuid, p_request_type text, p_language text, p_title text,
  p_questions jsonb, p_agreement text, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_publish_form_template(p_property_id, p_request_type, p_language, p_title, p_questions, p_agreement, p_correlation_id) $$;
create function public.decide_consent_request(p_request_id uuid, p_expected_version integer, p_decision text,
  p_note text default null, p_message text default null, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_decide_consent_request(p_request_id, p_expected_version, p_decision, p_note, p_message, p_correlation_id) $$;
create function public.agent_request_consent(p_property_id uuid, p_contact text, p_request_type text, p_summary text,
  p_language text default 'en', p_conversation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_request_consent(p_property_id, p_contact, p_request_type, p_summary, p_language, p_conversation_id) $$;
create function public.agent_consent_requests_needing_form(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_consent_requests_needing_form(p_property_id) $$;
create function public.agent_propose_consent_form(p_request_id uuid, p_token_hash text, p_payload jsonb, p_summary text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_propose_consent_form(p_request_id, p_token_hash, p_payload, p_summary) $$;
create function public.agent_consent_form(p_property_id uuid, p_token_hash text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_consent_form(p_property_id, p_token_hash) $$;
create function public.agent_sign_consent_form(p_property_id uuid, p_token_hash text, p_signer_name text, p_answers jsonb,
  p_agreement_sha256 text, p_ip text default null, p_user_agent text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_sign_consent_form(p_property_id, p_token_hash, p_signer_name, p_answers, p_agreement_sha256, p_ip, p_user_agent) $$;

revoke all on function public.publish_form_template(uuid, text, text, text, jsonb, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.decide_consent_request(uuid, integer, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_request_consent(uuid, text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_consent_requests_needing_form(uuid) from public, anon, authenticated, service_role;
revoke all on function public.agent_propose_consent_form(uuid, text, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function public.agent_consent_form(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.agent_sign_consent_form(uuid, text, text, jsonb, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.publish_form_template(uuid, text, text, text, jsonb, text, uuid) to authenticated;
grant execute on function public.decide_consent_request(uuid, integer, text, text, text, uuid) to authenticated;
grant execute on function public.agent_request_consent(uuid, text, text, text, text, uuid) to service_role;
grant execute on function public.agent_consent_requests_needing_form(uuid) to service_role;
grant execute on function public.agent_propose_consent_form(uuid, text, jsonb, text) to service_role;
grant execute on function public.agent_consent_form(uuid, text) to service_role;
grant execute on function public.agent_sign_consent_form(uuid, text, text, jsonb, text, text, text) to service_role;

------------------------------------------------------------------------------
-- Schema contract version
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-09.tenant-paperwork') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
