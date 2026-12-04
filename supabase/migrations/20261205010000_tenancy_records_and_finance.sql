-- =============================================================================
-- Phase 2: tenancy records (bond, notices, ending) and persistent finance.
-- Forward-only.
--
-- Money is integer minor units in the property's currency. Expected rent is
-- NOT stored: it is derived from each activated lease version's immutable
-- confirmed_terms by the deterministic schedule in src/modules/money
-- (conventions versioned there), so a historical schedule is reproducible.
-- What IS stored is what was observed or decided: payments received (manual
-- or imported, with source-file and source-row identity), import batches,
-- owner decisions on potential duplicates, reversals, and expenses with their
-- invoices. Allocation of payments to rent periods is recomputed from these
-- records (oldest period first), never edited by hand.
--
-- No payment processing, bank connection, custody of funds or collection.
-- =============================================================================

grant create on schema private to property_os_command_owner;

------------------------------------------------------------------------------
-- 1. Bond, notices, ending a tenancy
------------------------------------------------------------------------------
create table public.tenancy_bonds (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid not null,
  amount_minor bigint not null,
  currency text not null,
  status text not null,
  -- Lodgement reference from the bond authority's receipt, as the owner typed it.
  reference text,
  lodged_on date,
  evidence_document_id uuid,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint tenancy_bonds_workspace_id_id_key unique (workspace_id, id),
  constraint tenancy_bonds_scope_id_key unique (workspace_id, property_id, id),
  constraint tenancy_bonds_tenancy_key unique (tenancy_id),
  constraint tenancy_bonds_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint tenancy_bonds_document_fkey foreign key (workspace_id, property_id, evidence_document_id)
    references public.documents (workspace_id, property_id, id),
  constraint tenancy_bonds_amount_check check (amount_minor between 1 and 100000000000),
  constraint tenancy_bonds_currency_check check (currency ~ '^[A-Z]{3}$'),
  constraint tenancy_bonds_status_check check (status in ('held_not_lodged', 'lodged', 'claim_lodged', 'refunded')),
  constraint tenancy_bonds_lodged_check check (status = 'held_not_lodged' or lodged_on is not null),
  constraint tenancy_bonds_reference_check check (reference is null or private.is_clean_text(reference, 1, 80)),
  constraint tenancy_bonds_note_check check (note is null or private.is_clean_text(note, 1, 500)),
  constraint tenancy_bonds_version_check check (version >= 1)
);

create table public.tenancy_notices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid not null,
  given_by text not null,
  given_on date not null,
  ends_on date not null,
  reason text,
  document_id uuid,
  status text not null default 'active',
  withdrawn_on date,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint tenancy_notices_workspace_id_id_key unique (workspace_id, id),
  constraint tenancy_notices_scope_id_key unique (workspace_id, property_id, id),
  constraint tenancy_notices_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint tenancy_notices_document_fkey foreign key (workspace_id, property_id, document_id)
    references public.documents (workspace_id, property_id, id),
  constraint tenancy_notices_given_by_check check (given_by in ('landlord', 'tenant')),
  constraint tenancy_notices_dates_check check (ends_on >= given_on),
  constraint tenancy_notices_status_check check (status in ('active', 'withdrawn')),
  constraint tenancy_notices_withdrawn_check check ((status = 'withdrawn') = (withdrawn_on is not null)),
  constraint tenancy_notices_reason_check check (reason is null or private.is_clean_text(reason, 1, 500)),
  constraint tenancy_notices_version_check check (version >= 1)
);
create unique index tenancy_notices_one_active_key on public.tenancy_notices (tenancy_id) where status = 'active';

alter table public.tenancies
  add column ended_on date,
  add column end_reason text,
  add constraint tenancies_ended_check check ((status = 'ended') <= (ended_on is not null)) not valid,
  add constraint tenancies_end_reason_check check (end_reason is null or end_reason in ('vacated', 'agreement', 'tribunal_order', 'other'));

