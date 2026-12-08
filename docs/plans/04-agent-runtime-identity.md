# Plan 4: Separate, limited database access for agents

**Ledger:** release blocker 1 in `docs/platform/consolidation.md` §6 ("Narrower machine identity"). **Risk:** high (security). **Blocks:** any hosted agent runtime, live channels, and staff acting through messages (plans 2 and 3).

## Goal

The agents stop using the Supabase secret key. Each agent process (SMS line, lease worker, dispatcher) gets its own identity that can call only the `agent_*` commands it needs, only for the workspace and properties it serves, and only for a short time. A leaked agent credential must not reach other workspaces, storage outside its prefix, or admin commands.

## Current state on main

- `src/integrations/supabase/agent-db.ts` builds the agent client from `SUPABASE_SECRET_KEY`, so every agent connects as `service_role`.
- `service_role` has BYPASSRLS. It has no table grants, so it reaches data only through about 57 `agent_*` and the `admin_*` RPCs. But (consolidation §5):
  - the `agent_*` commands derive scope from the row, not from the caller, so **one key reaches every workspace**;
  - `admin_grant_membership` lets the same key make anyone an owner anywhere;
  - it can read, write and delete every object in every bucket, and call the GoTrue admin API.
- Release restriction in force: the agent runtime runs only on a founder's machine against a local or synthetic database. `src/lib/env.ts` refuses the secret key in the web app.
- `require_agent_operation()` checks only that the caller is `service_role` or the database owner.

## Design

1. **A NOLOGIN role `agent_runtime`.** Grant it EXECUTE on the `agent_*` wrappers only. Revoke those from `service_role` once every caller has moved. Keep `admin_*` on a separate `platform_admin` path used only by `scripts/admin.ts`.
2. **Short-lived tokens.** A small minting script (`scripts/agent-token.ts`), run by a founder, signs a JWT with the project's JWT secret, `role = agent_runtime`, and claims:
   - `ws`: the workspace id;
   - `props`: the property ids it may serve (or `*` for all properties in that workspace);
   - `agent`: which runtime (`sms_line`, `lease_worker`, `dispatcher`);
   - `exp`: at most 24 hours; the runtime refreshes it from the founder's machine, or later from a secrets manager.
   With Supabase's asymmetric JWT signing keys, use a dedicated signing key for agents so it can be rotated alone.
3. **Bound scope in the database.** `require_agent_operation()` returns the bound scope from `auth.jwt()`. Every `agent_*` command compares it with the row's `workspace_id` and `property_id` and raises `403 agent_scope_mismatch` otherwise. Commands that take only an id (for example `agent_find_dispatch`) look the row up first, then compare.
4. **Per-agent command lists.** A table `private.agent_command_grants (agent text, command text)` lists what each runtime may call: the lease worker gets the extraction and lease commands only; the SMS line gets conversation, maintenance, safety and legal commands; the dispatcher gets outbound actions and dispatch. `require_agent_operation(command)` checks it.
5. **Storage.** Policies for `agent_runtime` on `maintenance-photos` and `property-documents` limited to the `ws/<workspace_id>/` prefix from the token, and to the operations each runtime needs (the lease worker reads documents only).
6. **Client change.** `agent-db.ts` takes `AGENT_TOKEN` and the publishable key instead of the secret key, and refuses to start with `SUPABASE_SECRET_KEY` set. The env check in `src/lib/env.ts` gains the same rule for agent scripts.
7. **Migration path.** Step 1 adds the role, grants and scope checks while still allowing `service_role` (so local setups keep working). Step 2 moves every script. Step 3 revokes `service_role` from `agent_*` in a later migration.

## Schema and migration changes

- `2026120901xxxx_agent_runtime_role.sql`: create `agent_runtime` (NOLOGIN), grants, `private.agent_command_grants`, new `require_agent_operation(command)`, scope checks added to each `agent_*` function (new function bodies, since released files cannot change), storage policies. Readiness version bump.
- A later `..._revoke_service_role_agent.sql` once every caller has moved.

## Tests

- pgTAP: for every `agent_*` command, a token for workspace A cannot touch a row in workspace B (generated from the function list, so a new command without a check fails the suite); a lease worker token cannot call SMS commands; `admin_*` is not executable by `agent_runtime`; an expired token is refused.
- Security tests against the Data API: storage reads and writes outside the prefix are refused; GoTrue admin is unreachable with an agent token.
- Upgrade check: M1 to latest and consolidated to latest still produce the same schema.
- The maintenance eval and lease worker run end to end with a minted token.

## Open questions

1. Who mints tokens in a hosted setup? Proposal for the pilot: a founder runs `scripts/agent-token.ts` and stores the token as a secret in the runtime's host; later, a tiny token service.
2. Does the agent runtime ever need to work across workspaces (one SMS number for several owners)? The plan assumes one token per workspace; a shared number would need the router to pick the token per message.
3. Hosting for the agent runtime once allowed (Fly.io, Railway, a VM in the EU for GDPR), which also affects TRI-001.

## Overlap with Sol's PR #21

Sol's TRI-012 (staff access, messaging first through the agent with per-sender permissions) depends on this: per-sender permissions only mean something once the agent itself is bounded. Sol's `CLAUDE.md` says founder approval is needed for hosted migrations, so step 3 waits for both founders.
