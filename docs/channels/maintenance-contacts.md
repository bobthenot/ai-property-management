# Maintenance contacts

The owner's own tradies and vendors: who they are, how to reach them, how they prefer to be contacted, and which maintenance requests they handle. Stored in Supabase (Liam, 3 December 2026: all data in Supabase). The maintenance agent uses it to decide who to contact for a request.

Migration: [`20261203233000_maintenance_contacts.sql`](../../supabase/migrations/20261203233000_maintenance_contacts.sql) (the readiness probe moved to the next migration, [`20261204000000_maintenance_dispatch.sql`](../../supabase/migrations/20261204000000_maintenance_dispatch.sql)). Tests: [`07_maintenance_contacts.test.sql`](../../supabase/tests/database/07_maintenance_contacts.test.sql).

## What is stored

| Table | One row per | Holds |
| --- | --- | --- |
| `parties` (M1, unchanged) | person or company | name, person or organization |
| `maintenance_contacts` | contact (one per party) | notes, status (`active`, `paused`, `archived`), whether they cover every property |
| `maintenance_contact_methods` | way to reach them | `phone_call`, `sms` or `email`; the number or address; **rank** (1 = how they prefer to be contacted); when it works (`any_time`, `business_hours`, `after_hours`); a label |
| `maintenance_contact_services` | thing they handle | request **category**, which **urgencies** they take, their **priority** for it (1 = first call), notes |
| `property_parties` (M1), role `contractor` | contact and property | which properties they cover, unless they cover all of them |

Categories and urgencies are exactly the ones the SMS maintenance sub-agent puts on a request (`CATEGORIES` and `URGENCIES` in [`intake.ts`](../../src/intelligence/maintenance/intake.ts)): `appliance`, `plumbing`, `electrical`, `heating_cooling`, `structure`, `pest`, `safety`, `other`, and `routine`, `urgent`, `emergency`. A unit test keeps the two lists the same, so a request maps to contacts with no translation.

Business hours are Monday to Friday, 08:00 to 18:00, in the property's own time zone.

## How the maintenance agent uses it

One call:

```ts
const who = await new SupabaseMaintenanceContacts(db).forRequest({ propertyId, category: "plumbing", urgency: "emergency" });
```

It returns the contacts who cover that property and handle that category at that urgency, already in the order to try them (the owner's priority, then name). Each has `contactNow`: their most preferred method that fits the time of day at the property, or `null` if none does. `methods` still lists every way to reach them, for fallbacks. Paused and archived contacts are never returned.

An empty list means nobody on file handles it: the agent escalates to the owner.

## Adding contacts

For now contacts are added from a JSON file with the CLI (no owner screen yet). The file holds real phone numbers, so keep it in `local-data/` (ignored by git).

```jsonc
// local-data/maintenance-contacts.json
[
  {
    "name": "Example Plumbing Co",
    "kind": "organization",              // or "person"
    "propertyIds": ["this"],             // "this" = the agents' property; or "allProperties": true
    "notes": "Ask for the duty plumber.",
    "methods": [                          // in order of preference: the first is how they prefer to be contacted
      { "method": "sms", "address": "+12135550100", "label": "Duty mobile" },
      { "method": "email", "address": "jobs@example.com", "availability": "business_hours" },
      { "method": "phone_call", "address": "+12135550101", "availability": "after_hours" }
    ],
    "services": [
      { "category": "plumbing" },                                              // all urgencies, priority 1
      { "category": "heating_cooling", "urgencies": ["routine", "urgent"], "priority": 2 }
    ]
  }
]
```

```bash
npm run contacts:maintenance -- import                  # add or update (by name); safe to run again
npm run contacts:maintenance -- list                    # everyone on file
npm run contacts:maintenance -- find plumbing emergency # who the agent would contact, in order
npm run contacts:maintenance -- coverage                # every category and urgency; GAP where nobody is on file
```

Importing again updates each contact by name: methods, services and property links that are no longer in the file are retired or ended (kept for the record, not deleted). To stop offering someone, set `"status": "paused"` or `"archived"`.

## Rules

- Writes only through `agent_save_maintenance_contact` (service key). Reads by the agents through `agent_maintenance_contacts` and `agent_maintenance_contacts_for`. Signed-in members of the workspace can read the tables (RLS); nobody else can.
- Every save writes the audit trail, a domain event and the outbox in the same transaction. Audit metadata has ids, counts, method kinds and categories only: no names, numbers or addresses.
- Contact details are personal data. The M1 contract deferred contact details on `parties`; they live in `maintenance_contact_methods` instead, and never go into fixtures, seeds, logs or git.

## Not yet

- An owner screen to add and edit contacts (member commands with roles and idempotency, like the M1 record commands).
- Licences and insurance (`CONTRACTOR_CREDENTIAL` in [architecture.md](../architecture.md)).
- The safety agent's `urgent_tradie` contact (in `channel_contacts`) is separate; it could later be read from here (`safety`, `emergency`).
- The maintenance agent architecture itself: dispatch, waiting for a reply, trying the next contact, owner approvals.
