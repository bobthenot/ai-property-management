# Model gateway (WP-D)

> **Phase 2 (3 December 2026):** every paid model client in the agent runtime is built through `src/intelligence/governed-llm.ts`, which reserves against a durable, row-locked budget before each call and settles afterwards. No budget exists until a founder sets one over a direct database connection: `npm run admin -- model-budget … --local` on their machine. On a hosted project, run this in the Supabase SQL editor; the API secret key is refused:

```sql
-- $5 total, $2 a day, $1 a call:
select private.admin_set_model_budget('default', 5000000, 2000000, 1000000, '<founder name>', true, null);
```

Every change is logged in `private.model_budget_changes`. The database enforces a pilot ceiling of $50 total, $10 a day and $2 a call. Settlement uses the provider's reported usage, including thinking and cache tokens. The gateway now uses the canonical `leaseTermsV1` term schema. Still no paid call has been made. See [phase-2.md](phase-2.md).

Module: `src/intelligence/model-gateway/` (exported as `modelGateway` from `@/intelligence`). Tests: `tests/unit/model-gateway/`. The M1 interface in `src/intelligence/gateway.ts` (`unavailableGateway`) is unchanged.

**Status:** working, tested with the fake provider only. No paid model call was made: there is no authorised budget. No agent entry point was changed.

## What it guarantees

Every model call is an **operation** with:

- a versioned prompt (`promptVersion`);
- a versioned output schema;
- a model tier;
- input and output limits;
- a timeout.

`createModelGateway({ policy, provider, ledger }).run(op, input, scope)` runs this sequence:

1. **Policy.** Preview and staging are disabled for the gateway (the agent runtime's governed client, `governed-llm.ts`, allows local and staging with a database budget). CI uses the fake provider only. Locally, a paid provider runs only with an authorised daily and per-request budget **and** a configured price for the model. Otherwise the result is `unavailable`, never invented output.
2. **Input validation** against the operation's schema; oversized input is rejected before any call.
3. **Minimisation** of untrusted fields: emails, phone numbers, bank accounts and card numbers are removed. Names, addresses, dates and money stay, because extraction needs them. Counts are recorded.
4. **Untrusted input.** Document and message text is fenced in `<untrusted_…>` blocks that cannot be closed from inside, and the system prompt forbids following instructions there. Instruction-like content is recorded as `injectionSignals` for the reviewer.
5. **Budget pre-check.** A worst-case estimate covers all attempts against the remaining daily budget and the per-request limit.
6. **Call** with a timeout and bounded retries (3 attempts, exponential backoff) for transient errors only (timeouts, 408/409/429/5xx). A refusal or permanent error is not retried.
7. **Validation.** The output must be JSON that matches the schema; otherwise it is `rejected: schema_invalid`.
8. **Evidence.** Quoted excerpts must appear in the text the model was shown. Ungrounded lease terms are **downgraded to `unclear`** with no value, so the owner is asked; an ungrounded classification becomes `unclear`.
9. **Cost and provenance.** The result records operation, prompt and schema versions, provider, model, attempts, duration, a SHA-256 of the prompt input, redactions, injection signals, evidence problems, usage (estimated when the provider reports none), cost and scope.

The output is always `status: "unverified_proposal"`. Turning it into a record is the onboarding review's job (an explicit owner decision per term), never the gateway's.

## Operations

| Operation | Version | Output | Used by |
|---|---|---|---|
| `extractLeaseTerms` | `extract-lease-terms@2026-12-03.1`, schema 1 | Terms keyed as in Liam's `leaseTermsV1` (found / unclear / not stated, value, evidence, note); same shape as the onboarding review's `ExtractedTermLike` | Tenancy onboarding (P1) |
| `classifyMessage` | `classify-message@2026-12-03.1`, schema 1 | Topic, optional neutral maintenance summary and category, supporting excerpt. No fault, urgency or reply | Inbox triage (P4) |

## Providers

- `FakeProvider`: scripted, deterministic, free. Used by tests, CI and demos.
- `LlmClientProvider`: an adapter over Liam's existing `LlmClient`/`AnthropicLlm` (`src/intelligence/llm.ts`), so there is still one place that calls the SDK. It adds a timeout and error classification. `LlmClient` reports no token usage, so usage is estimated (4 characters per token, marked `estimated`). `llm.ts` is unchanged.

## Configuration (local only; none of this is set anywhere today)

> These variables configure only the provider-neutral gateway, which no runtime constructs with a paid provider yet. The agents' paid calls are governed by the database budget (`governed-llm.ts`), not by the `MODEL_GATEWAY_*_BUDGET_USD` variables below.

| Variable | Meaning |
|---|---|
| `MODEL_GATEWAY_PROVIDER` | `none` (default), `fake` or `anthropic`. `anthropic` becomes `fake` in CI |
| `MODEL_GATEWAY_SMALL_MODEL`, `MODEL_GATEWAY_LARGE_MODEL` | Model IDs per tier |
| `MODEL_GATEWAY_DAILY_BUDGET_USD`, `MODEL_GATEWAY_PER_REQUEST_LIMIT_USD` | Both required for any paid call |
| `MODEL_GATEWAY_PRICES_JSON` | `{"<model>": {"inputUsdPerMTok": n, "outputUsdPerMTok": n}}`, from the provider's current price list, supplied by whoever authorises the budget |

Keys follow Liam's convention: a separate env file (`.env.sms`), never `.env.local` or Vercel.

## Evaluation

`runEvaluation(gateway, op, cases)` runs labelled synthetic cases and reports passes, rejections, evidence problems and cost, stamped with the prompt and schema versions. Running it with a real provider needs an authorised budget. The tenancy branch's `evaluateExtraction` (correct, missed, wrong value, hallucinated, ungrounded…) is the scorer for `extractLeaseTerms` once the branches are integrated.

## Migration plan for existing agents (after Liam's consolidation)

Nothing below is done yet: agent entry points stay unchanged until consolidation is complete.

1. **Lease extraction** (`lease-document.ts` / `lease-rules.ts`, PR #18 intake):
   - express each call as an operation, or reuse `extractLeaseTerms` with `leaseTermsV1` as its output schema;
   - keep Liam's citation-based evidence as an extra check;
   - route through the gateway with `LlmClientProvider`.
2. **Maintenance intake agent** (`maintenance/agent.ts`): its proposal becomes an operation whose output schema is `maintenanceProposalV1`. The deterministic safety screen stays in code, before and independent of the model.
3. **Legal and general SMS agents:** classification and drafting become operations. Drafts remain drafts behind the central executor (ADR-0004). No new standalone agents.
4. **Evaluation:** move `scripts/maintenance-eval.ts` cases onto `runEvaluation`, so reports carry prompt and schema versions.
5. **Persistence:** store provenance with each proposal (for example on `maintenance_proposals` and document fact proposals), with a durable cost ledger replacing the in-memory one.
6. **Staging:** enabling the gateway there needs a reviewed decision record, a budget and the privacy and transfer gates in `security-gates.md`.
