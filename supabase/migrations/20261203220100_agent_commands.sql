-- Property OS: agent commands (writes and reads for the agent runtime).
--
-- The agent runtime (the SMS test line, the lease and legal CLIs) is a
-- server process, not a signed-in member. Like the named admin operations
-- (20261203044859), every agent command:
--   * can be executed only by service_role (the secret key, server-side
--     only) or by the database owner; members and anon get 403 / no grant;
--   * is a public SECURITY INVOKER wrapper over a private SECURITY DEFINER
--     implementation owned by property_os_command_owner, with an empty
--     search_path and fully qualified names;
--   * resolves workspace and property from the database (an endpoint, a
--     conversation, a case), never trusts a caller-supplied workspace;
--   * writes audit_events + domain_events + outbox through
--     private.record_change in the same transaction, with actor_kind
--     'system' and references only (no message text in audit or events);
--   * returns 404 for anything that does not exist, 409 for a stale version.
-- service_role still has no table privileges: these commands are its only
-- way in. Reads are commands too, for the same reason.

------------------------------------------------------------------------------
-- Guards
------------------------------------------------------------------------------
create function private.require_agent_operation()
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  if private.request_role() = 'service_role' then
    return;
  end if;
  if private.request_role() = '' and session_user in ('postgres', 'supabase_admin') then
    return;
  end if;
  perform private.raise_error(403, 'agent_operation_required');
end;
$$;

create function private.agent_property(p_property_id uuid)
returns public.properties
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_row public.properties;
begin
  perform private.require_agent_operation();
  select * into v_row from public.properties where id = p_property_id for share;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'property'));
  end if;
  if v_row.status <> 'active' then
    perform private.raise_error(409, 'property_archived');
  end if;
  return v_row;
end;
$$;

create function private.agent_endpoint(p_endpoint_id uuid)
returns public.channel_endpoints
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_row public.channel_endpoints;
begin
  perform private.require_agent_operation();
  select * into v_row from public.channel_endpoints where id = p_endpoint_id and status = 'active';
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'channel_endpoint'));
  end if;
  perform private.agent_property(v_row.property_id);
  return v_row;
end;
$$;

-- Wraps a constraint failure in the stable error contract.
create function private.agent_constraint_error(p_state text, p_constraint text, p_column text)
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform private.raise_error(
    case p_state when '23505' then 409 else 422 end,
    case p_state when '23505' then 'duplicate' when '23503' then 'invalid_reference' when '23502' then 'required' else 'invalid_field' end,
    jsonb_build_object('field', coalesce(p_column, p_constraint, 'unknown')));
end;
$$;

------------------------------------------------------------------------------
-- Endpoints, contacts, settings
------------------------------------------------------------------------------
create function private.agent_register_endpoint(
  p_property_id uuid, p_provider text, p_channel text, p_address text, p_label text default null)
returns public.channel_endpoints
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.channel_endpoints;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_row from public.channel_endpoints
   where provider = p_provider and channel = p_channel and address = p_address and status = 'active';
  if found then
    if v_row.property_id <> p_property_id then
      perform private.raise_error(409, 'duplicate', jsonb_build_object('field', 'address'));
    end if;
    return v_row;
  end if;
  begin
    insert into public.channel_endpoints (workspace_id, property_id, channel, provider, address, label)
    values (v_property.workspace_id, p_property_id, p_channel, p_provider, p_address, p_label)
    returning * into v_row;
  exception when check_violation or unique_violation or not_null_violation or foreign_key_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'channel_endpoint.registered', 'channel_endpoint', v_row.id, v_row.version, null,
    jsonb_build_object('channel', v_row.channel, 'provider', v_row.provider));
  return v_row;
end;
$$;

create function private.agent_resolve_endpoint(p_provider text, p_channel text, p_address text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.channel_endpoints;
  v_class text;
begin
  perform private.require_agent_operation();
  select * into v_row from public.channel_endpoints
   where provider = p_provider and channel = p_channel and address = p_address and status = 'active';
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'channel_endpoint'));
  end if;
  select data_classification into v_class from public.workspaces where id = v_row.workspace_id;
  return jsonb_build_object('endpoint_id', v_row.id, 'workspace_id', v_row.workspace_id,
    'property_id', v_row.property_id, 'data_classification', v_class);
end;
$$;

create function private.agent_set_contact(
  p_property_id uuid, p_channel text, p_address text, p_role text, p_label text default null)
returns public.channel_contacts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.channel_contacts;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_row from public.channel_contacts
   where property_id = p_property_id and channel = p_channel and address = p_address and role = p_role and status = 'active';
  if found then
    if v_row.label is distinct from p_label then
      update public.channel_contacts set label = p_label where id = v_row.id returning * into v_row;
    end if;
    return v_row;
  end if;
  begin
    insert into public.channel_contacts (workspace_id, property_id, channel, address, role, label)
    values (v_property.workspace_id, p_property_id, p_channel, p_address, p_role, p_label)
    returning * into v_row;
  exception when check_violation or unique_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'channel_contact.recorded', 'channel_contact', v_row.id, v_row.version, null,
    jsonb_build_object('channel', v_row.channel, 'role', v_row.role));
  return v_row;
end;
$$;

