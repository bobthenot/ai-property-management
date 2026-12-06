-- =============================================================================
-- Pilot controls (founder decisions, 5 December 2026). Forward-only.
--
-- 1. Editors may approve outbound actions and spending and activate
--    tenancies (previously owner or admin). Viewers still cannot. Approval
--    stays bound to the payload hash.
-- 2. Model budget: a lifetime total per budget, under a pilot ceiling that
--    only a later migration can raise (go-to-market). Budgets are set only
--    over a direct database connection (the database password), never with
--    the API secret key the agent runtime holds.
-- 3. Payment dates: not after the property's local today, and not more than
--    a year before the tenancy starts.
-- =============================================================================

grant create on schema private to property_os_command_owner;

------------------------------------------------------------------------------
-- 1. Editors approve
------------------------------------------------------------------------------

create or replace function private.cmd_activate_tenancy(
  p_lease_version_id uuid,
  p_expected_tenancy_version integer,
  p_scope text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_lease public.lease_versions;
  v_tenancy public.tenancies;
  v_prev public.lease_versions;
  v_blockers jsonb;
  v_terms jsonb;
  v_start date;
  v_end date;
  v_name text;
  v_names text[];
  v_party public.parties;
  v_part public.tenancy_participants;
  v_has_leaseholder boolean;
  v_amendment boolean;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_lease from public.lease_versions where id = p_lease_version_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_version'));
  end if;
  perform private.authorize_property(v_lease.property_id, 'editor');
  -- Serialise activations on one property (overlap rule), then lock rows.
  perform pg_advisory_xact_lock(hashtextextended('tenancy-activation:' || v_lease.property_id::text, 0));
  select * into v_tenancy from public.tenancies where id = v_lease.tenancy_id for update;
  perform 1 from public.lease_versions where tenancy_id = v_tenancy.id order by version_no for update;
  select * into v_lease from public.lease_versions where id = p_lease_version_id;

  -- Idempotent: activating the version already in force changes nothing.
  if v_lease.status = 'verified' and v_tenancy.status = 'active' then
    return jsonb_build_object('tenancy', to_jsonb(v_tenancy), 'lease_version', to_jsonb(v_lease), 'already_active', true);
  end if;
  if p_expected_tenancy_version is distinct from v_tenancy.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy', 'current_version', v_tenancy.version));
  end if;
  if p_scope is not null and p_scope not in ('whole_property', 'part') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'scope'));
  end if;
  if p_scope is not null and v_tenancy.status = 'draft' and p_scope <> v_tenancy.scope then
    update public.tenancies set scope = p_scope, updated_by = v_actor where id = v_tenancy.id returning * into v_tenancy;
  end if;

  v_blockers := private.lease_activation_blockers(v_lease.id);
  if jsonb_array_length(v_blockers) > 0 then
    perform private.raise_error(422, 'activation_blocked',
      jsonb_build_object('state', v_blockers -> 0 ->> 'code', 'field', v_blockers -> 0 ->> 'field'));
  end if;

  select jsonb_object_agg(f.field_key, jsonb_build_object('value', f.value_json, 'factId', f.id,
           'source', case when exists (select 1 from public.fact_proposal_evidence e where e.proposal_id = f.proposal_id)
                          then 'document' else 'owner_entered' end))
    into v_terms
    from public.verified_facts f where f.lease_version_id = v_lease.id and f.status = 'current';
  v_start := (v_terms -> 'lease_start' ->> 'value')::date;
  v_end := case when v_terms -> 'term_type' ->> 'value' = 'fixed' then (v_terms -> 'lease_end' ->> 'value')::date end;
  v_amendment := v_tenancy.status = 'active';

  begin
  -- The version it replaces ends the day before.
  for v_prev in
    update public.lease_versions set status = 'superseded', effective_to = v_start - 1, updated_by = v_actor
     where tenancy_id = v_tenancy.id and status = 'verified' returning *
  loop
    perform private.record_change(v_prev.workspace_id, v_prev.property_id, 'user', v_actor,
      'lease_version.superseded', 'lease_version', v_prev.id, v_prev.version, p_correlation_id,
      jsonb_build_object('superseded_by', v_lease.id));
  end loop;

  update public.lease_versions
     set status = 'verified', effective_from = v_start, effective_to = v_end,
         confirmed_terms = jsonb_build_object('schemaVersion', 1, 'terms', v_terms,
           'currency', (select currency from public.properties where id = v_lease.property_id)),
         activated_at = now(), activated_by = v_actor, updated_by = v_actor
   where id = v_lease.id returning * into v_lease;
  perform private.record_change(v_lease.workspace_id, v_lease.property_id, 'user', v_actor,
    'lease_version.activated', 'lease_version', v_lease.id, v_lease.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'version_no', v_lease.version_no, 'amendment', v_amendment));

  update public.tenancies
     set status = 'active', start_on = coalesce(start_on, v_start), end_on = v_end,
         -- A generic upload label becomes the confirmed tenants' names.
         label = case when label = 'Tenancy agreement'
                      then coalesce(nullif(btrim(left((select string_agg(btrim(n), ' & ') from jsonb_array_elements_text(
                             case when jsonb_typeof(v_terms -> 'tenant_names' -> 'value') = 'array' then v_terms -> 'tenant_names' -> 'value' else '[]'::jsonb end) n), 120)), ''), label)
                      else label end,
         activated_at = coalesce(activated_at, now()), activated_by = coalesce(activated_by, v_actor), updated_by = v_actor
   where id = v_tenancy.id returning * into v_tenancy;
  perform private.record_change(v_tenancy.workspace_id, v_tenancy.property_id, 'user', v_actor,
    case when v_amendment then 'tenancy.amended' else 'tenancy.activated' end,
    'tenancy', v_tenancy.id, v_tenancy.version, p_correlation_id,
    jsonb_build_object('lease_version_id', v_lease.id, 'scope', v_tenancy.scope));

  -- Participants from the confirmed tenant names. Exact name matches carry
  -- forward on an amendment; names no longer on the agreement end the day
  -- before it starts.
  select array_agg(btrim(n)) into v_names
    from jsonb_array_elements_text(v_terms -> 'tenant_names' -> 'value') n;
  for v_part in
    update public.tenancy_participants tp
       set status = 'ended', effective_to = greatest(tp.effective_from, v_start - 1), updated_by = v_actor
      from public.parties pa
     where tp.tenancy_id = v_tenancy.id and tp.status = 'active' and pa.id = tp.party_id
       and tp.role in ('leaseholder', 'co_tenant')
       and not (lower(pa.display_name) = any (select lower(x) from unnest(v_names) x))
    returning tp.*
  loop
    perform private.record_change(v_part.workspace_id, v_part.property_id, 'user', v_actor,
      'tenancy_participant.ended', 'tenancy_participant', v_part.id, v_part.version, p_correlation_id,
      jsonb_build_object('tenancy_id', v_tenancy.id));
  end loop;
  v_has_leaseholder := exists (select 1 from public.tenancy_participants
                                where tenancy_id = v_tenancy.id and status = 'active' and role = 'leaseholder');
  foreach v_name in array v_names loop
    if exists (select 1 from public.tenancy_participants tp join public.parties pa on pa.id = tp.party_id
                where tp.tenancy_id = v_tenancy.id and tp.status = 'active' and lower(pa.display_name) = lower(v_name)) then
      continue;
    end if;
    insert into public.parties (workspace_id, kind, display_name, created_by, updated_by)
    values (v_tenancy.workspace_id, 'person', left(v_name, 120), v_actor, v_actor)
    returning * into v_party;
    perform private.record_change(v_party.workspace_id, null, 'user', v_actor,
      'party.created', 'party', v_party.id, v_party.version, p_correlation_id, jsonb_build_object('kind', 'person'));
    insert into public.tenancy_participants (workspace_id, property_id, tenancy_id, party_id, role, effective_from,
      introduced_by_lease_version_id, created_by, updated_by)
    values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, v_party.id,
      case when v_has_leaseholder then 'co_tenant' else 'leaseholder' end, v_start, v_lease.id, v_actor, v_actor)
    returning * into v_part;
    v_has_leaseholder := true;
    perform private.record_change(v_part.workspace_id, v_part.property_id, 'user', v_actor,
      'tenancy_participant.added', 'tenancy_participant', v_part.id, v_part.version, p_correlation_id,
      jsonb_build_object('tenancy_id', v_tenancy.id, 'role', v_part.role));
  end loop;

  update public.lease_intakes set status = 'activated', updated_by = v_actor
   where lease_version_id = v_lease.id and status = 'awaiting_review';
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  return jsonb_build_object('tenancy', to_jsonb(v_tenancy), 'lease_version', to_jsonb(v_lease), 'already_active', false);
end;
$$;