------------------------------------------------------------------------------
-- 2. Payments received, import batches, expenses
------------------------------------------------------------------------------
create table public.payment_import_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid not null,
  source_file_name text not null,
  -- SHA-256 of the exact file bytes: re-importing the same file is idempotent.
  source_sha256 text not null,
  row_count integer not null,
  recorded_count integer not null,
  skipped_count integer not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  constraint payment_import_batches_workspace_id_id_key unique (workspace_id, id),
  constraint payment_import_batches_scope_id_key unique (workspace_id, property_id, id),
  constraint payment_import_batches_file_key unique (tenancy_id, source_sha256),
  constraint payment_import_batches_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint payment_import_batches_name_check check (private.is_clean_text(source_file_name, 1, 255)),
  constraint payment_import_batches_sha_check check (source_sha256 ~ '^[0-9a-f]{64}$'),
  constraint payment_import_batches_counts_check check (row_count >= 0 and recorded_count >= 0 and skipped_count >= 0
    and recorded_count + skipped_count <= row_count)
);
create table public.payments_received (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid not null,
  received_on date not null,
  amount_minor bigint not null,
  currency text not null,
  reference text,
  source text not null,
  import_batch_id uuid,
  -- 1-based data row in the imported file (stable identity within an import).
  source_row_number integer,
  -- The bank's own transaction id, when the export has one.
  source_transaction_id text,
  -- date|amount|normalised reference: flags POTENTIAL duplicates only.
  similarity_key text not null,
  -- Set when the owner kept a row that looked like an existing payment.
  kept_despite_similarity boolean not null default false,
  status text not null default 'recorded',
  reversed_at timestamptz,
  reversed_by uuid,
  reversal_reason text,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint payments_received_workspace_id_id_key unique (workspace_id, id),
  constraint payments_received_scope_id_key unique (workspace_id, property_id, id),
  constraint payments_received_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint payments_received_batch_fkey foreign key (workspace_id, property_id, import_batch_id)
    references public.payment_import_batches (workspace_id, property_id, id),
  constraint payments_received_batch_row_key unique (import_batch_id, source_row_number),
  constraint payments_received_amount_check check (amount_minor between 1 and 100000000000),
  constraint payments_received_currency_check check (currency ~ '^[A-Z]{3}$'),
  constraint payments_received_reference_check check (reference is null or private.is_clean_text(reference, 1, 200)),
  constraint payments_received_source_check check (
    (source = 'manual' and import_batch_id is null and source_row_number is null)
    or (source = 'import' and import_batch_id is not null and source_row_number >= 1)),
  constraint payments_received_txn_check check (source_transaction_id is null or private.is_clean_text(source_transaction_id, 1, 120)),
  constraint payments_received_status_check check (status in ('recorded', 'reversed')),
  constraint payments_received_reversal_check check ((status = 'reversed') = (reversed_at is not null and reversal_reason is not null)),
  constraint payments_received_reversal_reason_check check (reversal_reason is null or private.is_clean_text(reversal_reason, 1, 500)),
  constraint payments_received_version_check check (version >= 1)
);
-- A bank transaction id is a definite identity within a tenancy.
create unique index payments_received_txn_key on public.payments_received (tenancy_id, source_transaction_id)
  where source_transaction_id is not null and status = 'recorded';
create index payments_received_tenancy_idx on public.payments_received (tenancy_id, received_on);

-- Amounts, dates and sources never change; only a reversal (status) does.
create function private.payments_received_reversal_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.tenancy_id, new.received_on, new.amount_minor, new.currency, new.reference, new.source, new.import_batch_id,
      new.source_row_number, new.source_transaction_id, new.similarity_key, new.kept_despite_similarity)
     is distinct from
     (old.tenancy_id, old.received_on, old.amount_minor, old.currency, old.reference, old.source, old.import_batch_id,
      old.source_row_number, old.source_transaction_id, old.similarity_key, old.kept_despite_similarity) then
    perform private.raise_error(422, 'immutable_field', jsonb_build_object('field', 'payment'));
  end if;
  if old.status = 'reversed' then
    perform private.raise_error(409, 'payment_reversed');
  end if;
  return new;
end;
$$;
alter function private.payments_received_reversal_only() owner to property_os_command_owner;
revoke all on function private.payments_received_reversal_only() from public, anon, authenticated, service_role;
create trigger payments_received_reversal_only
  before update on public.payments_received
  for each row execute function private.payments_received_reversal_only();
create trigger payments_received_no_delete
  before delete on public.payments_received
  for each row execute function private.reject_mutation();
create trigger payments_received_touch
  before update on public.payments_received
  for each row execute function private.touch_version();

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  property_id uuid not null,
  tenancy_id uuid,
  category text not null,
  payee text not null,
  description text not null,
  incurred_on date not null,
  paid_on date,
  amount_minor bigint not null,
  currency text not null,
  status text not null,
  invoice_document_id uuid,
  -- Set by the operations workflow (maintenance case) when it creates the expense.
  source_kind text not null default 'manual',
  source_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version integer not null default 1,
  constraint expenses_workspace_id_id_key unique (workspace_id, id),
  constraint expenses_scope_id_key unique (workspace_id, property_id, id),
  constraint expenses_property_fkey foreign key (workspace_id, property_id)
    references public.properties (workspace_id, id),
  constraint expenses_tenancy_fkey foreign key (workspace_id, property_id, tenancy_id)
    references public.tenancies (workspace_id, property_id, id),
  constraint expenses_invoice_fkey foreign key (workspace_id, property_id, invoice_document_id)
    references public.documents (workspace_id, property_id, id),
  constraint expenses_category_check check (category in ('repairs_maintenance', 'insurance', 'rates_taxes', 'strata_body_corporate',
    'agent_fees', 'utilities', 'cleaning', 'gardening', 'legal', 'other')),
  constraint expenses_payee_check check (private.is_clean_text(payee, 1, 120)),
  constraint expenses_description_check check (private.is_clean_text(description, 1, 500)),
  constraint expenses_amount_check check (amount_minor between 1 and 100000000000),
  constraint expenses_currency_check check (currency ~ '^[A-Z]{3}$'),
  constraint expenses_status_check check (status in ('estimated', 'recorded', 'disputed', 'void')),
  constraint expenses_paid_check check (status <> 'recorded' or paid_on is not null),
  constraint expenses_dates_check check (paid_on is null or paid_on >= incurred_on - 366),
  constraint expenses_source_check check (source_kind in ('manual', 'maintenance_case')),
  constraint expenses_version_check check (version >= 1)
);
create trigger expenses_prevent_scope_change
  before update on public.expenses
  for each row execute function private.prevent_scope_change();