create function private.agent_retire_contact(p_property_id uuid, p_channel text, p_role text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.channel_contacts;
  v_count integer := 0;
begin
  for v_row in
    update public.channel_contacts set status = 'retired'
     where property_id = p_property_id and channel = p_channel and role = p_role and status = 'active'
    returning *
  loop
    v_count := v_count + 1;
    perform private.record_change(v_property.workspace_id, p_property_id, 'system', null,
      'channel_contact.retired', 'channel_contact', v_row.id, v_row.version, null,
      jsonb_build_object('channel', v_row.channel, 'role', v_row.role));
  end loop;
  return v_count;
end;
$$;

create function private.agent_set_safety_policy(p_property_id uuid, p_policy jsonb)
returns public.property_agent_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.property_agent_settings;
begin
  insert into public.property_agent_settings (workspace_id, property_id, safety_policy)
  values (v_property.workspace_id, p_property_id, coalesce(p_policy, '{}'::jsonb))
  on conflict (workspace_id, property_id) do update set safety_policy = excluded.safety_policy
  returning * into v_row;
  perform private.record_change(v_row.workspace_id, p_property_id, 'system', null,
    'agent_settings.updated', 'property_agent_settings', p_property_id, v_row.version, null,
    jsonb_build_object('auto_dispatch', coalesce(p_policy, '{}'::jsonb) ? 'autoDispatch'));
  return v_row;
end;
$$;

-- Everything the agents need about a property: Property context v1 rows
-- (property, current authority, spaces, assets, active relationships), the
-- agent settings and the active alert contacts.
create function private.agent_property_context(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
begin
  return jsonb_build_object(
    'workspace_id', v_property.workspace_id,
    'data_classification', (select w.data_classification from public.workspaces w where w.id = v_property.workspace_id),
    'property', to_jsonb(v_property),
    'authority', (
      select to_jsonb(a) from public.authority_versions a
       where a.property_id = p_property_id
         and not exists (select 1 from public.authority_versions s where s.supersedes_id = a.id)
       order by a.version_no desc limit 1),
    'spaces', coalesce((select jsonb_agg(to_jsonb(s) order by s.sort_order, s.label)
       from public.spaces s where s.property_id = p_property_id and s.status = 'active'), '[]'::jsonb),
    'assets', coalesce((select jsonb_agg(to_jsonb(a) order by a.label)
       from public.assets a where a.property_id = p_property_id and a.status = 'active'), '[]'::jsonb),
    'relationships', coalesce((select jsonb_agg(to_jsonb(r))
       from public.property_parties r where r.property_id = p_property_id and r.status = 'active'), '[]'::jsonb),
    'safety_policy', coalesce((select s.safety_policy from public.property_agent_settings s
       where s.property_id = p_property_id), '{}'::jsonb),
    'contacts', coalesce((select jsonb_agg(jsonb_build_object('channel', c.channel, 'address', c.address,
         'role', c.role, 'label', c.label) order by c.created_at)
       from public.channel_contacts c where c.property_id = p_property_id and c.status = 'active'), '[]'::jsonb)
  );
end;
$$;

------------------------------------------------------------------------------
-- Messages, delivery, consent, review flags
------------------------------------------------------------------------------
create function private.agent_mark_inbound_seen(p_endpoint_id uuid, p_provider_message_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.channel_endpoints := private.agent_endpoint(p_endpoint_id);
begin
  if not private.is_clean_text(p_provider_message_id, 1, 200) then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'provider_message_id'));
  end if;
  insert into private.inbound_receipts (provider, provider_message_id, endpoint_id)
  values (v_endpoint.provider, p_provider_message_id, v_endpoint.id)
  on conflict do nothing;
  return found;
end;
$$;

-- The open conversation for an endpoint and outside address, opened if
-- there is none. Internal: callers have already authorised the endpoint.
create function private.agent_open_conversation(p_endpoint public.channel_endpoints, p_address text)
returns public.conversations
language plpgsql
set search_path = ''
as $$
declare
  v_row public.conversations;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_row from public.conversations
   where endpoint_id = p_endpoint.id and contact_address = p_address and status = 'open';
  if found then
    return v_row;
  end if;
  begin
    insert into public.conversations (workspace_id, property_id, endpoint_id, contact_address, channel)
    values (p_endpoint.workspace_id, p_endpoint.property_id, p_endpoint.id, p_address, p_endpoint.channel)
    on conflict (endpoint_id, contact_address) where status = 'open' do nothing
    returning * into v_row;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  if v_row.id is null then
    -- Opened concurrently by another request.
    select * into v_row from public.conversations
     where endpoint_id = p_endpoint.id and contact_address = p_address and status = 'open';
    return v_row;
  end if;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'conversation.opened', 'conversation', v_row.id, v_row.version, null,
    jsonb_build_object('channel', v_row.channel));
  return v_row;
end;
$$;

create function private.agent_record_inbound(p_endpoint_id uuid, p_message jsonb, p_raw jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.channel_endpoints := private.agent_endpoint(p_endpoint_id);
  v_conv public.conversations;
  v_msg public.messages;
  v_state text; v_constraint text; v_column text;
begin
  v_conv := private.agent_open_conversation(v_endpoint, p_message ->> 'from');
  begin
    insert into public.messages (workspace_id, property_id, conversation_id, direction, channel, provider,
      provider_message_id, from_address, to_address, body, media, redacted, occurred_at)
    values (v_conv.workspace_id, v_conv.property_id, v_conv.id, 'inbound', v_endpoint.channel, v_endpoint.provider,
      p_message ->> 'providerMessageId', p_message ->> 'from', p_message ->> 'to', coalesce(p_message ->> 'body', ''),
      coalesce(p_message -> 'media', '[]'::jsonb),
      coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p_message -> 'redacted', '[]'::jsonb)) x), '{}'),
      coalesce((p_message ->> 'receivedAt')::timestamptz, now()))
    on conflict (provider, provider_message_id) where direction = 'inbound' do nothing
    returning * into v_msg;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  if v_msg.id is null then
    select * into v_msg from public.messages
     where provider = v_endpoint.provider and provider_message_id = p_message ->> 'providerMessageId' and direction = 'inbound';
    return jsonb_build_object('message_id', v_msg.id, 'conversation_id', v_msg.conversation_id, 'duplicate', true);
  end if;
  if p_raw is not null then
    insert into private.message_raw_payloads (message_id, workspace_id, payload) values (v_msg.id, v_msg.workspace_id, p_raw);
  end if;
  perform private.record_change(v_msg.workspace_id, v_msg.property_id, 'system', null,
    'message.received', 'message', v_msg.id, null, null,
    jsonb_build_object('channel', v_msg.channel, 'conversation_id', v_conv.id, 'media_count', jsonb_array_length(v_msg.media),
      'redacted', to_jsonb(v_msg.redacted)));
  return jsonb_build_object('message_id', v_msg.id, 'conversation_id', v_conv.id, 'duplicate', false);
end;
$$;

-- p_message: OutboundMessage (id, to, from, body, media, purpose).
-- p_parts: [{text, providerMessageId, error}] as sent.
create function private.agent_record_outbound(p_endpoint_id uuid, p_message jsonb, p_parts jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.channel_endpoints := private.agent_endpoint(p_endpoint_id);
  v_conv public.conversations;
  v_msg public.messages;
  v_part jsonb;
  v_no integer := 0;
  v_sent integer := 0;
  v_state text; v_constraint text; v_column text;
begin
  if jsonb_typeof(p_parts) <> 'array' then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'parts'));
  end if;
  v_conv := private.agent_open_conversation(v_endpoint, p_message ->> 'to');
  begin
    insert into public.messages (workspace_id, property_id, conversation_id, direction, channel, provider,
      platform_message_id, from_address, to_address, body, media, purpose, occurred_at)
    values (v_conv.workspace_id, v_conv.property_id, v_conv.id, 'outbound', v_endpoint.channel, v_endpoint.provider,
      p_message ->> 'id', p_message ->> 'from', p_message ->> 'to', coalesce(p_message ->> 'body', ''),
      coalesce(p_message -> 'media', '[]'::jsonb), p_message ->> 'purpose', now())
    on conflict (workspace_id, platform_message_id) where direction = 'outbound' do nothing
    returning * into v_msg;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  if v_msg.id is null then
    select id into v_msg.id from public.messages
     where workspace_id = v_conv.workspace_id and platform_message_id = p_message ->> 'id' and direction = 'outbound';
    return v_msg.id;
  end if;
  for v_part in select * from jsonb_array_elements(p_parts) loop
    v_no := v_no + 1;
    insert into public.message_parts (workspace_id, property_id, message_id, part_no, body, provider_message_id,
      send_error, delivery_status)
    values (v_msg.workspace_id, v_msg.property_id, v_msg.id, v_no, coalesce(v_part ->> 'text', ''),
      nullif(v_part ->> 'providerMessageId', ''), left(v_part ->> 'error', 500),
      case when nullif(v_part ->> 'providerMessageId', '') is null then 'failed' else 'queued' end);
    if nullif(v_part ->> 'providerMessageId', '') is not null then v_sent := v_sent + 1; end if;
  end loop;
  perform private.record_change(v_msg.workspace_id, v_msg.property_id, 'system', null,
    'message.sent', 'message', v_msg.id, null, null,
    jsonb_build_object('channel', v_msg.channel, 'conversation_id', v_conv.id, 'purpose', v_msg.purpose,
      'parts', v_no, 'parts_accepted', v_sent));
  return v_msg.id;
