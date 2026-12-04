# Handoff for the channel workstream (SMS, email, voicemail)

> **Phase 2 (3 December 2026):** contractor dispatch now goes through `outbound_actions`. `agent_open_dispatch` refuses `sent`; the dispatcher proposes an action, and `npm run actions:execute` (or the SMS line's `executeApproved`) sends it once the owner approves. Paid model clients must be built with `governedLlm`. See [phase-2.md](phase-2.md).

**For Liam, 3 December 2026.** This is what now exists on `foundation/connected-platform`, what your adapters can build against today, and what has to change before anything connects for real. Nothing on your branches was modified.

## The canonical model in one paragraph

A **workspace** is an access boundary. Its members are founders and, later, owners with roles `owner`, `admin`, `editor` or `viewer`. A workspace holds **properties**, each with a fixed jurisdiction, currency and IANA time zone. Each property has append-only **authority versions**; today they all say "learning only, no permitted actions". A property owns a tree of **spaces** (bedroom, bathroom inside a bedroom, shared kitchen…) and **assets** placed in spaces. **Parties** are workspace-level people or organisations, linked to a property by a dated role (landlord, agency, contractor…). A party is never automatically a user or an authority.

Every row carries `workspace_id`, and property-owned rows also carry `property_id`, enforced with composite foreign keys. Tenancies, rights to spaces, occupancy (M2), documents and evidence (M3), and cases (M5) come next. Read [database.md](database.md) for details.

## Identifiers you will see

- Workspace, property, space, asset, party and membership IDs are UUIDs. They are stable and independent of addresses, phone numbers or provider IDs.
- Every record you may update has a `version`. Edits send `expectedVersion`; a stale version returns **409** with `current_version`.
- Every response carries a correlation ID. Pass a `correlationId` through your events, and an `Idempotency-Key` header on creates.

## Contracts (versioned, in `src/integrations/contracts/` and `src/workflows/events.ts`)

| Contract | File | Use |
|---|---|---|
| Provider envelope v1 | `inbound-envelope.ts` | What an adapter emits after verifying a webhook: provider, account, channel, provider message ID, `receivedAt`, **opaque** evidence refs (raw, body, media), **opaque** sender and recipient handle refs, signature result, redactions, correlation ID. No message text and no raw phone numbers or addresses. |
| Dedupe key | `inboundIdempotencyKey()` | `inbound:<provider>:<account>:<messageId>`, so webhook retries are idempotent |
| Quarantine rule | `mayProceed()` | Invalid signatures never proceed; the fake provider is accepted only locally or in CI |
| Identity resolution | `identity-resolution.ts` | The **platform** binds workspace, property, party, tenancy (from M2), spaces and authority. A handle alone is never sufficient; ambiguity is quarantined. The only resolver today quarantines everything. |
| Maintenance proposal v1 | `maintenance-proposal.ts` | Typed proposal from an agent or adapter: summary, category, reported spaces and assets, deterministic safety signals, evidence refs. `responsibility` must be `not_assessed`. It is not a case, a dispatch or a charge. |
| Delivery event v1 | `delivery-event.ts` | Provider delivery status for an outbound intent. "Delivered" never resolves a repair; "unknown" is reconciled before any retry. |
| Domain event envelope v1 | `src/workflows/events.ts` | What the outbox carries. `EMITTED_EVENT_TYPES` are live today (`space.created`, `asset.moved`, …); `RESERVED_EVENT_TYPES` are names for later milestones. |
| Property context v1 | `GET /api/v1/workspaces/:wid/properties/:pid/context` | Read-only, scoped projection: property, current authority, space tree, assets and active relationships. Capabilities that don't exist yet are declared under `unavailable`, never simulated. |

## Fixtures you can use now

In `tests/fixtures/integrations/`; every value is fictional:

- an SMS about the shared-kitchen fridge;
- an owner-forwarded email;
- maintenance proposals for the shared kitchen and for a private bathroom inside Bedroom A;
- an `unknown` delivery event;
- a `space.created` domain event;
- a full property-context response.

`tests/unit/integration-contracts.test.ts` validates them, so a contract change that breaks a fixture fails CI.

To develop independently: build your adapter so it outputs `providerEnvelopeV1` and consumes the context v1 shape, and use `fakeInboundEnvelope()` from `src/integrations/fake/fake-channel.ts` in tests. You need neither this database nor its credentials.

## What must change in the SMS test line before it connects

From the reconciliation notes and PR #4 as it stands:

1. **Storage.** `InMemorySmsStore` and per-number history stay test-only. Inbound events are persisted with the envelope and outbox in one transaction before acknowledgement. The `inbound.*` tables and an authenticated server identity for adapters are not built yet (see below).
2. **Identity.** Replace phone-number lookups with the resolver contract. Never pick a workspace or property from the number alone.
3. **Content.** The envelope carries references. Move bodies and media to private evidence storage (M3) and emit refs. Keep your redaction step, and report what was redacted in `redactions`.
4. **Model calls.** Move the direct `@anthropic-ai/sdk` call behind the gateway interface in `src/intelligence/gateway.ts`. Agents return typed proposals (for example `maintenanceProposalV1`), never actions.
5. **Outbound.** All sends go through a central executor with approvals (ADR-0004). In this release `requireOutboundAdapter()` throws for every action kind, and the `integrations.channels` outbox consumer cannot be enabled (database constraint).
6. **Jurisdiction.** No default emergency number. It comes from the property's jurisdiction configuration and fails closed if missing.
7. **Consent and suppression.** Scope them by channel, sender/account, recipient, purpose and workspace, as in the reconciliation doc.

## Integrating PR #4 after PR #8 merges (tested 3 December)

**What was tested.** In a scratch worktree I merged the **complete** PR #4 branch (`claude/project-thread-kli2h2` at `b5ddd67`) into an **intermediate** PR #8 commit, `cb4f259`. That commit was later followed by documentation updates, the readiness-marker move, and the `VERCEL_ENV` requirement for staging, none of which touches the five conflicting files' resolution. **Liam must re-run the combined checks (step 8) against the final `main` after integration**; the results below are evidence about `cb4f259`, not a guarantee for later commits. Liam's branch itself was not modified. Exactly five files conflicted, all add/add or content conflicts: `package.json`, `package-lock.json`, `tsconfig.json`, `.env.example` and `.gitignore`. No source, test or CI file collided.

**Results on the merged tree, after the steps below:**

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run lint` | clean, after one one-line change (step 5) |
| `npm test` | 119/119: the platform's 41 plus all 78 SMS tests, including `test-line-responder` |
| `npm run test:prototype` | 7/7 |
| `npx supabase test db` | 141/141 |
| `npm run test:security` | 27/27 |
| `npm run build` and `npm run build:preview` | succeed |
| `npm run test:preview` and `npm run test:e2e` | 6/6 and 7/7 |

**Steps for Liam (after PR #8 is on `main`):**

1. Update the branch: `git fetch origin && git checkout claude/project-thread-kli2h2 && git merge origin/main`.
2. **`package.json`**: take `main`'s version, then add your two items. Do not merge the two files line by line.
   - `"dependencies": { "@anthropic-ai/sdk": "1.16.0", … }`
   - `"scripts": { "sms:dev": "tsx --env-file=.env.sms src/app/sms-dev-server.ts", … }`

   Keep `main`'s `"test": "vitest run --project unit"`: the unit project already includes `tests/unit/sms`. Keep `"engines": { "node": "22.x" }`, which satisfies your `>=22`.
3. **`package-lock.json`**: do not hand-merge. Run `git checkout --theirs package-lock.json` (or delete it), then `npm install`, and commit the regenerated lockfile. The tested result adds only `@anthropic-ai/sdk` and its dependencies (+142 lines).
4. **`tsconfig.json`** and **`.gitignore`**: take `main`'s versions. They already include `!.env.example` and type-check your `.js`-suffixed imports under `moduleResolution: bundler`.
5. **Lint**: in `src/app/sms-dev-server.ts`, change `console.log(` to `console.info(` in `log()`. The platform allows only `info`, `warn` and `error`. Better still, move the dev server to `scripts/sms-dev-server.ts`: `src/app/` is the Next.js router directory and the file is not a route.
6. **`.env.example`**: keep `main`'s file and append your section under a heading such as `Channel sandbox (PR #4): local SMS test line only. Never set these in Vercel or staging.` Use a **separate env file** (`.env.sms`, already git-ignored by `.env.*`) for Telnyx and Anthropic keys. Next.js loads `.env` and `.env.local` into the web server, so keys placed there would sit in the local web runtime's environment. Remove the `EMERGENCY_NUMBER=911` default: per the reconciliation notes, it must come from the property's jurisdiction and fail closed when missing.
7. **CI**: your `ci.yml` (`npm ci`, `typecheck`, `test`) passes on the merged tree and can stay, or you can drop it, since `application.yml` runs the same steps and more.
8. Run `npm run check`, `npm run db:reset && npm run db:test`, `npm run test:security` and `npm run build` before pushing.

None of this connects the SMS line to the platform. That still needs the contract work listed above.

## Not available yet

- Live endpoints for `POST /api/v1/inbound-events`, `POST …/maintenance-proposals` and `POST …/delivery-events`. The contract says to commit schemas and fixtures first, not unauthenticated live endpoints.
- A named server identity for adapters. Today the API authenticates founders' browser sessions only. An adapter identity (scoped key or service account with its own role and policies) needs its own decision and review.
- Tenancies, occupancy and rights (M2); documents and evidence (M3); cases, impact and expenses (M5).
- Any live sending, telephony, dispatch or charging. These are blocked in code and in the database.