create trigger expenses_touch
  before update on public.expenses
  for each row execute function private.touch_version();
create trigger expenses_no_delete
  before delete on public.expenses
  for each row execute function private.reject_mutation();

do $$
declare
  t text;
begin
  foreach t in array array['tenancy_bonds', 'tenancy_notices', 'payment_import_batches', 'payments_received', 'expenses'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('grant select, insert, update on table public.%I to property_os_command_owner', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (workspace_id = any ((select private.my_workspace_ids())::uuid[]))',
      t || '_select_member', t);
    execute format(
      'create policy %I on public.%I for all to property_os_command_owner using (true) with check (true)',
      t || '_command_owner', t);
  end loop;
end
$$;
create trigger tenancy_bonds_prevent_scope_change before update on public.tenancy_bonds
  for each row execute function private.prevent_scope_change();
create trigger tenancy_bonds_touch before update on public.tenancy_bonds
  for each row execute function private.touch_version();
create trigger tenancy_notices_prevent_scope_change before update on public.tenancy_notices
  for each row execute function private.prevent_scope_change();
create trigger tenancy_notices_touch before update on public.tenancy_notices
  for each row execute function private.touch_version();

------------------------------------------------------------------------------
-- 3. Helpers
------------------------------------------------------------------------------
-- An editor's tenancy, locked for the change. Drafts and discarded intakes
-- have no operational records.
create function private.authorize_operative_tenancy(p_tenancy_id uuid, p_min_role text)
returns public.tenancies
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_tenancy public.tenancies;
begin
  select * into v_tenancy from public.tenancies where id = p_tenancy_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'tenancy'));
  end if;
  perform private.authorize_property(v_tenancy.property_id, p_min_role);
  select * into v_tenancy from public.tenancies where id = p_tenancy_id for update;
  if v_tenancy.status not in ('active', 'ended') then
    perform private.raise_error(409, 'tenancy_not_active', jsonb_build_object('state', v_tenancy.status));
  end if;
  return v_tenancy;
end;
$$;

create function private.payment_similarity_key(p_received_on date, p_amount_minor bigint, p_reference text)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_received_on::text || '|' || p_amount_minor::text || '|'
         || coalesce(regexp_replace(lower(btrim(p_reference)), '\s+', ' ', 'g'), '')
$$;

------------------------------------------------------------------------------
-- 4. Tenancy record commands
------------------------------------------------------------------------------
create function private.cmd_record_bond(
  p_tenancy_id uuid, p_expected_version integer, p_amount_minor bigint, p_status text, p_reference text,
  p_lodged_on date, p_evidence_document_id uuid, p_note text, p_correlation_id uuid)
returns public.tenancy_bonds
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_tenancy public.tenancies;
  v_bond public.tenancy_bonds;
  v_currency text;
  v_state text; v_constraint text; v_column text;
begin
  v_tenancy := private.authorize_operative_tenancy(p_tenancy_id, 'editor');
  select currency into v_currency from public.properties where id = v_tenancy.property_id;
  select * into v_bond from public.tenancy_bonds where tenancy_id = v_tenancy.id for update;
  begin
    if v_bond.id is null then
      if p_expected_version is not null then
        perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy_bond', 'current_version', 0));
      end if;
      insert into public.tenancy_bonds (workspace_id, property_id, tenancy_id, amount_minor, currency, status, reference,
        lodged_on, evidence_document_id, note, created_by, updated_by)
      values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, p_amount_minor, v_currency, p_status,
        nullif(btrim(p_reference), ''), p_lodged_on, p_evidence_document_id, nullif(btrim(p_note), ''), v_actor, v_actor)
      returning * into v_bond;
    else
      if p_expected_version is distinct from v_bond.version then
        perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy_bond', 'current_version', v_bond.version));
      end if;
      update public.tenancy_bonds
         set amount_minor = p_amount_minor, status = p_status, reference = nullif(btrim(p_reference), ''), lodged_on = p_lodged_on,
             evidence_document_id = p_evidence_document_id, note = nullif(btrim(p_note), ''), updated_by = v_actor
       where id = v_bond.id returning * into v_bond;
    end if;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_bond.workspace_id, v_bond.property_id, 'user', v_actor,
    'tenancy_bond.recorded', 'tenancy_bond', v_bond.id, v_bond.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'status', v_bond.status));
  return v_bond;
end;
$$;

create function private.cmd_record_tenancy_notice(
  p_tenancy_id uuid, p_given_by text, p_given_on date, p_ends_on date, p_reason text, p_document_id uuid, p_correlation_id uuid)
returns public.tenancy_notices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_tenancy public.tenancies;
  v_notice public.tenancy_notices;
  v_state text; v_constraint text; v_column text;