end;
$$;

create function private.agent_record_delivery(
  p_endpoint_id uuid, p_provider_message_id text, p_status text, p_error_code text, p_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.channel_endpoints := private.agent_endpoint(p_endpoint_id);
  v_part public.message_parts;
begin
  update public.message_parts p
     set delivery_status = p_status, delivery_error_code = left(p_error_code, 64), delivery_updated_at = coalesce(p_at, now())
    from public.messages m, public.conversations c
   where p.provider_message_id = p_provider_message_id
     and m.id = p.message_id and c.id = m.conversation_id and c.endpoint_id = v_endpoint.id
     and (p.delivery_updated_at is null or p.delivery_updated_at <= coalesce(p_at, now()))
  returning p.* into v_part;
  if v_part.id is null then
    return false;
  end if;
  perform private.record_change(v_part.workspace_id, v_part.property_id, 'system', null,
    'message.delivery_updated', 'message', v_part.message_id, null, null,
    jsonb_build_object('part_no', v_part.part_no, 'status', p_status));
  return true;
exception when check_violation then
  perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'status'));
  return false;
end;
$$;

create function private.agent_consent_history(p_endpoint_id uuid, p_address text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.channel_endpoints := private.agent_endpoint(p_endpoint_id);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('phone', e.contact_address, 'status', e.status, 'method', e.method,
      'sourceMessageId', e.source_message_id, 'at', e.occurred_at) order by e.occurred_at, e.seq)
      from public.sms_consent_events e
     where e.endpoint_id = v_endpoint.id and e.contact_address = p_address), '[]'::jsonb);
end;
$$;

create function private.agent_append_consent(
  p_endpoint_id uuid, p_address text, p_status text, p_method text, p_source_message_id text, p_at timestamptz)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.channel_endpoints := private.agent_endpoint(p_endpoint_id);
  v_id uuid;
  v_state text; v_constraint text; v_column text;
begin
  begin
    insert into public.sms_consent_events (workspace_id, property_id, endpoint_id, contact_address, status, method,
      source_message_id, occurred_at)
    values (v_endpoint.workspace_id, v_endpoint.property_id, v_endpoint.id, p_address, p_status, p_method,
      p_source_message_id, coalesce(p_at, now()))
    returning id into v_id;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_endpoint.workspace_id, v_endpoint.property_id, 'system', null,
    'consent.recorded', 'sms_consent_event', v_id, null, null,
    jsonb_build_object('status', p_status, 'method', p_method));
  return v_id;
end;
$$;

create function private.agent_flag_for_review(
  p_endpoint_id uuid, p_address text, p_reason text, p_provider_message_id text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.channel_endpoints := private.agent_endpoint(p_endpoint_id);
  v_id uuid;
  v_state text; v_constraint text; v_column text;
begin
  begin
    insert into public.review_flags (workspace_id, property_id, endpoint_id, contact_address, reason, provider_message_id)
    values (v_endpoint.workspace_id, v_endpoint.property_id, v_endpoint.id, p_address, left(btrim(p_reason), 500), p_provider_message_id)
    returning id into v_id;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_endpoint.workspace_id, v_endpoint.property_id, 'system', null,
    'review.flagged', 'review_flag', v_id, 1, null, '{}'::jsonb);
  return v_id;
end;
$$;

------------------------------------------------------------------------------
-- Conversation state
------------------------------------------------------------------------------
create function private.agent_load_conversation(p_endpoint_id uuid, p_address text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint public.channel_endpoints := private.agent_endpoint(p_endpoint_id);
  v_conv public.conversations := private.agent_open_conversation(v_endpoint, p_address);
begin
  return jsonb_build_object('id', v_conv.id, 'version', v_conv.version, 'agent_state', v_conv.agent_state,
    'last_responder', v_conv.last_responder);
end;
$$;

create function private.agent_save_conversation(
  p_conversation_id uuid, p_expected_version integer, p_agent_state jsonb, p_last_responder text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.conversations;
  v_current integer;
  v_state text; v_constraint text; v_column text;
begin
  perform private.require_agent_operation();
  perform private.require_expected_version(p_expected_version);
  begin
    update public.conversations
       set agent_state = p_agent_state, last_responder = p_last_responder
     where id = p_conversation_id and version = p_expected_version and status = 'open'
    returning * into v_row;
  exception when check_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  if v_row.id is null then
    select version into v_current from public.conversations where id = p_conversation_id;
    if v_current is null then
      perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'conversation'));
    end if;
    perform private.raise_version_conflict('conversation', p_conversation_id, v_current);
  end if;
  perform private.agent_property(v_row.property_id);
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
    'conversation.updated', 'conversation', v_row.id, v_row.version, null,
    jsonb_build_object('last_responder', v_row.last_responder));
  return v_row.version;
end;
$$;

------------------------------------------------------------------------------
-- Tenancies, lease versions and lease rules
------------------------------------------------------------------------------
create function private.agent_record_lease_version(
  p_property_id uuid, p_tenancy_label text, p_title text, p_sha256 text,
  p_object_key text default null, p_media_type text default null, p_byte_size bigint default null)
returns public.lease_versions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_tenancy public.tenancies;
  v_row public.lease_versions;
  v_prev public.lease_versions;
  v_state text; v_constraint text; v_column text;
