# Agent data in Supabase

Liam (3 December 2026): "All data should be stored and pulled from supabase." The SMS agents keep nothing in memory or in local files any more. Everything they store or read goes through Supabase.

Source of truth: [`20261203220000_agent_records.sql`](../../supabase/migrations/20261203220000_agent_records.sql) (tables) and [`20261203220100_agent_commands.sql`](../../supabase/migrations/20261203220100_agent_commands.sql) (commands). Both follow the M0/M1 conventions in [database.md](../platform/database.md).

## What is stored where

| Data | Before | Table(s) | Written by |
|---|---|---|---|
| Inbound and outbound texts | memory | `messages` (append-only), `message_parts` (each SMS segment, provider id, delivery status), `private.message_raw_payloads` (raw webhook, members can't read) | `SupabaseSmsStore` |
| Webhook retry guard | memory | `private.inbound_receipts` | `SupabaseSmsStore` |
| SMS consent | memory | `sms_consent_events` (append-only; latest event wins) | `SupabaseSmsStore` |
| Things to look at | memory | `review_flags` | `SupabaseSmsStore` |
| Conversation state (recent turns, which agent has the thread, open repair, open legal case) | memory | `conversations.agent_state`, saved with an expected version | `SupabaseConversationStore` |
| Safety incidents | memory | `safety_incidents`, `safety_incident_events` (every tenant text and alert attempt, append-only) | `SupabaseSafetyIncidentStore` |
| Legal and accommodation cases | `local-data/legal-cases.jsonl` | `legal_case_events` (append-only, the record) and `legal_cases` (projection, protected activity) | `SupabaseLegalCaseStore` |
| Maintenance requests | memory | `maintenance_requests`, `maintenance_proposals` (each `maintenanceProposalV1` revision) | `SupabaseMaintenanceRecords` |
| Maintenance contacts (tradies, vendors) | none | `maintenance_contacts`, `maintenance_contact_methods`, `maintenance_contact_services` ([maintenance-contacts.md](maintenance-contacts.md)) | `SupabaseMaintenanceContacts` |
| The lease | `local-data/*.pdf` | an M3 document in the private `property-documents` bucket; `tenancies` and `lease_versions` cite it (`source_document_id`) | a member uploads it in the web app; `npm run lease:worker` verifies and reads it |
| Lease rules and the owner's verdicts | `local-data/lease-rules.json` | `lease_rule_sets`, `lease_rules` | `npm run lease:worker` (or `lease:extract` to re-run), `npm run lease:rules` |
| Property context | fixture file | M1 tables (`properties`, `spaces`, `assets`, ...) | read via `agent_property_context` |
| Test line number | env | `channel_endpoints` | `npm run agents:setup` |
| Owner and backup numbers | env | `channel_contacts` (role owner / backup) | `npm run agents:setup` |
| Urgent safety tradie | env | `maintenance_contacts` (category safety, urgency emergency) | `npm run contacts:maintenance` |
| Safety escalation policy | code default | `property_agent_settings.safety_policy` | `npm run agents:setup` |

Workspace members can read all of these through RLS (their own workspace only). Nobody writes them directly.

## How the agents get in

The agents run as a server process, not as a signed-in member, so they use the Supabase secret key (`SUPABASE_SECRET_KEY` in `.env.sms`, never in Vercel). Like Sol's named admin operations, the secret key has no table privileges: it can only call the `agent_*` commands. Each command

- is a `public` SECURITY INVOKER wrapper over a `private` SECURITY DEFINER implementation owned by `property_os_command_owner`;
- refuses anyone but `service_role` or the database owner (403 `agent_operation_required`);
- finds the workspace and property from the database (endpoint, conversation, case), never from the caller;
- writes `audit_events`, `domain_events` and the outbox in the same transaction, with references only (no message text);
- answers 404 for anything missing and 409 for a stale version.

Code: [`agent-db.ts`](../../src/integrations/supabase/agent-db.ts) (client and `call()`), [`supabase-store.ts`](../../src/integrations/sms/supabase-store.ts), [`supabase-stores.ts`](../../src/intelligence/supabase-stores.ts), [`supabase-case-store.ts`](../../src/intelligence/legal/supabase-case-store.ts), [`supabase-incident-store.ts`](../../src/intelligence/safety/supabase-incident-store.ts), [`lease-storage.ts`](../../src/intelligence/lease-storage.ts). The in-memory stores remain for unit tests only.

Concurrency: the responder handles one text per sender at a time, and the conversation and incident saves carry the version they were loaded at, so two webhook deliveries can't silently overwrite each other.

## Real data

Not allowed. The `founder_test` classification proposed on 3 December 2026 is **not approved** for shared staging, and the consolidation migration withdrew it: every workspace is synthetic or de-identified, and live channels are disabled in code (`LIVE_CHANNELS_RELEASED` in `src/integrations/policy.ts`). See [../platform/consolidation.md](../platform/consolidation.md) §6.

## Commands

```sh
npm run agents:setup          # once: workspace, property, number, alert contacts, safety policy
npm run lease:worker          # verifies uploaded lease documents and extracts terms, rules and sections
npm run lease:extract         # re-runs rule extraction on the stored lease document
npm run lease:rules           # review rules; verify / reject / reset
npm run legal:cases           # open cases; show / ack / close
npm run sms:test-line         # the test line (refuses live settings in this build)
npm run agents:try            # dry run: reads from Supabase, writes nothing
```

## Not done yet

- Owner-facing commands (members verifying rules or closing cases from the web app) are not here; the lease upload thread adds lease terms and owner commands on top of these tables.
- A maintenance request dropped from the conversation after 24 hours idle stays `collecting` in `maintenance_requests`; marking it `expired` comes with the case pipeline.
- The maintenance eval (`npm run agents:eval:maintenance`) still uses the synthetic fixture property, on purpose.
- Tenancy participants, space rights and occupancy (rest of M2), and documents and evidence (M3).