begin
  v_tenancy := private.authorize_operative_tenancy(p_tenancy_id, 'editor');
  if v_tenancy.status <> 'active' then
    perform private.raise_error(409, 'tenancy_not_active', jsonb_build_object('state', v_tenancy.status));
  end if;
  begin
    insert into public.tenancy_notices (workspace_id, property_id, tenancy_id, given_by, given_on, ends_on, reason, document_id,
      created_by, updated_by)
    values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, p_given_by, p_given_on, p_ends_on,
      nullif(btrim(p_reason), ''), p_document_id, v_actor, v_actor)
    returning * into v_notice;
  exception when unique_violation then
    perform private.raise_error(409, 'notice_already_active');
  when check_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_notice.workspace_id, v_notice.property_id, 'user', v_actor,
    'tenancy_notice.recorded', 'tenancy_notice', v_notice.id, v_notice.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'given_by', v_notice.given_by));
  return v_notice;
end;
$$;

create function private.cmd_withdraw_tenancy_notice(p_notice_id uuid, p_expected_version integer, p_withdrawn_on date, p_correlation_id uuid)
returns public.tenancy_notices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_notice public.tenancy_notices;
begin
  select * into v_notice from public.tenancy_notices where id = p_notice_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'tenancy_notice'));
  end if;
  perform private.authorize_operative_tenancy(v_notice.tenancy_id, 'editor');
  select * into v_notice from public.tenancy_notices where id = p_notice_id for update;
  if v_notice.status <> 'active' then
    perform private.raise_error(409, 'notice_not_active');
  end if;
  if p_expected_version is distinct from v_notice.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy_notice', 'current_version', v_notice.version));
  end if;
  update public.tenancy_notices set status = 'withdrawn', withdrawn_on = coalesce(p_withdrawn_on, private.property_local_date(property_id)),
         updated_by = v_actor
   where id = v_notice.id returning * into v_notice;
  perform private.record_change(v_notice.workspace_id, v_notice.property_id, 'user', v_actor,
    'tenancy_notice.withdrawn', 'tenancy_notice', v_notice.id, v_notice.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_notice.tenancy_id));
  return v_notice;
end;
$$;

-- Ending: rent stops after ended_on; participants end; the agreement version
-- ends; an active notice is settled.
create function private.cmd_end_tenancy(p_tenancy_id uuid, p_expected_version integer, p_ended_on date, p_reason text, p_correlation_id uuid)
returns public.tenancies
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_tenancy public.tenancies;
begin
  v_tenancy := private.authorize_operative_tenancy(p_tenancy_id, 'editor');
  if v_tenancy.status <> 'active' then
    perform private.raise_error(409, 'tenancy_not_active', jsonb_build_object('state', v_tenancy.status));
  end if;
  if p_expected_version is distinct from v_tenancy.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'tenancy', 'current_version', v_tenancy.version));
  end if;
  if p_ended_on is null or (v_tenancy.start_on is not null and p_ended_on < v_tenancy.start_on) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'ended_on'));
  end if;
  if p_reason is null or p_reason not in ('vacated', 'agreement', 'tribunal_order', 'other') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'reason'));
  end if;
  update public.tenancies set status = 'ended', ended_on = p_ended_on, end_on = p_ended_on, end_reason = p_reason, updated_by = v_actor
   where id = v_tenancy.id returning * into v_tenancy;
  update public.lease_versions set effective_to = p_ended_on, updated_by = v_actor
   where tenancy_id = v_tenancy.id and status = 'verified' and (effective_to is null or effective_to > p_ended_on);
  update public.tenancy_participants set status = 'ended', effective_to = greatest(effective_from, p_ended_on), updated_by = v_actor
   where tenancy_id = v_tenancy.id and status = 'active';
  update public.tenancy_notices set status = 'withdrawn', withdrawn_on = p_ended_on, updated_by = v_actor
   where tenancy_id = v_tenancy.id and status = 'active' and ends_on <> p_ended_on;
  perform private.record_change(v_tenancy.workspace_id, v_tenancy.property_id, 'user', v_actor,
    'tenancy.ended', 'tenancy', v_tenancy.id, v_tenancy.version, p_correlation_id,
    jsonb_build_object('reason', p_reason));
  return v_tenancy;
end;
$$;

