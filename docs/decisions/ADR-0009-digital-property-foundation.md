# ADR-0009: Digital property first; staged communications development

**Status:** Proposed; both founders must accept. 2 December 2026.

## Context

PRs #3–6 advance channel plans and SMS sandbox code while the shared record, auth, evidence, safety pipeline and application do not exist. ADR-0008 is still proposed. The digital property is the primary dependency for every agent, not another competing feature.

## Decision

- Prioritize F0–F4 in [Digital Property MVP](../digital-property-mvp.md). Build a usable owner-facing application with verified records before live tenant communications or more autonomous agents.
- Preserve the seven logical proposal-only roles, existing action/approval invariants, NSW market, TypeScript/Postgres production design and Checkpoints B/C/D. Channel work may progress in isolated sandbox tracks, in parallel, against the common contracts; do not activate tenant channels. This clarifies sequencing rather than prematurely accepting ADR-0008 or overruling ADR-0002/0005.
- Owner data, authority, jurisdiction and evidence belong to the shared domain. Adapters transport messages; they do not create separate property truth. The central executor owns all consequential effects and policy checks.
- Non-NSW learning fixtures are allowed with rules and external operations off. Actual personal records remain gated by permissions, privacy and appropriate jurisdiction review. NSW commercial pilot unchanged.
- Introduce versioned capability metadata and workspace settings early; defer generalized workflow generation, AI FDE, advanced leasing and other features pending customer evidence.

## Consequences

Review PRs #3–6 in [channel reconciliation](../channels/reconciliation.md). Existing detailed workflow designs remain reference; proposed sequencing takes precedence only on acceptance. The local prototype is synthetic-only, not a production foundation acceptance or change to ADR-0003.

## Accepted by

- Founder: _name, date_
- Founder: _name, date_