begin
  select * into v_row from public.lease_versions where property_id = p_property_id and source_sha256 = p_sha256;
  if found then
    return v_row;
  end if;
  begin
    select * into v_tenancy from public.tenancies
     where property_id = p_property_id and label = p_tenancy_label and status <> 'ended'
     order by created_at desc limit 1 for update;
    if v_tenancy.id is null then
      insert into public.tenancies (workspace_id, property_id, label)
      values (v_property.workspace_id, p_property_id, p_tenancy_label)
      returning * into v_tenancy;
      perform private.record_change(v_tenancy.workspace_id, p_property_id, 'system', null,
        'tenancy.created', 'tenancy', v_tenancy.id, v_tenancy.version, null, '{}'::jsonb);
    end if;
    for v_prev in
      update public.lease_versions set status = 'superseded'
       where tenancy_id = v_tenancy.id and status <> 'superseded' returning *
    loop
      perform private.record_change(v_prev.workspace_id, p_property_id, 'system', null,
        'lease_version.superseded', 'lease_version', v_prev.id, v_prev.version, null, '{}'::jsonb);
    end loop;
    insert into public.lease_versions (workspace_id, property_id, tenancy_id, version_no, title, source_sha256,
      source_object_key, source_media_type, source_byte_size)
    values (v_property.workspace_id, p_property_id, v_tenancy.id,
      coalesce((select max(version_no) from public.lease_versions where tenancy_id = v_tenancy.id), 0) + 1,
      p_title, p_sha256, p_object_key, p_media_type, p_byte_size)
    returning * into v_row;
  exception when check_violation or unique_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_row.workspace_id, p_property_id, 'system', null,
    'lease_version.recorded', 'lease_version', v_row.id, v_row.version, null,
    jsonb_build_object('version_no', v_row.version_no, 'tenancy_id', v_row.tenancy_id));
  return v_row;
end;
$$;

-- The live lease version of a property (the newest one not superseded).
create function private.agent_current_lease(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return (select to_jsonb(l) from public.lease_versions l
           where l.property_id = p_property_id and l.status <> 'superseded'
           order by l.created_at desc limit 1);
end;
$$;

-- p_rules: leaseRulesV1.rules. Returns the new rule set id.
create function private.agent_save_lease_rules(
  p_lease_version_id uuid, p_extracted_by jsonb, p_extracted_at timestamptz, p_rules jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease public.lease_versions;
  v_set public.lease_rule_sets;
  v_rule jsonb;
  v_status text;
  v_state text; v_constraint text; v_column text;
begin
  perform private.require_agent_operation();
  select * into v_lease from public.lease_versions where id = p_lease_version_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_version'));
  end if;
  perform private.agent_property(v_lease.property_id);
  if jsonb_typeof(p_rules) <> 'array' or jsonb_array_length(p_rules) > 500 then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'rules'));
  end if;
  begin
    insert into public.lease_rule_sets (workspace_id, property_id, lease_version_id, extractor_id, extractor_version, model, extracted_at)
    values (v_lease.workspace_id, v_lease.property_id, v_lease.id, p_extracted_by ->> 'agentId',
      p_extracted_by ->> 'agentVersion', p_extracted_by ->> 'model', p_extracted_at)
    returning * into v_set;
    for v_rule in select * from jsonb_array_elements(p_rules) loop
      v_status := coalesce(v_rule ->> 'verificationStatus', 'proposed');
      insert into public.lease_rules (workspace_id, property_id, rule_set_id, rule_key, topic, clause, effect,
        statement, evidence, verification_status, reviewed_at, reviewed_by_label)
      values (v_set.workspace_id, v_set.property_id, v_set.id, v_rule ->> 'id', v_rule ->> 'topic', v_rule ->> 'clause',
        v_rule ->> 'effect', v_rule ->> 'statement', v_rule -> 'evidence', v_status,
        case when v_status = 'proposed' then null else now() end,
        case when v_status = 'proposed' then null else 'carried over' end);
    end loop;
  exception when check_violation or unique_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_set.workspace_id, v_set.property_id, 'system', null,
    'lease_rules.extracted', 'lease_rule_set', v_set.id, null, null,
    jsonb_build_object('lease_version_id', v_lease.id, 'rules', jsonb_array_length(p_rules)));
  return v_set.id;
end;
$$;

-- leaseRulesV1 for the live lease's newest rule set, or null.
create function private.agent_lease_rules(p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease public.lease_versions;
  v_set public.lease_rule_sets;
begin
  perform private.agent_property(p_property_id);
  select * into v_lease from public.lease_versions
   where property_id = p_property_id and status <> 'superseded' order by created_at desc limit 1;
  if v_lease.id is null then return null; end if;
  select * into v_set from public.lease_rule_sets
   where lease_version_id = v_lease.id order by extracted_at desc, created_at desc limit 1;
  if v_set.id is null then return null; end if;
  return jsonb_build_object(
    'schemaVersion', 1,
    'propertyId', p_property_id,
    'ruleSetId', v_set.id,
    'leaseVersion', jsonb_build_object('id', v_lease.id, 'title', v_lease.title, 'sourceSha256', v_lease.source_sha256,
      'verificationStatus', case when v_lease.status = 'verified' then 'verified' else 'proposed' end),
    'extractedBy', jsonb_build_object('agentId', v_set.extractor_id, 'agentVersion', v_set.extractor_version, 'model', v_set.model),
    'extractedAt', to_char(v_set.extracted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'rules', coalesce((select jsonb_agg(jsonb_build_object('id', r.rule_key, 'topic', r.topic, 'clause', r.clause,
        'effect', r.effect, 'statement', r.statement, 'evidence', r.evidence, 'verificationStatus', r.verification_status)
        order by (substring(r.rule_key from 2))::integer)
      from public.lease_rules r where r.rule_set_id = v_set.id), '[]'::jsonb));
end;
$$;

-- The owner's verdict on rules of one rule set. All or nothing: an unknown
-- rule key changes nothing (422).
create function private.agent_review_lease_rules(
  p_rule_set_id uuid, p_rule_keys text[], p_status text, p_reviewer_label text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_set public.lease_rule_sets;
  v_unknown text[];
  v_row public.lease_rules;
  v_count integer := 0;
begin
  perform private.require_agent_operation();
  select * into v_set from public.lease_rule_sets where id = p_rule_set_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'lease_rule_set'));
  end if;
  perform private.agent_property(v_set.property_id);
  if p_status not in ('proposed', 'verified', 'rejected') then
    perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'verification_status'));
  end if;
  select array_agg(k) into v_unknown from unnest(p_rule_keys) k
   where not exists (select 1 from public.lease_rules r where r.rule_set_id = p_rule_set_id and r.rule_key = k);
  if v_unknown is not null then
    perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'rule_key'));
  end if;
  for v_row in
    update public.lease_rules
       set verification_status = p_status,
           reviewed_at = case when p_status = 'proposed' then null else now() end,
           reviewed_by_label = case when p_status = 'proposed' then null else left(btrim(coalesce(p_reviewer_label, 'owner')), 80) end
     where rule_set_id = p_rule_set_id and rule_key = any (p_rule_keys) and verification_status <> p_status
    returning *
  loop
    v_count := v_count + 1;
    perform private.record_change(v_row.workspace_id, v_row.property_id, 'system', null,
      'lease_rule.reviewed', 'lease_rule', v_row.id, v_row.version, null,
      jsonb_build_object('status', p_status));
  end loop;
  return v_count;
