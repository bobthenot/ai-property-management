# ADR-0007: Seven proposal-only agents with read-only scoped tools

**Status:** Proposed

## Context

The product's value depends on AI that reads documents and messages, recognises what matters, drafts and explains. An earlier draft of this base allowed structured-output calls only, with no tools. That is safe, but it forces code to predict all the context an agent needs. The result is worse answers and more personal data in each call.

## Decision

- One agent runtime with seven roles: Intake, Records, Deadlines, Repairs, Money, Correspondence and Owner copilot. These are versioned definitions, not separate services ([intelligence.md](../intelligence.md)).
- Agents may call **read-only tools scoped to one workspace and property**. No tool writes, sends, pays or changes state.
- Every agent output is a **typed proposal** with evidence IDs. Code validates the schema, the evidence support, every number against code-computed figures, and the policy guard before anything lands.
- Consequential facts need owner confirmation; drafts become decision cards; nothing executes without the action and approval rules in [ADR-0004](ADR-0004-actions-and-approvals.md).
- Agents never talk to each other. Handoffs are records and events.
- The safety screen is code and runs before any agent.
- Each agent ships only when its evaluation suite passes. Moving any intent up the autonomy ladder needs evidence and a new decision record.

## Revisit when

- Evaluation shows that tool use worsens injection resistance or scoping, or
- cost per property exceeds about $5 a month.

## Accepted by

- Founder: _name, date_
- Founder: _name, date_
