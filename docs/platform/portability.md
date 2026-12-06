# Portable property format: export and import dry run

Module: `src/modules/records/portability/`. Routes:

- `GET /api/v1/workspaces/:wid/properties/:pid/export`
- `POST /api/v1/workspaces/:wid/property-imports/dry-run`

CLI: `npm run property:dry-run -- <file.json>`. Tests: `tests/unit/portability/` and the last test in `tests/e2e/collaboration.spec.ts`.

## Why

Local records, such as the founder's local co-living property, must survive schema changes and consolidation without anyone editing that local database. The portable file is a versioned, database-independent copy of a property's recorded structure. A later import recreates it through the normal commands, with new IDs.

## Format v1 (`property-os.portable-property`, `formatVersion: 1`)

| Included | Excluded (by design) |
|---|---|
| Property identity and settings: label, address, jurisdiction, time zone, currency, management mode | Users, memberships, roles, display names of members |
| Space tree, with parents, kinds, access class, status and order | Credentials, keys, tokens, environment details |
| Assets, with placement, condition, dates and status | Workspace IDs, record versions, created/updated by, timestamps of rows |
| Parties linked to the property and their dated roles | Audit and event history; authority versions (a person re-records authority in the target) |
| Provenance: export time, source schema version, declared data classification | Tenancies, documents, money (added as their own format versions once those tables exist) |

**References** are stable and opaque, derived from source IDs (`space:<id>`), so re-exporting the same record gives the same ref. They are never used as IDs in the target. The exporter validates its own output against the schema, and only workspaces declared `synthetic` or `deidentified` can be exported.

## Export (read-only)

The export uses the same RLS-scoped reads as the app: only an active member of the workspace can export, and outsiders get 404. It writes nothing. Archived spaces and retired assets are included, so the importer can decide.

## Import dry run (writes nothing)

`planPropertyImport` / the dry-run route:

1. checks the format and version, then validates every field (unknown keys are rejected, so a file carrying `memberships` fails);
2. checks references: unique refs, known parents, spaces, parties;
3. checks the database's structural rules: no cycles, depth ≤ 12, no active space under an archived one, no active asset in an archived space, unique active sibling labels;
4. looks for likely duplicates in the target workspace: same address or name (warning), and parties with the same name and kind (info; the owner may map them with `reuseParties`);
5. returns the ordered M1 commands an import would run:
   - `create_property`;
   - parties (`create_party` / `reuse_party`);
   - `link_property_party`;
   - `create_space` parents-first;
   - `create_asset`;
   - then `set_asset_status` and `archive_space` children-first;
6. returns the `ref → new ID` map, counts and the issues found.

Archived records can be skipped (`includeArchived: false`); their contents are skipped with them.

**Applying a plan is not built.** It will run the planned commands in one reviewed step, using idempotency keys derived from the refs, after consolidation.

## Preserving the founder's local records (instructions)

Run these on the machine that holds the local database. Nothing below changes that database.

1. Start the app as usual (`npm run build && npm start`) and sign in.
2. Open `http://localhost:3000/api/v1/workspaces/<workspace-id>/properties/<property-id>/export` in the same browser. The IDs are in the property's URL.
3. Save the JSON **outside the repository**, for example `~/property-os-exports/`. The repository is public, and an export may hold addresses and names.
4. Check the file offline:

   ```bash
   npm run property:dry-run -- ~/property-os-exports/<file>.json
   ```

5. Re-export after any significant change. Files are versioned by `formatVersion` and `sourceSchemaVersion`.

The local workspace is declared `synthetic` or `deidentified`. Keeping real tenant information out of it remains an operating rule ([security-gates.md](security-gates.md)).
