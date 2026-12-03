# Reconciliation notes and deviations

The implementation follows [infrastructure-contract.md](../infrastructure-contract.md), the detailed implementation contract. The master engineering brief fills gaps, and the existing canonical documents stand where neither speaks. Every conflict and choice is listed here so nothing changes silently.

## Conflicts resolved

| Topic | Sources | Resolution |
|---|---|---|
| Staging region | ADR-0011 draft: "staging … in an EU region". Contract and brief: existing Sydney project. | Sydney staging, recorded as ADR-0013 A. EU hosting for real T35 records becomes a question for the privacy review. |
| Schema location | architecture.md §11: `db/`. Contract: `supabase/migrations`. | `supabase/migrations` only (ADR-0013 B). No `db/` directory exists. |
| One rentable unit per property | architecture.md §5 vs the co-living model | Property → space tree; rights, occupancy, impact and responsibility kept separate (ADR-0012, proposed). §5 is updated only after acceptance. |
| Auth | architecture.md §3: passkeys. Contract: email OTP for synthetic staging. | Email OTP for synthetic staging only, as a documented temporary exception (ADR-0013 C). |
| Roles | Contract: owner/editor/viewer. Brief: owner/admin/editor/viewer. | All four (ADR-0013 D). `admin` manages members but cannot touch owners. |
| Column names | Contract: `label`. Brief: `name`. | `label` for properties, spaces and assets (the contract is the detailed authority); the UI says "Name". Parties use `display_name`. |
| Space access classes | Contract: private/shared/service/unassigned. Brief: exclusive/shared/restricted/unassigned. | Superset: `private` (= exclusive), `shared`, `service`, `restricted`, `unassigned`. Descriptive only. |
| Space kinds | Contract: bedroom/bathroom/kitchen/common/other. Brief adds building, floor, living room, hallway, laundry, outdoor, storage. | Superset (`common_area` for "common"). |
| Learning flag | Contract: `learning_only` boolean. Brief: `usage_mode`. | `usage_mode` (`learning_only`, `pilot`, `operational`), with a check constraint allowing only `learning_only` for now. |
| Management mode | Brief lists "learning-only" as a management mode. | Kept separate: `management_mode` is `self_managed`, `agency_managed` or `not_recorded`; learning-only is the usage mode. |
| Storage path | Contract: `workspace_uuid/property_uuid/document_uuid/original`. Brief: `workspaces/{id}/properties/{id}/documents/{id}/original`. | Not implemented (M3). To decide when the documents milestone starts. |
| Branch | Brief: `foundation/connected-platform`. Build session: a designated working branch. | Work is built on top of the existing `foundation/connected-platform` commit (your ADR-0011) and pushed so that branch fast-forwards. |

## Additions beyond the contract (reversible)

- `private.command_idempotency` for create commands (contract §6 requires idempotency keys for retried commands).
- `private.event_consumers` with a database gate on external consumers.
- `property_os_worker` role, reserved for the future outbox drain.
- Code-only sign-in emails: no clickable link for scanners to consume.
- `activity_events` view (security_invoker) for the feed. Labels are read live; the audit trail stores no free text.
- Sibling-label uniqueness and a 12-level depth limit for spaces.

## Not done, by design

- No Prisma or other schema owner, no microservices, no realtime, no worker runtime, no model calls, no storage bucket (M3), no live integration endpoints.
- Nothing changed in Liam's branches or in the prototype. ADRs were not ratified.