------------------------------------------------------------------------------
-- 5. Payment commands
------------------------------------------------------------------------------
create function private.cmd_record_payment(
  p_tenancy_id uuid, p_received_on date, p_amount_minor bigint, p_reference text, p_source_transaction_id text,
  p_keep_if_similar boolean, p_idempotency_key text, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_tenancy public.tenancies;
  v_payment public.payments_received;
  v_key text;
  v_replay jsonb;
  v_result jsonb;
  v_state text; v_constraint text; v_column text;
begin
  v_tenancy := private.authorize_operative_tenancy(p_tenancy_id, 'editor');
  v_replay := private.idempotency_begin(v_tenancy.workspace_id, v_actor, 'record_payment', p_idempotency_key,
    jsonb_build_object('tenancy_id', p_tenancy_id, 'received_on', p_received_on, 'amount_minor', p_amount_minor,
      'reference', p_reference, 'source_transaction_id', p_source_transaction_id, 'keep', p_keep_if_similar));
  if v_replay is not null then
    return v_replay;
  end if;
  v_key := private.payment_similarity_key(p_received_on, p_amount_minor, p_reference);
  if exists (select 1 from public.payments_received where tenancy_id = v_tenancy.id and status = 'recorded' and similarity_key = v_key)
     and coalesce(p_keep_if_similar, false) = false then
    perform private.raise_error(409, 'possible_duplicate_payment');
  end if;
  begin
    insert into public.payments_received (workspace_id, property_id, tenancy_id, received_on, amount_minor, currency, reference,
      source, source_transaction_id, similarity_key, kept_despite_similarity, created_by, updated_by)
    values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, p_received_on, p_amount_minor,
      (select currency from public.properties where id = v_tenancy.property_id), nullif(btrim(p_reference), ''), 'manual',
      nullif(btrim(p_source_transaction_id), ''), v_key, coalesce(p_keep_if_similar, false), v_actor, v_actor)
    returning * into v_payment;
  exception when unique_violation then
    perform private.raise_error(409, 'duplicate_transaction');
  when check_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_payment.workspace_id, v_payment.property_id, 'user', v_actor,
    'payment.recorded', 'payment', v_payment.id, v_payment.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'source', 'manual'), null, p_idempotency_key);
  v_result := jsonb_build_object('payment', to_jsonb(v_payment));
  perform private.idempotency_finish(v_tenancy.workspace_id, v_actor, 'record_payment', p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- Import of parsed rows from one file, all or nothing.
--   p_rows: [{ row, receivedOn, amountMinor, reference, transactionId, resolution }]
--   resolution: 'keep' or 'skip', required for any row that looks like an
--   existing payment or an earlier row of the same file; ignored otherwise.
-- The same file (SHA-256) for the same tenancy returns the earlier batch.
-- Rows with a transaction id already recorded are skipped as definite
-- duplicates.
create function private.cmd_import_payments(
  p_tenancy_id uuid, p_file_name text, p_file_sha256 text, p_row_count integer, p_rows jsonb, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_tenancy public.tenancies;
  v_batch public.payment_import_batches;
  v_currency text;
  v_row jsonb;
  v_rownum integer;
  v_date date;
  v_amount bigint;
  v_ref text;
  v_txn text;
  v_key text;
  v_resolution text;
  v_similar boolean;
  v_seen text[] := '{}'::text[];
  v_seen_txn text[] := '{}'::text[];
  v_recorded integer := 0;
  v_skipped integer := 0;
  v_unresolved integer[] := '{}'::integer[];
  v_state text; v_constraint text; v_column text;
begin
  v_tenancy := private.authorize_operative_tenancy(p_tenancy_id, 'editor');
  if p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'file_sha256'));
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 5000 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'rows'));
  end if;
  if p_row_count is null or p_row_count < jsonb_array_length(p_rows) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'row_count'));
  end if;
  select * into v_batch from public.payment_import_batches where tenancy_id = v_tenancy.id and source_sha256 = p_file_sha256;
  if found then
    return jsonb_build_object('batch', to_jsonb(v_batch), 'already_imported', true);
  end if;
  select currency into v_currency from public.properties where id = v_tenancy.property_id;

  -- First pass: validate and find unresolved potential duplicates.
  for v_row in select value from jsonb_array_elements(p_rows) loop
    begin
      v_rownum := (v_row ->> 'row')::integer;
      v_date := (v_row ->> 'receivedOn')::date;
      v_amount := (v_row ->> 'amountMinor')::bigint;
    exception when others then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'rows'));
    end;
    if v_rownum is null or v_rownum < 1 or v_date is null or v_amount is null or v_amount < 1 then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'rows'));
    end if;
    v_ref := nullif(btrim(v_row ->> 'reference'), '');
    v_txn := nullif(btrim(v_row ->> 'transactionId'), '');
    v_key := private.payment_similarity_key(v_date, v_amount, v_ref);
    v_resolution := v_row ->> 'resolution';
    if v_resolution is not null and v_resolution not in ('keep', 'skip') then
      perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'resolution'));
    end if;
    if v_txn is not null and (v_txn = any (v_seen_txn) or exists (select 1 from public.payments_received
         where tenancy_id = v_tenancy.id and source_transaction_id = v_txn and status = 'recorded')) then
      v_seen_txn := v_seen_txn || v_txn;
      continue;  -- definite duplicate: skipped below
    end if;
    v_similar := v_key = any (v_seen) or exists (select 1 from public.payments_received
                   where tenancy_id = v_tenancy.id and status = 'recorded' and similarity_key = v_key);
    if v_similar and v_resolution is null then
      v_unresolved := v_unresolved || v_rownum;
    end if;
    if v_txn is not null then v_seen_txn := v_seen_txn || v_txn; end if;
    v_seen := v_seen || v_key;
  end loop;
  if cardinality(v_unresolved) > 0 then
    perform private.raise_error(409, 'duplicates_unresolved', jsonb_build_object('field', array_to_string(v_unresolved[1:20], ',')));
  end if;

  begin
    insert into public.payment_import_batches (workspace_id, property_id, tenancy_id, source_file_name, source_sha256, row_count,
      recorded_count, skipped_count, created_by)
    values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, btrim(p_file_name), p_file_sha256, p_row_count, 0, 0, v_actor)
    returning * into v_batch;

    v_seen := '{}';
    v_seen_txn := '{}';
    for v_row in select value from jsonb_array_elements(p_rows) loop
      v_rownum := (v_row ->> 'row')::integer;
      v_date := (v_row ->> 'receivedOn')::date;
      v_amount := (v_row ->> 'amountMinor')::bigint;
      v_ref := nullif(btrim(v_row ->> 'reference'), '');
      v_txn := nullif(btrim(v_row ->> 'transactionId'), '');
      v_key := private.payment_similarity_key(v_date, v_amount, v_ref);
      v_resolution := v_row ->> 'resolution';
      if v_txn is not null and (v_txn = any (v_seen_txn) or exists (select 1 from public.payments_received
           where tenancy_id = v_tenancy.id and source_transaction_id = v_txn and status = 'recorded')) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      v_similar := v_key = any (v_seen) or exists (select 1 from public.payments_received
                     where tenancy_id = v_tenancy.id and status = 'recorded' and similarity_key = v_key);
      if v_similar and v_resolution = 'skip' then
        v_skipped := v_skipped + 1;
        v_seen := v_seen || v_key;
        continue;
      end if;
      insert into public.payments_received (workspace_id, property_id, tenancy_id, received_on, amount_minor, currency, reference,
        source, import_batch_id, source_row_number, source_transaction_id, similarity_key, kept_despite_similarity,
        created_by, updated_by)
      values (v_tenancy.workspace_id, v_tenancy.property_id, v_tenancy.id, v_date, v_amount, v_currency, v_ref,
        'import', v_batch.id, v_rownum, v_txn, v_key, v_similar, v_actor, v_actor);
      v_recorded := v_recorded + 1;
      v_seen := v_seen || v_key;
      if v_txn is not null then v_seen_txn := v_seen_txn || v_txn; end if;
    end loop;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;

  -- The batch is append-only: its counts are written once, here, by
  -- replacing the provisional row inside this transaction.
  perform set_config('property_os.batch_finalise', v_batch.id::text, true);
  update public.payment_import_batches set recorded_count = v_recorded, skipped_count = v_skipped
   where id = v_batch.id returning * into v_batch;
  perform set_config('property_os.batch_finalise', '', true);

  perform private.record_change(v_batch.workspace_id, v_batch.property_id, 'user', v_actor,
    'payment_import.recorded', 'payment_import', v_batch.id, 1, p_correlation_id,
    jsonb_build_object('tenancy_id', v_tenancy.id, 'recorded', v_recorded, 'skipped', v_skipped));
  return jsonb_build_object('batch', to_jsonb(v_batch), 'already_imported', false);