end;
$$;

------------------------------------------------------------------------------
-- Legal cases
------------------------------------------------------------------------------
-- p_event: one LegalCaseEvent ({type, at, caseId, ...}). The case row is
-- kept as the events' projection, with the same rules as the TypeScript
-- fold() in src/intelligence/legal/case-store.ts.
create function private.agent_append_legal_event(p_property_id uuid, p_event jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_type text := p_event ->> 'type';
  v_case_id uuid := (p_event ->> 'caseId')::uuid;
  v_at timestamptz := (p_event ->> 'at')::timestamptz;
  v_case public.legal_cases;
  v_cats text[];
  v_id uuid;
  v_state text; v_constraint text; v_column text;
begin
  begin
    if v_type = 'opened' then
      if (p_event ->> 'propertyId')::uuid is distinct from p_property_id then
        perform private.raise_error(422, 'invalid_reference', jsonb_build_object('field', 'propertyId'));
      end if;
      insert into public.legal_cases (id, workspace_id, property_id, contact_address, categories, sensitive, opened_at)
      values (v_case_id, v_property.workspace_id, p_property_id, p_event ->> 'tenantContact',
        coalesce((select array_agg(x) from jsonb_array_elements_text(p_event -> 'categories') x), '{}'),
        coalesce((p_event ->> 'sensitive')::boolean, false), v_at)
      returning * into v_case;
    else
      select * into v_case from public.legal_cases where id = v_case_id and property_id = p_property_id for update;
      if v_case.id is null then
        perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'legal_case'));
      end if;
      if v_type = 'tenant_message' then
        v_cats := coalesce((select array_agg(x) from jsonb_array_elements_text(p_event -> 'categories') x), '{}');
        update public.legal_cases
           set categories = (select coalesce(array_agg(distinct c), '{}') from unnest(categories || v_cats) c),
               sensitive = sensitive or 'accommodation' = any (v_cats)
         where id = v_case.id returning * into v_case;
      elsif v_type = 'owner_alert' and (p_event ->> 'sent')::boolean and p_event ->> 'recipient' = 'owner'
            and v_case.owner_alerted_at is null then
        update public.legal_cases set owner_alerted_at = v_at where id = v_case.id returning * into v_case;
      elsif v_type = 'owner_acknowledged' and v_case.status = 'open' then
        update public.legal_cases set status = 'acknowledged', owner_acknowledged_at = v_at
         where id = v_case.id returning * into v_case;
      elsif v_type = 'closed' and v_case.status <> 'closed' then
        update public.legal_cases set status = 'closed', closed_at = v_at where id = v_case.id returning * into v_case;
      end if;
    end if;
    insert into public.legal_case_events (workspace_id, property_id, case_id, event_type, payload, occurred_at)
    values (v_case.workspace_id, p_property_id, v_case.id, v_type, p_event, v_at)
    returning id into v_id;
  exception when check_violation or unique_violation or not_null_violation or invalid_text_representation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_case.workspace_id, p_property_id, 'system', null,
    'legal_case.' || v_type, 'legal_case', v_case.id, v_case.version, null,
    jsonb_build_object('status', v_case.status, 'sensitive', v_case.sensitive));
  return v_id;
end;
$$;

