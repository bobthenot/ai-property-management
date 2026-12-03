# Property OS

> **Proposed next milestone (2 December 2026):** [Digital Property MVP](docs/digital-property-mvp.md) — first build the owner workspace, documents, evidence and verified facts. [Local synthetic prototype](prototype/digital-property/README.md) and [channel PR reconciliation](docs/channels/reconciliation.md). Production gates and founder approval remain unchanged.

Software that helps individual landlords in NSW, Australia run their rental properties with less work and fewer missed obligations. Owners stay responsible and in control. Property OS is software, not a property manager. (Working name.)

> **Status (1 December 2026):** design and customer discovery. There is no production code, no pilot and no customers. Next: build the MVP and run the first pilot with NSW owners in Sydney (see [docs/plan.md](docs/plan.md)).

## What it does

1. **Captures everything without data entry.** The owner forwards what already arrives (leases, tenant emails, tradie quotes, agency statements, strata notices) or uploads it. Property OS builds a verified record of each property and keeps it current.
2. **Makes sure nothing slips.** Each event becomes a tracked case with the NSW deadline that applies to it: a pet application gets its 21-day response clock, a broken smoke alarm its two-business-day repair clock, a rent increase its 12-month and 60-day checks. Every deadline cites its source, and the rules are reviewed by counsel before they go live.
3. **Closes the loop.** A repair is closed only when the fix is confirmed, or it is explicitly marked unconfirmed. Apartment issues involving strata are tracked across every party until resolved.
4. **Checks the agent's work** for owners who keep a managing agent: it reads agency statements and the management agreement, reconciles them, and lists questions worth asking.
5. **Answers questions about each property.** "Ask your property" answers from the property's own record with citations, and a weekly brief covers deadlines, decisions and money.

Seven AI agents do the reading, drafting, checking and explaining: Intake, Records, Deadlines, Repairs, Money, Correspondence and the Owner copilot. They share one persistent property memory. They propose; code validates; the owner decides. See [docs/intelligence.md](docs/intelligence.md).

The first release only reads and drafts. The owner sends anything external from their own email. The platform sends nothing to tenants, tradies or agencies until the safeguards in [docs/plan.md](docs/plan.md) are met.

## What it will not do

Hold rent, bonds or contractor funds; serve legal notices; decide who gets housing; act as an emergency responder; or hold itself out as a licensed agent.

## Start here

| Doc | What it covers |
| --- | --- |
| [docs/plan.md](docs/plan.md) | **What happens next:** MVP scope, the steps forward, checkpoints, backlog |
| [docs/product.md](docs/product.md) | Customer, the day-to-day edge, modes, journeys, release scope, metrics |
| [docs/go-to-market.md](docs/go-to-market.md) | Competitors, experiments, matched product tests, pricing and economics |
| [docs/intelligence.md](docs/intelligence.md) | Property memory and the seven agents: roles, run loop, tools, autonomy, evaluation |
| [docs/architecture.md](docs/architecture.md) | System design, data model, actions and approvals, security and privacy, testing |
| [docs/workflows.md](docs/workflows.md) | Capture, statement oversight, deadline engine, repairs, strata, safety, ledger, tenant intake |
| [docs/nsw-rules.md](docs/nsw-rules.md) | NSW obligations register (draft, counsel review pending) and questions for counsel |
| [docs/decisions/](docs/decisions/README.md) | Decision records |
| [docs/archive/](docs/archive/2026-11-design-inputs/README.md) | Earlier design inputs this base was built from (read-only) |

## Ground rules for anyone building this

- The model interprets, software validates, the owner (or a reviewed mandate) permits, a narrow executor acts, and the record proves what happened.
- Silence is never consent. Nothing external happens without an explicit, current, exact approval.
- Money and deadlines are computed in code from verified data, never by the model.
- No real tenant data in the repository, fixtures, prompts or logs.
- Safety and security failures block release regardless of any other score.
