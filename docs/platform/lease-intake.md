# Lease intake (M3 first slice)

> **Phase 2 (3 December 2026):** an upload now starts an **intake** and creates a draft tenancy with a proposed lease version only. The owner reviews each term and activates the tenancy; agents read only the operative (activated) version. Local runs use `npm run lease:worker -- --fake`. Extraction finish and fail are bound to the worker's claim. See [phase-2.md](phase-2.md).

An owner uploads a lease in the web app; the platform checks the file, reads its key terms, rules and sections, and the owner confirms or corrects each value beside the passage it came from. Implements the M3 shapes of [infrastructure-contract.md](../infrastructure-contract.md) §2 P0-B and §3 for leases, workflow W1 steps 1-5 ([workflows.md](../workflows.md)), and stages the M6 extraction queue early.

## Flow

1. **Reserve** (`reserve_lease_document`, editor and up): records a `documents` row in `pending_upload` with the declared size and SHA-256. The object key is `<workspace>/<property>/<document>/original`, never the file name. The same bytes already finalised for the property return the existing document (`duplicate: true`).
2. **Upload** straight from the browser to the private `property-documents` bucket with a signed upload URL that the app creates under the member's own session for exactly the reserved key (the storage policy lets only the member who reserved it write that key, for one hour, while pending). The bytes never pass through the app server. No update or delete policy, so no overwrite. Details and retry behaviour: [consolidation.md §4](consolidation.md#4-lease-upload-direct-to-private-storage).
3. **Finalise** (`finalize_lease_document`): the object must exist with the declared size, written by the reserving member within the reservation window. Moves the document to `verifying`, records the tenancy and lease version (M2, `source_document_id`), links them (`document_links`) and queues an `extraction_runs` row.
4. **Verify and read** (`npm run lease:worker`, agent runtime only: it holds the Supabase secret key and the model key, which the web runtime refuses). The worker re-reads the stored bytes and checks size, type and SHA-256 (`agent_verify_document`, `ready` or `rejected`). Then it extracts:
   - **key terms** (`src/intelligence/lease-terms.ts`, one cited pass): tenants, landlord, managing agent, premises, lease type, start and end, rent, rent period, due day, how rent is paid, grace period, late fee, late fee amount, deposit. Values are normalised and checked in code (`normaliseTermValue`, cross-checks such as end after start). A value without a citation, one that fails validation, or two different values make the term `unclear` with no value. Money is integer minor units with the property's currency.
   - **rules** (existing `lease-rules.ts`, 7 passes) into `lease_rule_sets` / `lease_rules`.
   - **sections** (`lease-sections.ts`): the lease split into its own sections, each tagged with up to 4 topics and holding the verbatim cited text, in `lease_sections`.
   Terms become `fact_proposals` (subject: the lease version) linked to immutable `evidence` rows (page or character range, excerpt, source hash, extractor version).
5. **Review** (Facts and review tab, `review_fact_proposal`): Confirm (needs a value and evidence), Correct (a new owner proposal citing the same evidence, then verified), Wrong, or Not in the lease. Each confirmation creates an immutable `verified_facts` revision superseding the previous one, and a `fact_review_events` row. Stale reviews return 409.

Re-reading a lease never changes a verified fact: a matching value is recorded as `agrees`; a different one is `pending` with `expected_current_fact_id`, shown as "New reading differs".

## For agents

- `agent_lease_terms(property)`: the live lease's verified values (`verified`) and the fields still waiting for review. Agents act only on verified values (the late payments intake pre-fill reads these).
- `agent_lease_sections(property, topic)`: only that topic's sections. The SMS lease agent now gets the topic's rules plus the topic's sections (capped at 12,000 characters), never the whole lease, and must cite a rule or section id or it does not answer.

## Gaps before real leases

- No malware scanning: documents carry `scan_status = 'not_scanned'`; the worker's size, type and SHA-256 checks are integrity checks, not a scan. Real document intake is disabled: workspaces are synthetic or de-identified only (`founder_test` is not approved).
- No retention or deletion procedure for documents yet.
- Orphaned objects (an upload that was never finalised, or a rejected file) stay in the bucket, unreadable by members; a cleanup job is still to come.
- Lease rules keep their evidence inline (from PR #16), not in `evidence` rows.
- Tenant names stay proposals; they are not turned into tenancy participants or parties automatically.

## Tests

- `tests/unit/leases/`: term parsing, validation and cross-checks; section parsing; lease agent sees only its topic.
- `tests/security/lease-intake.test.ts`: the full lifecycle through the Data API and Storage with a fake model (viewer denied, no overwrite, outsider cannot read, hash mismatch rejected and never read, dedupe, review decisions, version conflicts, re-extraction does not overwrite).
- `tests/e2e/lease-intake.spec.ts`: upload, read, confirm, correct and confirm-absent in the browser.