end;
$$;

create function private.cmd_reverse_payment(p_payment_id uuid, p_expected_version integer, p_reason text, p_correlation_id uuid)
returns public.payments_received
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_payment public.payments_received;
begin
  select * into v_payment from public.payments_received where id = p_payment_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'payment'));
  end if;
  perform private.authorize_operative_tenancy(v_payment.tenancy_id, 'editor');
  select * into v_payment from public.payments_received where id = p_payment_id for update;
  if v_payment.status = 'reversed' then
    perform private.raise_error(409, 'payment_reversed');
  end if;
  if p_expected_version is distinct from v_payment.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'payment', 'current_version', v_payment.version));
  end if;
  if p_reason is null or not private.is_clean_text(btrim(p_reason), 1, 500) then
    perform private.raise_error(422, 'reason_required', jsonb_build_object('field', 'reason'));
  end if;
  update public.payments_received
     set status = 'reversed', reversed_at = now(), reversed_by = v_actor, reversal_reason = btrim(p_reason), updated_by = v_actor
   where id = v_payment.id returning * into v_payment;
  perform private.record_change(v_payment.workspace_id, v_payment.property_id, 'user', v_actor,
    'payment.reversed', 'payment', v_payment.id, v_payment.version, p_correlation_id,
    jsonb_build_object('tenancy_id', v_payment.tenancy_id));
  return v_payment;
end;
$$;

------------------------------------------------------------------------------
-- 6. Expense commands
------------------------------------------------------------------------------
create function private.cmd_record_expense(
  p_property_id uuid, p_tenancy_id uuid, p_category text, p_payee text, p_description text, p_incurred_on date,
  p_paid_on date, p_amount_minor bigint, p_status text, p_invoice_document_id uuid, p_idempotency_key text, p_correlation_id uuid)
returns public.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_property public.properties;
  v_expense public.expenses;
  v_replay jsonb;
  v_state text; v_constraint text; v_column text;