-- Every event of the matching cases, in order. Filters: one case, one
-- outside address, or only cases that are not closed.
create function private.agent_legal_events(
  p_property_id uuid, p_case_id uuid default null, p_contact text default null, p_open_only boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return coalesce((
    select jsonb_agg(e.payload order by e.seq)
      from public.legal_case_events e
      join public.legal_cases c on c.id = e.case_id
     where c.property_id = p_property_id
       and (p_case_id is null or c.id = p_case_id)
       and (p_contact is null or c.contact_address = p_contact)
       and (not p_open_only or c.status <> 'closed')), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- Safety incidents
------------------------------------------------------------------------------
-- Saves the SafetyDesk's incident. New tenant texts and alert-log entries
-- (beyond what is already stored) become append-only events. A new incident
-- takes p_expected_version null; an existing one needs its current version.
create function private.agent_save_safety_incident(
  p_property_id uuid, p_incident jsonb, p_expected_version integer default null, p_conversation_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_id uuid := (p_incident ->> 'id')::uuid;
  v_row public.safety_incidents;
  v_old_status text;
  v_texts integer;
  v_alerts integer;
  v_x jsonb;
  v_i integer;
  v_state text; v_constraint text; v_column text;
begin
  begin
    if p_expected_version is null then
      insert into public.safety_incidents (id, workspace_id, property_id, conversation_id, contact_address, kinds, signals,
        status, opened_at, last_tenant_text_at, acknowledged_at, closed_at, owner_realerted, backup_alerted, rounds,
        last_round_at, dispatched)
      values (v_id, v_property.workspace_id, p_property_id, p_conversation_id, p_incident ->> 'tenant',
        coalesce((select array_agg(x) from jsonb_array_elements_text(p_incident -> 'kinds') x), '{}'),
        coalesce((select array_agg(x) from jsonb_array_elements_text(p_incident -> 'signals') x), '{}'),
        p_incident ->> 'status', (p_incident ->> 'openedAt')::timestamptz, (p_incident ->> 'lastTenantTextAt')::timestamptz,
        (p_incident ->> 'acknowledgedAt')::timestamptz, (p_incident ->> 'closedAt')::timestamptz,
        coalesce((p_incident ->> 'ownerRealerted')::boolean, false), coalesce((p_incident ->> 'backupAlerted')::boolean, false),
        coalesce((p_incident ->> 'rounds')::integer, 0), (p_incident ->> 'lastRoundAt')::timestamptz,
        coalesce((p_incident ->> 'dispatched')::boolean, false))
      returning * into v_row;
      v_old_status := null;
      insert into public.safety_incident_events (workspace_id, property_id, incident_id, event_type, payload, occurred_at)
      values (v_row.workspace_id, p_property_id, v_row.id, 'opened',
        jsonb_build_object('kinds', to_jsonb(v_row.kinds), 'signals', to_jsonb(v_row.signals)), v_row.opened_at);
    else
      select status into v_old_status from public.safety_incidents where id = v_id and property_id = p_property_id;
      if v_old_status is null then
        perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'safety_incident'));
      end if;
      update public.safety_incidents
         set kinds = coalesce((select array_agg(x) from jsonb_array_elements_text(p_incident -> 'kinds') x), '{}'),
             signals = coalesce((select array_agg(x) from jsonb_array_elements_text(p_incident -> 'signals') x), '{}'),
             status = p_incident ->> 'status',
             last_tenant_text_at = (p_incident ->> 'lastTenantTextAt')::timestamptz,
             acknowledged_at = (p_incident ->> 'acknowledgedAt')::timestamptz,
             closed_at = (p_incident ->> 'closedAt')::timestamptz,
             owner_realerted = coalesce((p_incident ->> 'ownerRealerted')::boolean, false),
             backup_alerted = coalesce((p_incident ->> 'backupAlerted')::boolean, false),
             rounds = coalesce((p_incident ->> 'rounds')::integer, 0),
             last_round_at = (p_incident ->> 'lastRoundAt')::timestamptz,
             dispatched = coalesce((p_incident ->> 'dispatched')::boolean, false)
       where id = v_id and property_id = p_property_id and version = p_expected_version
      returning * into v_row;
      if v_row.id is null then
        perform private.raise_version_conflict('safety_incident', v_id,
          (select version from public.safety_incidents where id = v_id));
      end if;
    end if;

    select count(*) filter (where event_type = 'tenant_text'), count(*) filter (where event_type in ('alert', 'dispatch'))
      into v_texts, v_alerts
      from public.safety_incident_events where incident_id = v_row.id;
    v_i := 0;
    for v_x in select * from jsonb_array_elements(coalesce(p_incident -> 'texts', '[]'::jsonb)) loop
      v_i := v_i + 1;
      if v_i > v_texts then
        insert into public.safety_incident_events (workspace_id, property_id, incident_id, event_type, payload, occurred_at)
        values (v_row.workspace_id, p_property_id, v_row.id, 'tenant_text', jsonb_build_object('text', v_x #>> '{}'),
          v_row.last_tenant_text_at);
      end if;
    end loop;
    v_i := 0;
    for v_x in select * from jsonb_array_elements(coalesce(p_incident -> 'log', '[]'::jsonb)) loop
      v_i := v_i + 1;
      if v_i > v_alerts then
        insert into public.safety_incident_events (workspace_id, property_id, incident_id, event_type, payload, occurred_at)
        values (v_row.workspace_id, p_property_id, v_row.id,
          case when v_x #>> '{alert,event}' = 'dispatch' then 'dispatch' else 'alert' end,
          v_x, coalesce((v_x ->> 'at')::timestamptz, now()));
      end if;
    end loop;
    if v_old_status is distinct from v_row.status and v_row.status in ('acknowledged', 'closed') then
      insert into public.safety_incident_events (workspace_id, property_id, incident_id, event_type, payload, occurred_at)
      values (v_row.workspace_id, p_property_id, v_row.id, v_row.status, '{}'::jsonb,
        coalesce(case v_row.status when 'closed' then v_row.closed_at else v_row.acknowledged_at end, now()));
    end if;
  exception when check_violation or unique_violation or not_null_violation or invalid_text_representation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  perform private.record_change(v_row.workspace_id, p_property_id, 'system', null,
    case when v_old_status is null then 'safety_incident.opened' else 'safety_incident.updated' end,
    'safety_incident', v_row.id, v_row.version, null,
    jsonb_build_object('status', v_row.status, 'kinds', to_jsonb(v_row.kinds), 'rounds', v_row.rounds,
      'dispatched', v_row.dispatched));
  return v_row.version;
end;
$$;

-- Incidents with their texts and alert log rebuilt from the events.
create function private.agent_safety_incidents(
  p_property_id uuid, p_contact text default null, p_incident_id uuid default null, p_not_closed boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.agent_property(p_property_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id, 'tenant', i.contact_address, 'kinds', to_jsonb(i.kinds), 'signals', to_jsonb(i.signals),
      'status', i.status, 'openedAt', i.opened_at, 'lastTenantTextAt', i.last_tenant_text_at,
      'acknowledgedAt', i.acknowledged_at, 'closedAt', i.closed_at, 'ownerRealerted', i.owner_realerted,
      'backupAlerted', i.backup_alerted, 'rounds', i.rounds, 'lastRoundAt', i.last_round_at, 'dispatched', i.dispatched,
      'version', i.version,
      'texts', coalesce((select jsonb_agg(e.payload -> 'text' order by e.seq) from public.safety_incident_events e
                          where e.incident_id = i.id and e.event_type = 'tenant_text'), '[]'::jsonb),
      'log', coalesce((select jsonb_agg(e.payload order by e.seq) from public.safety_incident_events e
                        where e.incident_id = i.id and e.event_type in ('alert', 'dispatch')), '[]'::jsonb))
      order by i.opened_at)
      from public.safety_incidents i
     where i.property_id = p_property_id
       and (p_contact is null or i.contact_address = p_contact)
       and (p_incident_id is null or i.id = p_incident_id)
       and (not p_not_closed or i.status <> 'closed')), '[]'::jsonb);
end;
$$;

------------------------------------------------------------------------------
-- Maintenance requests
------------------------------------------------------------------------------
-- p_request: MaintenanceIntake. The conversation state (saved with an
-- expected version) is the source of the intake; this row is its
-- queryable record, written after each change.
create function private.agent_save_maintenance_request(
  p_property_id uuid, p_contact text, p_request jsonb, p_conversation_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property public.properties := private.agent_property(p_property_id);
  v_row public.maintenance_requests;
  v_new boolean;
  v_details jsonb := p_request - array['requestId', 'status', 'version', 'openedAt', 'updatedAt', 'loggedAt',
    'language', 'summary', 'category', 'urgency', 'spaceIds', 'assetIds'];
  v_state text; v_constraint text; v_column text;
begin
  v_new := not exists (select 1 from public.maintenance_requests where id = (p_request ->> 'requestId')::uuid);
  begin
    insert into public.maintenance_requests (id, workspace_id, property_id, conversation_id, contact_address, status,
      proposal_version, category, urgency, summary, language, space_ids, asset_ids, details, opened_at, logged_at)
    values ((p_request ->> 'requestId')::uuid, v_property.workspace_id, p_property_id, p_conversation_id, p_contact,
      p_request ->> 'status', coalesce((p_request ->> 'version')::integer, 0), p_request ->> 'category',
      p_request ->> 'urgency', coalesce(p_request ->> 'summary', ''), coalesce(p_request ->> 'language', 'en'),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_request -> 'spaceIds') x), '{}'),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_request -> 'assetIds') x), '{}'),
      v_details, (p_request ->> 'openedAt')::timestamptz, (p_request ->> 'loggedAt')::timestamptz)
    on conflict (id) do update set
      status = excluded.status, proposal_version = excluded.proposal_version, category = excluded.category,
      urgency = excluded.urgency, summary = excluded.summary, language = excluded.language,
      space_ids = excluded.space_ids, asset_ids = excluded.asset_ids, details = excluded.details,
      logged_at = excluded.logged_at
      where public.maintenance_requests.property_id = p_property_id
    returning * into v_row;
  exception when check_violation or not_null_violation or invalid_text_representation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.agent_constraint_error(v_state, v_constraint, v_column);
  end;
  if v_row.id is null then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_request'));
  end if;
  perform private.record_change(v_row.workspace_id, p_property_id, 'system', null,
    case when v_new then 'maintenance_request.opened' else 'maintenance_request.updated' end,
    'maintenance_request', v_row.id, v_row.version, null,
    jsonb_build_object('status', v_row.status, 'urgency', v_row.urgency, 'category', v_row.category));
  return v_row.version;
