# Digital Property MVP — foundation and discovery

**Proposed reconciliation, 2 December 2026.** Read with ADR-0009 and ADR-0010; these do not become canonical until both founders accept. Existing safety, approval, jurisdiction and release gates remain binding. This milestone precedes full R1: the digital representation must work before autonomous operations. No launch date, pricing, or customer commitment is implied.

## Product: a useful digital property before a workforce

A landlord creates a workspace and property, uploads information they already possess, reviews suggested facts against evidence, and sees a useful, current property record. They can use the platform without configuring agents. Later, agents operate on that same verified record. The early demonstration is not a management service or an autonomous concierge.

Navigation: portfolio → property overview → documents → facts/review → people & tenancy → assets → finances → cases & obligations → activity → settings. The first working slice enables portfolio, overview, documents, fact review and activity; later modules are visibly unavailable, not fictional working features. The property record is a structured domain model, not a 3D model.

| Canonical entity | Contract |
|---|---|
| Workspace / membership | Server-authenticated principal and role; every read/write is scoped. Never infer ownership from a caller's number or supplied workspace ID. |
| Property / authority | Stable ID, workspace, address/label, jurisdiction, timezone, currency, management mode and versioned authority. |
| Party / tenancy / lease | Linked by IDs; effective dates, contact authority, evidence-backed terms. |
| Document | Immutable original, content hash, storage reference, media type, size, source, ingestion state, workspace/property IDs. Duplicate scoped hashes are idempotent. |
| Evidence | Document revision and exact page/region or text locator; immutable provenance. |
| Fact proposal | Typed field/value, source evidence IDs, uncertainty, status and proposer. Consequential fields require explicit review; correction supersedes, never silently overwrites. |
| Timeline / event | Append-only event, actor, time, object references, correlation and idempotency keys. |
| Case / obligation / money / action | Future consumers of verified records; deterministic computations and exact approvals per existing architecture. |
| Capability / configuration | Versioned supported tool, input/output schema, scope, policy, release status and eval references; workspace configuration cannot expand authority. |

Use existing architecture.md §5 as the detailed schema authority until ADR approval. Persist originals privately, never in Git; parsed content is untrusted. For production: quarantined upload, size/type limits, malware scanning, private storage, hashing, extraction jobs, evidence locators, reviewed facts, audit/outbox in the same transaction, backup/restore and deletion. Never treat a model-generated summary as verified evidence. Raw files and transcripts never enter public logs or fixtures.

## Build order and acceptance

| ID | Deliverable | Acceptance |
|---|---|---|
| F0 | Governance and shared contracts | Both founders resolve ADRs; private repo before real data; agree role boundaries; review PRs #3–6. |
| F1 | Shell, auth, workspace, property | Next.js/React + PostgreSQL; passkeys, RLS, cross-workspace negative tests, jurisdiction set before rule evaluation. |
| F2 | Document intake and storage | Upload/forward, original hash, source, scoped dedup, durable jobs; safe failure/retry and export. |
| F3 | Evidence and fact review | Extract from synthetic lease/statement; evidence beside suggested fields; approve/reject, conflict/supersession, immutable timeline. |
| F4 | Useful owner view | Verified facts, missing information, document status, activity, initial read-only questions with citations. |
| F5 | First operational slice | Synthetic maintenance message → normalized event → safety/identity → case → typed proposal → owner review → fake executor; no live sends. |
| F6 | Customer learning | Observe onboarding, measure time/effort, identify real tasks, rank capability gaps; expand only from evidence. |

F6 starts alongside F0, not after F5. The isolated local prototype in `prototype/digital-property` demonstrates F1–F4 UX concepts, not their production acceptance. It uses SQLite and loopback-only synthetic data; it is not the production persistence or authentication architecture.

## Parallel discovery and pilots

NSW remains the commercial market under ADR-0001. A non-NSW founder-controlled residence can be a **learning-only** property for testing layout, document capture and evidence review. Keep it explicitly non-NSW, with local currency/timezone and all jurisdiction-specific rules, legal advice, messages, payments and autonomous actions disabled. Do not assume permission to upload another person's records. Start with synthetic/redacted materials; real documents need ownership/consent, data handling and access controls, privacy review and applicable local advice. No Spanish legal pack is in scope.

For prospective landlords: ask them to walk through a recent real task, show what information they use (redacted), what they delegate, what they check, how often it occurs, and where it fails. Then demo the digital record and ask them to complete a task. Record actual active minutes, number of corrections, missing fields, evidence quality, repeated task frequency, willingness to pay, and a prioritized next problem. Separate interview notes from production records and never publish personal details. Offer no commitment to unbuilt functionality. Prioritize pain × frequency × value × feasibility, with safety as a hard gate. Test whether the free Health Check or the reliable property record is the stronger acquisition hook; do not prematurely optimize for a fixed 95% handled figure.

## Deployment intelligence: prepare, do not overbuild

Standard capabilities first; configuration over bespoke code. A founder-led discovery session produces a structured need, suggested configuration or capability gap. Maintain versioned tool definitions, workflow templates, allowed configuration fields, evaluation cases and immutable deployment revisions. A future internal AI FDE and optional customer Workspace Builder share these primitives with distinct permissions. Landlords can request changes conversationally but never need to engineer their own agents. Unsupported needs go to the engineering backlog; arbitrary customer code, autonomous code deployment and cross-customer learning from private records are out of scope. Company OS stays separate with minimal approved interfaces.
