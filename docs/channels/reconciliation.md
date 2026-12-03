# Channel PR reconciliation — 2 December 2026

Reviewed against main `f859f551` and PR heads #3 `57215add`, #4 `b5ddd678`, #5 `fc1ba56b`, #6 `a2a3d9f`. Proposed integration disposition; no approvals or merge implied.

| PR | Disposition | Dependencies / before production |
|---|---|---|
| [#3](https://github.com/bobthenot/ai-property-management/pull/3) | Agree build-in-sandbox distinction; keep proposed until both founders sign. | Reconcile ADR-0002/0005, plan/product release language. Per-intent metrics and mandatory escalation; no 95% launch requirement. |
| [#4](https://github.com/bobthenot/ai-property-management/pull/4) | Preserve tested Telnyx adapter, fake provider, consent, signatures, formatting, tests; merge only as explicit sandbox after review. | InMemorySmsStore and per-number history are test only; replace with durable scoped storage/outbox and model gateway; enforce verified property/authority and country-specific configuration, no default 911 for NSW. |
| [#5](https://github.com/bobthenot/ai-property-management/pull/5) | Keep voicemail/transcription plan; no independent reasoning or dispatch. | Shared incident coordinator, consent/recording review, jurisdiction configuration, live-phone drill, provider spike. Low-confidence transcripts escalate. Live voice separately uses upstream LiveKit if approved. |
| [#6](https://github.com/bobthenot/ai-property-management/pull/6) | Keep email plan; owner-forwarded document capture can support F2 first. | Signed webhook, durable dedup, attachment quarantine, thread and identity resolver, common executor. No tenant outbound before C. |

## Shared contract and corrections

Provider envelope: channel, provider/account ID, provider message ID, timestamp, raw evidence reference, sender/recipient handles, body/media references, signature result. Verify signature and persist the event plus durable outbox before acknowledging success; dedupe transactionally by provider/account/message ID. The resolver (not the adapter/model) binds workspace, property, party, tenancy, conversation and authority version. Unknown/ambiguous routing is quarantined for review. Inbound safety runs on all relevant content including opt-outs and low-confidence transcripts, before model processing; preserve exact carrier keyword obligations without letting opt-out discard hazards. Do not automatically send sensitive-data replies from an adapter outside the central policy path except a narrowly reviewed carrier-required protocol response. Consent/suppression scoped to channel, sender/account, recipient, purpose and workspace; global suppression where appropriate. No cross-property lookup by phone number alone. Raw evidence access/retention is restricted. Normalize to domain event; same Intake/Records/Repairs roles serve every channel.

Outbound intent must include workspace/property/authority, recipient, purpose, content hash, idempotency key, approval reference (or reviewed standing mandate), expiry and release flag. Executor rechecks at dispatch; retries must not duplicate side effects. Provider callbacks update delivery, not case completion. No autonomous vendor dispatch. Synthetic/fake providers default; approved isolated founder test numbers only, never real tenants until Checkpoint C. Separate dev configuration from deployment configuration; missing jurisdiction fails closed.

## Sequence

F0 decision review → F1 identity/records → F2 capture/outbox → F3 verified facts → F4 dashboard → F5 shared synthetic maintenance slice. Channel-specific unit tests may run in parallel. Rebase channel PRs after founder-approved shared contracts land; don't duplicate package scaffolding or introduce competing schemas. Existing successful #4 CI confirms only its branch's typecheck/tests, not integration or live delivery.