begin
  v_property := private.authorize_property(p_property_id, 'editor');
  v_replay := private.idempotency_begin(v_property.workspace_id, v_actor, 'record_expense', p_idempotency_key,
    jsonb_build_object('property_id', p_property_id, 'tenancy_id', p_tenancy_id, 'category', p_category, 'payee', p_payee,
      'description', p_description, 'incurred_on', p_incurred_on, 'paid_on', p_paid_on, 'amount_minor', p_amount_minor,
      'status', p_status, 'invoice_document_id', p_invoice_document_id));
  if v_replay is not null then
    return jsonb_populate_record(null::public.expenses, v_replay);
  end if;
  if p_status is null or p_status not in ('estimated', 'recorded', 'disputed') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'status'));
  end if;
  begin
    insert into public.expenses (workspace_id, property_id, tenancy_id, category, payee, description, incurred_on, paid_on,
      amount_minor, currency, status, invoice_document_id, created_by, updated_by)
    values (v_property.workspace_id, v_property.id, p_tenancy_id, p_category, btrim(p_payee), btrim(p_description), p_incurred_on,
      p_paid_on, p_amount_minor, v_property.currency, p_status, p_invoice_document_id, v_actor, v_actor)
    returning * into v_expense;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_expense.workspace_id, v_expense.property_id, 'user', v_actor,
    'expense.recorded', 'expense', v_expense.id, v_expense.version, p_correlation_id,
    jsonb_build_object('category', v_expense.category, 'status', v_expense.status), null, p_idempotency_key);
  perform private.idempotency_finish(v_property.workspace_id, v_actor, 'record_expense', p_idempotency_key, to_jsonb(v_expense));
  return v_expense;
end;
$$;

-- Status, payment date and invoice change; the amount and payee do not
-- (void it and record a new one, so the history stays readable).
create function private.cmd_update_expense(
  p_expense_id uuid, p_expected_version integer, p_status text, p_paid_on date, p_invoice_document_id uuid, p_correlation_id uuid)
returns public.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_expense public.expenses;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_expense from public.expenses where id = p_expense_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'expense'));
  end if;
  perform private.authorize_property(v_expense.property_id, 'editor');
  select * into v_expense from public.expenses where id = p_expense_id for update;
  if v_expense.status = 'void' then
    perform private.raise_error(409, 'expense_void');
  end if;
  if p_expected_version is distinct from v_expense.version then
    perform private.raise_error(409, 'version_conflict', jsonb_build_object('entity', 'expense', 'current_version', v_expense.version));
  end if;
  begin
    update public.expenses
       set status = coalesce(p_status, status), paid_on = coalesce(p_paid_on, paid_on),
           invoice_document_id = coalesce(p_invoice_document_id, invoice_document_id), updated_by = v_actor
     where id = v_expense.id returning * into v_expense;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_expense.workspace_id, v_expense.property_id, 'user', v_actor,
    'expense.updated', 'expense', v_expense.id, v_expense.version, p_correlation_id,
    jsonb_build_object('status', v_expense.status));
  return v_expense;
end;
$$;

------------------------------------------------------------------------------
-- 7. Ownership, grants, wrappers
------------------------------------------------------------------------------
-- The batch row is append-only except for the one count update inside its
-- own import transaction.
create function private.payment_import_batches_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and current_setting('property_os.batch_finalise', true) = old.id::text
     and (new.id, new.tenancy_id, new.source_sha256, new.row_count) = (old.id, old.tenancy_id, old.source_sha256, old.row_count) then
    return new;
  end if;
  perform private.raise_error(422, 'append_only');
  return null;
end;
$$;
create trigger payment_import_batches_append_only
  before update or delete on public.payment_import_batches
  for each row execute function private.payment_import_batches_guard();

do $$
declare
  f text;