end;
$$;

create function private.agent_record_maintenance_proposal(
  p_property_id uuid, p_request_id uuid, p_proposal_version integer, p_proposal jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.maintenance_requests;
  v_id uuid;
begin
  perform private.agent_property(p_property_id);
  select * into v_req from public.maintenance_requests where id = p_request_id and property_id = p_property_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'maintenance_request'));
  end if;
  insert into public.maintenance_proposals (workspace_id, property_id, request_id, proposal_version, proposal)
  values (v_req.workspace_id, p_property_id, v_req.id, p_proposal_version, p_proposal)
  on conflict (request_id, proposal_version) do nothing
  returning id into v_id;
  if v_id is null then
    return false;
  end if;
  perform private.record_change(v_req.workspace_id, p_property_id, 'system', null,
    'maintenance.proposed', 'maintenance_request', v_req.id, v_req.version, null,
    jsonb_build_object('proposal_version', p_proposal_version, 'urgency', v_req.urgency));
  return true;
exception when check_violation then
  perform private.raise_error(422, 'invalid_field', jsonb_build_object('field', 'proposal'));
  return false;
end;
$$;

------------------------------------------------------------------------------
-- Ownership, privileges and public wrappers
------------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.require_agent_operation()',
    'private.agent_property(uuid)',
    'private.agent_endpoint(uuid)',
    'private.agent_constraint_error(text, text, text)',
    'private.agent_open_conversation(public.channel_endpoints, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to property_os_command_owner', f);
  end loop;
end
$$;

grant create on schema private to property_os_command_owner;
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.agent_register_endpoint(uuid, text, text, text, text)',
    'private.agent_resolve_endpoint(text, text, text)',
    'private.agent_set_contact(uuid, text, text, text, text)',
    'private.agent_retire_contact(uuid, text, text)',
    'private.agent_set_safety_policy(uuid, jsonb)',
    'private.agent_property_context(uuid)',
    'private.agent_mark_inbound_seen(uuid, text)',
    'private.agent_record_inbound(uuid, jsonb, jsonb)',
    'private.agent_record_outbound(uuid, jsonb, jsonb)',
    'private.agent_record_delivery(uuid, text, text, text, timestamptz)',
    'private.agent_consent_history(uuid, text)',
    'private.agent_append_consent(uuid, text, text, text, text, timestamptz)',
    'private.agent_flag_for_review(uuid, text, text, text)',
    'private.agent_load_conversation(uuid, text)',
    'private.agent_save_conversation(uuid, integer, jsonb, text)',
    'private.agent_record_lease_version(uuid, text, text, text, text, text, bigint)',
    'private.agent_current_lease(uuid)',
    'private.agent_save_lease_rules(uuid, jsonb, timestamptz, jsonb)',
    'private.agent_lease_rules(uuid)',
    'private.agent_review_lease_rules(uuid, text[], text, text)',
    'private.agent_append_legal_event(uuid, jsonb)',
    'private.agent_legal_events(uuid, uuid, text, boolean)',
    'private.agent_save_safety_incident(uuid, jsonb, integer, uuid)',
    'private.agent_safety_incidents(uuid, text, uuid, boolean)',
    'private.agent_save_maintenance_request(uuid, text, jsonb, uuid)',
    'private.agent_record_maintenance_proposal(uuid, uuid, integer, jsonb)'
  ] loop
    execute format('alter function %s owner to property_os_command_owner', f);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;
revoke create on schema private from property_os_command_owner;

-- The command owner needs to call the shared helpers from inside commands.
grant execute on function private.require_expected_version(integer) to property_os_command_owner;
grant execute on function private.raise_version_conflict(text, uuid, integer) to property_os_command_owner;

