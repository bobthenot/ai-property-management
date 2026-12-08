-- =============================================================================
-- Landlord follow-ups (audit 8 December 2026, finding H3). Forward-only.
--
-- When a texting agent tells a tenant "the landlord will follow up", the
-- runtime now records a review flag (agent_flag_for_review, unchanged) so the
-- owner sees it in the Inbox. This migration lets a member mark the item done:
-- until now nothing could close a review flag, so the Inbox could only grow.
-- =============================================================================

grant create on schema private to property_os_command_owner;

create function private.cmd_resolve_review_flag(p_flag_id uuid, p_expected_version integer, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_user();
  v_row public.review_flags;
begin
  select * into v_row from public.review_flags where id = p_flag_id;
  if not found then
    perform private.raise_error(404, 'not_found', jsonb_build_object('entity', 'review_flag'));
  end if;
  -- Membership first, so non-members learn nothing and lock nothing.
  perform private.authorize_property(v_row.property_id, 'editor', false);
  select * into v_row from public.review_flags where id = p_flag_id for update;
  if v_row.version <> p_expected_version then
    perform private.raise_version_conflict('review_flag', v_row.id, v_row.version);
  end if;
  if v_row.status = 'resolved' then
    return to_jsonb(v_row);
  end if;
  update public.review_flags
     set status = 'resolved', resolved_at = now(), updated_by = v_actor
   where id = p_flag_id
  returning * into v_row;
  perform private.record_change(v_row.workspace_id, v_row.property_id, 'user', v_actor,
    'review.resolved', 'review_flag', v_row.id, v_row.version, p_correlation_id, '{}'::jsonb);
  return to_jsonb(v_row);
end;
$$;

alter function private.cmd_resolve_review_flag(uuid, integer, uuid) owner to property_os_command_owner;
revoke all on function private.cmd_resolve_review_flag(uuid, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function private.cmd_resolve_review_flag(uuid, integer, uuid) to authenticated;

revoke create on schema private from property_os_command_owner;

create function public.resolve_review_flag(p_flag_id uuid, p_expected_version integer, p_correlation_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.cmd_resolve_review_flag(p_flag_id, p_expected_version, p_correlation_id) $$;
revoke all on function public.resolve_review_flag(uuid, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function public.resolve_review_flag(uuid, integer, uuid) to authenticated;

------------------------------------------------------------------------------
-- Schema contract version
------------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select jsonb_build_object('status', 'ok', 'schema_version', '2026-12-10.landlord-follow-ups') $$;
revoke all on function public.platform_readiness() from public, anon, authenticated, service_role;
grant execute on function public.platform_readiness() to anon, authenticated;