begin
  foreach f in array array[
    'private.payment_import_batches_guard()',
    'private.authorize_operative_tenancy(uuid, text)',
    'private.payment_similarity_key(date, bigint, text)',
    'private.cmd_record_bond(uuid, integer, bigint, text, text, date, uuid, text, uuid)',
    'private.cmd_record_tenancy_notice(uuid, text, date, date, text, uuid, uuid)',
    'private.cmd_withdraw_tenancy_notice(uuid, integer, date, uuid)',
    'private.cmd_end_tenancy(uuid, integer, date, text, uuid)',
    'private.cmd_record_payment(uuid, date, bigint, text, text, boolean, text, uuid)',
    'private.cmd_import_payments(uuid, text, text, integer, jsonb, uuid)',
    'private.cmd_reverse_payment(uuid, integer, text, uuid)',
    'private.cmd_record_expense(uuid, uuid, text, text, text, date, date, bigint, text, uuid, text, uuid)',
    'private.cmd_update_expense(uuid, integer, text, date, uuid, uuid)'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
  foreach f in array array[
    'private.cmd_record_bond(uuid, integer, bigint, text, text, date, uuid, text, uuid)',
    'private.cmd_record_tenancy_notice(uuid, text, date, date, text, uuid, uuid)',
    'private.cmd_withdraw_tenancy_notice(uuid, integer, date, uuid)',
    'private.cmd_end_tenancy(uuid, integer, date, text, uuid)',
    'private.cmd_record_payment(uuid, date, bigint, text, text, boolean, text, uuid)',
    'private.cmd_import_payments(uuid, text, text, integer, jsonb, uuid)',
    'private.cmd_reverse_payment(uuid, integer, text, uuid)',
    'private.cmd_record_expense(uuid, uuid, text, text, text, date, date, bigint, text, uuid, text, uuid)',
    'private.cmd_update_expense(uuid, integer, text, date, uuid, uuid)'
  ] loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;
revoke create on schema private from property_os_command_owner;

create function public.record_bond(p_tenancy_id uuid, p_amount_minor bigint, p_status text, p_expected_version integer default null,
  p_reference text default null, p_lodged_on date default null, p_evidence_document_id uuid default null, p_note text default null,
  p_correlation_id uuid default null)
returns public.tenancy_bonds language sql security invoker set search_path = ''
as $$ select * from private.cmd_record_bond(p_tenancy_id, p_expected_version, p_amount_minor, p_status, p_reference, p_lodged_on,
  p_evidence_document_id, p_note, p_correlation_id) $$;
create function public.record_tenancy_notice(p_tenancy_id uuid, p_given_by text, p_given_on date, p_ends_on date,
  p_reason text default null, p_document_id uuid default null, p_correlation_id uuid default null)
returns public.tenancy_notices language sql security invoker set search_path = ''
as $$ select * from private.cmd_record_tenancy_notice(p_tenancy_id, p_given_by, p_given_on, p_ends_on, p_reason, p_document_id, p_correlation_id) $$;
create function public.withdraw_tenancy_notice(p_notice_id uuid, p_expected_version integer, p_withdrawn_on date default null,
  p_correlation_id uuid default null)
returns public.tenancy_notices language sql security invoker set search_path = ''
as $$ select * from private.cmd_withdraw_tenancy_notice(p_notice_id, p_expected_version, p_withdrawn_on, p_correlation_id) $$;
create function public.end_tenancy(p_tenancy_id uuid, p_expected_version integer, p_ended_on date, p_reason text,
  p_correlation_id uuid default null)
returns public.tenancies language sql security invoker set search_path = ''
as $$ select * from private.cmd_end_tenancy(p_tenancy_id, p_expected_version, p_ended_on, p_reason, p_correlation_id) $$;
create function public.record_payment(p_tenancy_id uuid, p_received_on date, p_amount_minor bigint, p_reference text default null,
  p_source_transaction_id text default null, p_keep_if_similar boolean default false, p_idempotency_key text default null,
  p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_record_payment(p_tenancy_id, p_received_on, p_amount_minor, p_reference, p_source_transaction_id,
  p_keep_if_similar, p_idempotency_key, p_correlation_id) $$;
create function public.import_payments(p_tenancy_id uuid, p_file_name text, p_file_sha256 text, p_row_count integer, p_rows jsonb,
  p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_import_payments(p_tenancy_id, p_file_name, p_file_sha256, p_row_count, p_rows, p_correlation_id) $$;
create function public.reverse_payment(p_payment_id uuid, p_expected_version integer, p_reason text, p_correlation_id uuid default null)
returns public.payments_received language sql security invoker set search_path = ''
as $$ select * from private.cmd_reverse_payment(p_payment_id, p_expected_version, p_reason, p_correlation_id) $$;
create function public.record_expense(p_property_id uuid, p_category text, p_payee text, p_description text, p_incurred_on date,
  p_amount_minor bigint, p_status text, p_tenancy_id uuid default null, p_paid_on date default null,
  p_invoice_document_id uuid default null, p_idempotency_key text default null, p_correlation_id uuid default null)
returns public.expenses language sql security invoker set search_path = ''
as $$ select * from private.cmd_record_expense(p_property_id, p_tenancy_id, p_category, p_payee, p_description, p_incurred_on,
  p_paid_on, p_amount_minor, p_status, p_invoice_document_id, p_idempotency_key, p_correlation_id) $$;
create function public.update_expense(p_expense_id uuid, p_expected_version integer, p_status text default null,
  p_paid_on date default null, p_invoice_document_id uuid default null, p_correlation_id uuid default null)
returns public.expenses language sql security invoker set search_path = ''
as $$ select * from private.cmd_update_expense(p_expense_id, p_expected_version, p_status, p_paid_on, p_invoice_document_id, p_correlation_id) $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.record_bond(uuid, bigint, text, integer, text, date, uuid, text, uuid)',
    'public.record_tenancy_notice(uuid, text, date, date, text, uuid, uuid)',
    'public.withdraw_tenancy_notice(uuid, integer, date, uuid)',
    'public.end_tenancy(uuid, integer, date, text, uuid)',
    'public.record_payment(uuid, date, bigint, text, text, boolean, text, uuid)',
    'public.import_payments(uuid, text, text, integer, jsonb, uuid)',
    'public.reverse_payment(uuid, integer, text, uuid)',
    'public.record_expense(uuid, text, text, text, date, bigint, text, uuid, date, uuid, text, uuid)',
    'public.update_expense(uuid, integer, text, date, uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- 8. Readiness
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-05.records-and-finance') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