-- Public wrappers: SECURITY INVOKER, executable by service_role only.
create function public.agent_register_endpoint(p_property_id uuid, p_provider text, p_channel text, p_address text, p_label text default null)
returns public.channel_endpoints language sql security invoker set search_path = ''
as $$ select * from private.agent_register_endpoint(p_property_id, p_provider, p_channel, p_address, p_label) $$;
create function public.agent_resolve_endpoint(p_provider text, p_channel text, p_address text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_resolve_endpoint(p_provider, p_channel, p_address) $$;
create function public.agent_set_contact(p_property_id uuid, p_channel text, p_address text, p_role text, p_label text default null)
returns public.channel_contacts language sql security invoker set search_path = ''
as $$ select * from private.agent_set_contact(p_property_id, p_channel, p_address, p_role, p_label) $$;
create function public.agent_retire_contact(p_property_id uuid, p_channel text, p_role text)
returns integer language sql security invoker set search_path = ''
as $$ select private.agent_retire_contact(p_property_id, p_channel, p_role) $$;
create function public.agent_set_safety_policy(p_property_id uuid, p_policy jsonb)
returns public.property_agent_settings language sql security invoker set search_path = ''
as $$ select * from private.agent_set_safety_policy(p_property_id, p_policy) $$;
create function public.agent_property_context(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_property_context(p_property_id) $$;
create function public.agent_mark_inbound_seen(p_endpoint_id uuid, p_provider_message_id text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.agent_mark_inbound_seen(p_endpoint_id, p_provider_message_id) $$;
create function public.agent_record_inbound(p_endpoint_id uuid, p_message jsonb, p_raw jsonb default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_record_inbound(p_endpoint_id, p_message, p_raw) $$;
create function public.agent_record_outbound(p_endpoint_id uuid, p_message jsonb, p_parts jsonb)
returns uuid language sql security invoker set search_path = ''
as $$ select private.agent_record_outbound(p_endpoint_id, p_message, p_parts) $$;
create function public.agent_record_delivery(p_endpoint_id uuid, p_provider_message_id text, p_status text, p_error_code text, p_at timestamptz)
returns boolean language sql security invoker set search_path = ''
as $$ select private.agent_record_delivery(p_endpoint_id, p_provider_message_id, p_status, p_error_code, p_at) $$;
create function public.agent_consent_history(p_endpoint_id uuid, p_address text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_consent_history(p_endpoint_id, p_address) $$;
create function public.agent_append_consent(p_endpoint_id uuid, p_address text, p_status text, p_method text, p_source_message_id text, p_at timestamptz)
returns uuid language sql security invoker set search_path = ''
as $$ select private.agent_append_consent(p_endpoint_id, p_address, p_status, p_method, p_source_message_id, p_at) $$;
create function public.agent_flag_for_review(p_endpoint_id uuid, p_address text, p_reason text, p_provider_message_id text default null)
returns uuid language sql security invoker set search_path = ''
as $$ select private.agent_flag_for_review(p_endpoint_id, p_address, p_reason, p_provider_message_id) $$;
create function public.agent_load_conversation(p_endpoint_id uuid, p_address text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_load_conversation(p_endpoint_id, p_address) $$;
create function public.agent_save_conversation(p_conversation_id uuid, p_expected_version integer, p_agent_state jsonb, p_last_responder text)
returns integer language sql security invoker set search_path = ''
as $$ select private.agent_save_conversation(p_conversation_id, p_expected_version, p_agent_state, p_last_responder) $$;
create function public.agent_record_lease_version(p_property_id uuid, p_tenancy_label text, p_title text, p_sha256 text, p_object_key text default null, p_media_type text default null, p_byte_size bigint default null)
returns public.lease_versions language sql security invoker set search_path = ''
as $$ select * from private.agent_record_lease_version(p_property_id, p_tenancy_label, p_title, p_sha256, p_object_key, p_media_type, p_byte_size) $$;
create function public.agent_current_lease(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_current_lease(p_property_id) $$;
create function public.agent_save_lease_rules(p_lease_version_id uuid, p_extracted_by jsonb, p_extracted_at timestamptz, p_rules jsonb)
returns uuid language sql security invoker set search_path = ''
as $$ select private.agent_save_lease_rules(p_lease_version_id, p_extracted_by, p_extracted_at, p_rules) $$;
create function public.agent_lease_rules(p_property_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_lease_rules(p_property_id) $$;
create function public.agent_review_lease_rules(p_rule_set_id uuid, p_rule_keys text[], p_status text, p_reviewer_label text)
returns integer language sql security invoker set search_path = ''
as $$ select private.agent_review_lease_rules(p_rule_set_id, p_rule_keys, p_status, p_reviewer_label) $$;
create function public.agent_append_legal_event(p_property_id uuid, p_event jsonb)
returns uuid language sql security invoker set search_path = ''
as $$ select private.agent_append_legal_event(p_property_id, p_event) $$;
create function public.agent_legal_events(p_property_id uuid, p_case_id uuid default null, p_contact text default null, p_open_only boolean default false)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_legal_events(p_property_id, p_case_id, p_contact, p_open_only) $$;
create function public.agent_save_safety_incident(p_property_id uuid, p_incident jsonb, p_expected_version integer default null, p_conversation_id uuid default null)
returns integer language sql security invoker set search_path = ''
as $$ select private.agent_save_safety_incident(p_property_id, p_incident, p_expected_version, p_conversation_id) $$;
create function public.agent_safety_incidents(p_property_id uuid, p_contact text default null, p_incident_id uuid default null, p_not_closed boolean default true)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.agent_safety_incidents(p_property_id, p_contact, p_incident_id, p_not_closed) $$;
create function public.agent_save_maintenance_request(p_property_id uuid, p_contact text, p_request jsonb, p_conversation_id uuid default null)
returns integer language sql security invoker set search_path = ''
as $$ select private.agent_save_maintenance_request(p_property_id, p_contact, p_request, p_conversation_id) $$;
create function public.agent_record_maintenance_proposal(p_property_id uuid, p_request_id uuid, p_proposal_version integer, p_proposal jsonb)
returns boolean language sql security invoker set search_path = ''
as $$ select private.agent_record_maintenance_proposal(p_property_id, p_request_id, p_proposal_version, p_proposal) $$;

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'agent\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- admin_create_property: lets the agent setup script (secret key) create a
-- property in a founder_test workspace, which has no signed-in member yet.
-- Same rules as create_property: learning-only, version 1 authority with no
-- permitted actions. Returns the existing active property with that label
-- instead of a duplicate.
------------------------------------------------------------------------------
create function private.admin_create_property(
  p_workspace_id uuid, p_label text, p_jurisdiction_code text, p_timezone text, p_currency text)
returns public.properties
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.properties;
  v_authority public.authority_versions;
  v_state text; v_constraint text; v_column text;
begin
  perform private.require_admin_operation();
  if not exists (select 1 from public.workspaces where id = p_workspace_id and status = 'active') then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'workspace'));
  end if;
  select * into v_row from public.properties
   where workspace_id = p_workspace_id and label = p_label and status = 'active'
   order by created_at limit 1;
  if found then
    return v_row;
  end if;
  if not private.is_iana_timezone(p_timezone) then
    perform private.raise_error(422, 'invalid_timezone', jsonb_build_object('field', 'timezone'));
  end if;
  begin
    insert into public.properties (workspace_id, label, jurisdiction_code, timezone, currency)
    values (p_workspace_id, p_label, p_jurisdiction_code, p_timezone, p_currency)
    returning * into v_row;
  exception when check_violation or unique_violation or foreign_key_violation or not_null_violation then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_column = column_name;
    perform private.raise_constraint_error(v_state, v_constraint, v_column);
  end;
  insert into public.authority_versions (workspace_id, property_id, version_no, mode, effective_from)
  values (v_row.workspace_id, v_row.id, 1, 'learning_only', (now() at time zone v_row.timezone)::date)
  returning * into v_authority;
  perform private.record_change(v_row.workspace_id, v_row.id, 'admin_operation', null,
    'property.created', 'property', v_row.id, v_row.version, null,
    jsonb_build_object('jurisdiction_code', v_row.jurisdiction_code, 'currency', v_row.currency,
      'timezone', v_row.timezone, 'usage_mode', v_row.usage_mode, 'management_mode', v_row.management_mode));
  perform private.record_change(v_row.workspace_id, v_row.id, 'admin_operation', null,
    'authority.recorded', 'authority_version', v_authority.id, v_authority.version_no, null,
    jsonb_build_object('mode', v_authority.mode, 'version_no', v_authority.version_no,
      'verification_status', v_authority.verification_status));
  return v_row;
end;
$$;
grant create on schema private to property_os_command_owner;
alter function private.admin_create_property(uuid, text, text, text, text) owner to property_os_command_owner;
revoke create on schema private from property_os_command_owner;
revoke all on function private.admin_create_property(uuid, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function private.admin_create_property(uuid, text, text, text, text) to service_role;
grant execute on function private.raise_constraint_error(text, text, text) to property_os_command_owner;

create function public.admin_create_property(p_workspace_id uuid, p_label text, p_jurisdiction_code text, p_timezone text, p_currency text)
returns public.properties language sql security invoker set search_path = ''
as $$ select * from private.admin_create_property(p_workspace_id, p_label, p_jurisdiction_code, p_timezone, p_currency) $$;
revoke all on function public.admin_create_property(uuid, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_create_property(uuid, text, text, text, text) to service_role;

------------------------------------------------------------------------------
-- Readiness probe: must live in the newest migration (see
-- 20261203044859 and scripts/check-schema-marker.ts). Contract bumped for
-- the agent records.
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-03.m1-agents')
$$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
