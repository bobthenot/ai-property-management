# Integration contract fixtures (synthetic)

Every value here is fictional. IDs use the reserved `…-4000-8000-…` pattern; handles and evidence are opaque references, never real numbers, addresses or text. Unit tests (`tests/unit/integration-contracts.test.ts`) validate each file against its schema, so a contract change that breaks a fixture fails CI.

| File | Schema | Scenario |
|---|---|---|
| `inbound.sms.shared-kitchen-fridge.v1.json` | `providerEnvelopeV1` | Fake-provider SMS about the shared kitchen fridge |
| `inbound.email.owner-forward.v1.json` | `providerEnvelopeV1` | Owner forwards an email with an attachment reference |
| `maintenance-proposal.shared-kitchen-fridge.v1.json` | `maintenanceProposalV1` | Shared facility: affects everyone with kitchen rights, responsibility not assessed |
| `maintenance-proposal.private-bathroom-leak.v1.json` | `maintenanceProposalV1` | Private bathroom inside Bedroom A: one occupancy affected |
| `delivery-event.unknown.v1.json` | `deliveryEventV1` | Provider accepted then timed out: reconcile before any retry |
| `domain-event.space-created.v1.json` | `domainEventEnvelopeV1` | What the outbox carries for `space.created` |
| `property-context.co-living.v1.json` | `PropertyContextV1` (API) | Response shape of `GET …/properties/:pid/context` |