create or replace function private.cmd_decide_outbound_action(
  p_action_id uuid, p_expected_version integer, p_decision text, p_payload_sha256 text, p_note text, p_correlation_id uuid)
returns public.outbound_actions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.outbound_actions;
  v_dispatch public.maintenance_dispatches;
begin
  select * into v_row from public.outbound_actions where id = p_action_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'outbound_action'));
  end if;
  perform private.authorize_property(v_row.property_id, 'editor', false);
  select * into v_row from public.outbound_actions where id = p_action_id for update;
  if p_decision is null or p_decision not in ('approve', 'reject', 'revoke', 'confirm_sent', 'confirm_not_sent') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'decision'));
  end if;
  if p_expected_version is distinct from v_row.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'outbound_action', 'current_version', v_row.version));
  end if;
  v_row := private.expire_outbound_action(v_row);
  if v_row.status = 'expired' then
    -- Recorded and returned (not raised), so the expiry is kept.
    return v_row;
  end if;
  if p_decision in ('confirm_sent', 'confirm_not_sent') then
    -- The owner settles an outcome the provider never confirmed.
    if v_row.status <> 'unknown' then
      perform private.raise_error(409, 'action_not_unknown', jsonb_build_object('state', v_row.status));
    end if;
    update public.outbound_actions
       set status = case when p_decision = 'confirm_sent' then 'confirmed' else 'failed' end, outcome_at = now(),
           failure_code = case when p_decision = 'confirm_sent' then null else 'owner_confirmed_not_sent' end,
           decision_note = coalesce(nullif(btrim(p_note), ''), decision_note), updated_by = v_actor
     where id = v_row.id returning * into v_row;
    perform private.apply_dispatch_outcome(v_row);
    perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
      'action.delivery_updated', 'outbound_action', v_row.id, v_row.version, p_correlation_id,
      jsonb_build_object('outcome', v_row.status, 'settled_by', 'owner'));
    return v_row;
  end if;
  if p_decision = 'approve' and not private.outbound_subject_live(v_row) then
    perform private.raise_error(409, 'action_subject_closed');
  end if;
  if p_decision = 'approve' then
    if v_row.status <> 'awaiting_approval' then
      perform private.raise_error(409, 'action_not_awaiting_approval', jsonb_build_object('state', v_row.status));
    end if;
    -- The approval is of exactly what the approver saw.
    if p_payload_sha256 is distinct from v_row.payload_sha256 then
      perform private.raise_error(409, 'payload_changed');
    end if;
    update public.outbound_actions set status = 'approved', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), updated_by = v_actor
     where id = v_row.id returning * into v_row;
  elsif p_decision = 'reject' then
    if v_row.status <> 'awaiting_approval' then
      perform private.raise_error(409, 'action_not_awaiting_approval', jsonb_build_object('state', v_row.status));
    end if;
    update public.outbound_actions set status = 'rejected', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), updated_by = v_actor
     where id = v_row.id returning * into v_row;
  else
    if v_row.status <> 'approved' then
      perform private.raise_error(409, 'action_not_revocable', jsonb_build_object('state', v_row.status));
    end if;
    update public.outbound_actions set status = 'revoked', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), updated_by = v_actor
     where id = v_row.id returning * into v_row;
  end if;

  if v_row.subject_kind = 'maintenance_dispatch' then
    select * into v_dispatch from public.maintenance_dispatches where id = v_row.subject_id for update;
    if v_dispatch.id is not null and v_dispatch.status = 'awaiting_owner' then
      if v_row.status = 'approved' then
        perform private.append_dispatch_event(v_dispatch, 'owner_approved', jsonb_build_object('action_id', v_row.id));
      else
        update public.maintenance_dispatches set status = case when v_row.status = 'rejected' then 'owner_declined' else 'cancelled' end,
               responded_at = case when v_row.status = 'rejected' then now() else responded_at end, deadline_at = null
         where id = v_dispatch.id returning * into v_dispatch;
        perform private.append_dispatch_event(v_dispatch, case when v_row.status = 'rejected' then 'owner_declined' else 'cancelled' end,
          jsonb_build_object('action_id', v_row.id));
      end if;
    end if;
  end if;

  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'approval.recorded', 'outbound_action', v_row.id, v_row.version, p_correlation_id,
    jsonb_build_object('decision', v_row.status, 'kind', v_row.kind));
  return v_row;
end;
$$;

create or replace function private.cmd_decide_case_quote(
  p_quote_id uuid, p_expected_version integer, p_decision text, p_note text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_quote public.case_quotes;
  v_case public.maintenance_cases;
  v_expense public.expenses;
  v_party text;
begin
  select * into v_quote from public.case_quotes where id = p_quote_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'case_quote'));
  end if;
  perform private.authorize_property(v_quote.property_id, 'editor');
  v_case := private.authorize_case(v_quote.case_id, 'editor');
  select * into v_quote from public.case_quotes where id = p_quote_id for update;
  if p_expected_version is distinct from v_quote.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'case_quote', 'current_version', v_quote.version));
  end if;
  if v_quote.status <> 'proposed' then
    perform private.raise_error(409, 'quote_not_open', jsonb_build_object('state', v_quote.status));
  end if;
  if p_decision is null or p_decision not in ('approve', 'decline') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'decision'));
  end if;
  if p_decision = 'approve' and v_case.repair_status in ('completed', 'closed', 'cancelled') then
    perform private.raise_error(409, 'case_closed', jsonb_build_object('state', v_case.repair_status));
  end if;
  if p_decision = 'approve' and v_quote.valid_until is not null and v_quote.valid_until < private.property_local_date(v_quote.property_id) then
    perform private.raise_error(409, 'quote_expired');
  end if;

  if p_decision = 'approve' then
    select display_name into v_party from public.parties where id = v_quote.contractor_party_id;
    insert into public.expenses (workspace_id, property_id, category, payee, description, incurred_on, amount_minor, currency,
      status, invoice_document_id, source_kind, source_id, created_by, updated_by)
    values (v_quote.workspace_id, v_quote.property_id, 'repairs_maintenance', left(v_party, 120), left(v_quote.scope, 500),
      private.property_local_date(v_quote.property_id), v_quote.amount_minor, v_quote.currency, 'estimated', null,
      'maintenance_case', v_case.id, v_actor, v_actor)
    returning * into v_expense;
    perform private.record_change(v_expense.workspace_id, v_expense.property_id, 'user', v_actor,
      'expense.recorded', 'expense', v_expense.id, v_expense.version, p_correlation_id,
      jsonb_build_object('category', v_expense.category, 'status', v_expense.status, 'case_id', v_case.id));
    update public.case_quotes set status = 'approved', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), expense_id = v_expense.id, updated_by = v_actor
     where id = v_quote.id returning * into v_quote;
    update public.case_quotes set status = 'superseded', updated_by = v_actor
     where case_id = v_case.id and id <> v_quote.id and status = 'proposed';
    if v_case.repair_status in ('triaged', 'awaiting_quote', 'awaiting_approval') then
      update public.maintenance_cases set repair_status = 'approved', updated_by = v_actor where id = v_case.id returning * into v_case;
    end if;
  else
    update public.case_quotes set status = 'declined', decided_by = v_actor, decided_at = now(),
           decision_note = nullif(btrim(p_note), ''), updated_by = v_actor
     where id = v_quote.id returning * into v_quote;
    if v_case.repair_status = 'awaiting_approval'
       and not exists (select 1 from public.case_quotes where case_id = v_case.id and status = 'proposed') then
      update public.maintenance_cases set repair_status = 'awaiting_quote', updated_by = v_actor where id = v_case.id returning * into v_case;
    end if;
  end if;
  perform private.record_change(v_quote.workspace_id, v_quote.property_id, 'user', v_actor,
    'approval.recorded', 'case_quote', v_quote.id, v_quote.version, p_correlation_id,
    jsonb_build_object('decision', v_quote.status, 'case_id', v_case.id));
  return jsonb_build_object('quote', to_jsonb(v_quote), 'case', to_jsonb(v_case), 'expense', to_jsonb(v_expense));
end;
$$;

create or replace function private.cmd_update_maintenance_case(
  p_case_id uuid, p_expected_version integer, p_title text, p_urgency text, p_space_ids uuid[], p_repair_status text,
  p_completed_on date, p_correlation_id uuid)
returns public.maintenance_cases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_case public.maintenance_cases := private.authorize_case(p_case_id, 'editor');
  v_old text := v_case.repair_status;
  v_new text := coalesce(p_repair_status, v_case.repair_status);
  v_state text; v_constraint text; v_column text;
begin
  if p_expected_version is distinct from v_case.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'maintenance_case', 'current_version', v_case.version));
  end if;
  if v_new <> v_old and not (
       (v_old = 'reported' and v_new in ('triaged', 'cancelled'))
    or (v_old = 'triaged' and v_new in ('awaiting_quote', 'awaiting_approval', 'approved', 'scheduled', 'completed', 'cancelled'))
    or (v_old = 'awaiting_quote' and v_new in ('awaiting_approval', 'cancelled'))
    or (v_old = 'awaiting_approval' and v_new in ('approved', 'awaiting_quote', 'cancelled'))
    or (v_old = 'approved' and v_new in ('scheduled', 'completed', 'cancelled'))
    or (v_old = 'scheduled' and v_new in ('completed', 'cancelled'))
    or (v_old = 'completed' and v_new in ('closed', 'triaged'))) then
    perform private.raise_error(409, 'invalid_transition', jsonb_build_object('state', v_old, 'field', v_new));
  end if;
  if v_new = 'approved' and v_old <> 'approved' then
    -- Approving work by hand is a spending decision: editor or above.
    perform private.require_role(v_case.workspace_id, 'editor');
  end if;
  if v_new = 'completed' and p_completed_on is null and v_case.completed_on is null then
    perform private.raise_error(422, 'required', jsonb_build_object('field', 'completed_on'));
  end if;
  begin
    update public.maintenance_cases
       set title = coalesce(nullif(btrim(p_title), ''), title),
           urgency = coalesce(p_urgency, urgency),
           space_ids = coalesce(p_space_ids, space_ids),
           location_certainty = case when p_space_ids is not null then (case when cardinality(p_space_ids) > 0 then 'confirmed' else 'unknown' end)
                                     else location_certainty end,
           repair_status = v_new,
           completed_on = case when v_new = 'triaged' then null when v_new = 'completed' then coalesce(p_completed_on, completed_on) else completed_on end,
           updated_by = v_actor
     where id = v_case.id returning * into v_case;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_case.workspace_id, v_case.property_id, 'user', v_actor,
    'case.state_changed', 'maintenance_case', v_case.id, v_case.version, p_correlation_id,
    jsonb_build_object('from', v_old, 'to', v_new));
  return v_case;
end;
$$;


------------------------------------------------------------------------------
-- 2. Model budget: lifetime total, pilot ceiling, database-only administration
------------------------------------------------------------------------------
alter table private.model_budgets add column total_limit_micros bigint not null default 0;
-- Pilot ceiling: no budget may allow more than $50 in total, $10 a day or $2
-- a call. Raising it for go-to-market needs a new migration.
alter table private.model_budgets add constraint model_budgets_pilot_ceiling_check check (
  total_limit_micros between 0 and 50000000 and daily_limit_micros <= 10000000 and per_request_limit_micros <= 2000000
  and daily_limit_micros <= greatest(total_limit_micros, 1));
alter table private.model_budget_changes add column total_limit_micros bigint not null default 0;


create or replace function private.agent_reserve_model_budget(p_budget_id text, p_operation text, p_model text, p_estimate_micros bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_budget private.model_budgets;
  v_day date := (now() at time zone 'UTC')::date;
  v_spent bigint;
  v_id uuid;
begin
  perform private.require_agent_operation();
  select * into v_budget from private.model_budgets where id = p_budget_id and active for update;
  if not found then
    perform private.raise_error(403, 'budget_not_authorized');
  end if;
  if p_estimate_micros is null or p_estimate_micros <= 0 or p_estimate_micros > v_budget.per_request_limit_micros then
    perform private.raise_error(409, 'budget_request_too_large');
  end if;
  select coalesce(sum(case when status = 'settled' then settled_micros when status = 'reserved' then reserved_micros else 0 end), 0)
    into v_spent from private.model_usage where budget_id = v_budget.id and day = v_day;
  if v_spent + p_estimate_micros > v_budget.daily_limit_micros then
    perform private.raise_error(409, 'budget_exhausted');
  end if;
  -- Lifetime total for this budget.
  select coalesce(sum(case when status = 'settled' then settled_micros when status = 'reserved' then reserved_micros else 0 end), 0)
    into v_spent from private.model_usage where budget_id = v_budget.id;
  if v_spent + p_estimate_micros > v_budget.total_limit_micros then
    perform private.raise_error(409, 'budget_total_exhausted');
  end if;
  insert into private.model_usage (budget_id, day, operation, model, reserved_micros)
  values (v_budget.id, v_day, p_operation, p_model, p_estimate_micros)
  returning id into v_id;
  return v_id;
end;
$$;


drop function public.admin_set_model_budget(text, bigint, bigint, text, boolean, text);
drop function private.admin_set_model_budget(text, bigint, bigint, text, boolean, text);

-- Only over a direct database connection: an API request (any JWT role,
-- including service_role) is refused even if a grant is added by mistake.
create function private.admin_set_model_budget(p_budget_id text, p_total_limit_micros bigint, p_daily_limit_micros bigint,
  p_per_request_limit_micros bigint, p_authorized_by text, p_active boolean, p_note text)
returns private.model_budgets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.model_budgets;
begin
  if private.request_role() <> '' then
    perform private.raise_error(403, 'forbidden');
  end if;
  insert into private.model_budgets (id, total_limit_micros, daily_limit_micros, per_request_limit_micros, authorized_by, active, note)
  values (p_budget_id, p_total_limit_micros, p_daily_limit_micros, p_per_request_limit_micros, btrim(p_authorized_by), coalesce(p_active, true), nullif(btrim(p_note), ''))
  on conflict (id) do update set total_limit_micros = excluded.total_limit_micros, daily_limit_micros = excluded.daily_limit_micros,
    per_request_limit_micros = excluded.per_request_limit_micros, authorized_by = excluded.authorized_by, authorized_at = now(),
    active = excluded.active, note = excluded.note
  returning * into v_row;
  insert into private.model_budget_changes (budget_id, total_limit_micros, daily_limit_micros, per_request_limit_micros, active, authorized_by, note)
  values (v_row.id, v_row.total_limit_micros, v_row.daily_limit_micros, v_row.per_request_limit_micros, v_row.active, v_row.authorized_by, v_row.note);
  return v_row;
end;
$$;
alter function private.admin_set_model_budget(text, bigint, bigint, bigint, text, boolean, text) owner to property_os_command_owner;
revoke all on function private.admin_set_model_budget(text, bigint, bigint, bigint, text, boolean, text) from public, anon, authenticated, service_role;
grant usage on schema private to postgres;
grant execute on function private.admin_set_model_budget(text, bigint, bigint, bigint, text, boolean, text) to postgres;

-- Read-only spend summary for the admin CLI (database connection only).
create function private.admin_model_spend(p_budget_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_budget private.model_budgets;
begin
  if private.request_role() <> '' then
    perform private.raise_error(403, 'forbidden');
  end if;
  select * into v_budget from private.model_budgets where id = p_budget_id;
  return jsonb_build_object(
    'budget', to_jsonb(v_budget),
    'spent_total_micros', (select coalesce(sum(coalesce(settled_micros, case when status = 'reserved' then reserved_micros else 0 end)), 0) from private.model_usage where budget_id = p_budget_id),
    'spent_today_micros', (select coalesce(sum(coalesce(settled_micros, case when status = 'reserved' then reserved_micros else 0 end)), 0) from private.model_usage
                            where budget_id = p_budget_id and day = (now() at time zone 'UTC')::date),
    'calls', (select count(*) from private.model_usage where budget_id = p_budget_id));
end;
$$;
alter function private.admin_model_spend(text) owner to property_os_command_owner;
revoke all on function private.admin_model_spend(text) from public, anon, authenticated, service_role;
grant execute on function private.admin_model_spend(text) to postgres;

------------------------------------------------------------------------------
-- 3. Payment date bounds (every insert path: manual, import)
------------------------------------------------------------------------------
create function private.check_payment_date()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start date;
begin
  if new.received_on > private.property_local_date(new.property_id) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'received_on', 'reason', 'in_the_future'));
  end if;
  select start_on into v_start from public.tenancies where id = new.tenancy_id;
  if new.received_on < coalesce(v_start, new.received_on) - 365 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'received_on', 'reason', 'before_tenancy'));
  end if;
  return new;
end;
$$;
alter function private.check_payment_date() owner to property_os_command_owner;
revoke all on function private.check_payment_date() from public, anon, authenticated, service_role;
create trigger payments_received_date_check before insert on public.payments_received
  for each row execute function private.check_payment_date();

revoke create on schema private from property_os_command_owner;

create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-05.pilot-controls') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
