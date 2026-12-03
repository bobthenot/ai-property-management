# ADR-0012: Multiple independently occupiable spaces per property (co-living amendment)

**Status:** Proposed — 3 December 2026. Both founders must accept. Amends [architecture.md](../architecture.md) §5 ("One rentable unit per property in the MVP") and extends [ADR-0009](ADR-0009-digital-property-foundation.md) and [ADR-0011](ADR-0011-shared-remote-platform.md). Until acceptance, architecture.md §5 and its diagram are unchanged; this record and [infrastructure-contract.md](../infrastructure-contract.md) §1–2 describe the proposed model.

## Context

Architecture §5 assumed one rentable unit per property. The first learning property, T35, is a Madrid co-living residence: one landlord, several individually rented bedrooms, shared kitchen and living areas, and bathrooms that may be private to one bedroom or shared. NSW also has share houses, boarding houses, granny flats and room rentals, so the assumption would have to change anyway.

The single-unit assumption hides four distinctions the product depends on:

1. **Physical structure** (rooms nested inside a building or floor) versus **legal arrangement** (who has rights to which room).
2. **Access** (who may use a space) versus **occupancy** (who actually lives there, and when).
3. **Operational impact** (who is affected when the shared fridge breaks) versus **financial responsibility** (who, if anyone, should pay).
4. **One property** versus **many concurrent agreements** inside it.

## Decision

- A property owns a tree of **spaces** (building, floor, bedroom, bathroom, kitchen, living room, common area, hallway, laundry, outdoor, storage, other). The tree stays within one property; cycles and cross-property parents are rejected by the database.
- A space's `access_class` (`private`, `shared`, `service`, `restricted`, `unassigned`) is **descriptive**, not a permission and not a legal right.
- **Assets** belong to a property and optionally to one space in that property. A null space means "location not recorded", not "nowhere".
- A property may have **many concurrent tenancies**. A tenancy is an agreement aggregate that can include several people and several spaces (M2).
- **Tenancy space rights** (`exclusive` or `shared`, effective-dated, evidence-backed) record what an agreement grants. Verified exclusive rights to the same space cannot overlap across tenancies; shared rights may overlap (M2).
- **Occupancy assignments** record who occupies which space and when. Overlaps follow the space's agreed capacity, not a blanket one-person-per-room rule (M2).
- **Case impact** is computed from space and occupancy relationships at the time of the incident and recorded as a snapshot. Impact never implies fault. Expenses, responsibility assessments and charge proposals are separate records; nothing allocates cost automatically (M5).

## Options considered

1. **Keep one rentable unit and model each bedroom as a separate property.** Rejected: duplicates the landlord, address, shared assets and maintenance history, and breaks shared-facility impact.
2. **One property with a flat list of rooms.** Rejected: cannot express a bathroom inside a bedroom suite, floors, or nested common areas.
3. **Property → space tree, with separate rights, occupancy, impact and responsibility (chosen).**

## Consequences

- Architecture §5's diagram and modelling rules need updating after acceptance: add `SPACE`, `TENANCY_SPACE_RIGHT`, `OCCUPANCY_ASSIGNMENT`, `CASE_IMPACT`, `RESPONSIBILITY_ASSESSMENT` and `CHARGE_PROPOSAL`, and replace the single-unit rule.
- Every property-owned row carries `(workspace_id, property_id)` and composite foreign keys, so a room in Property A cannot reference an asset or tenancy in Property B.
- Workflows that say "the tenancy" (W3–W8) must resolve the relevant tenancy through the affected spaces. That is deferred to M2/M5.
- No NSW boarding-house or Spanish co-living legal rules are implied. T35 stays learning-only.

## Revisit when

Discovery shows a property type the space tree cannot represent (for example strata lots shared across workspaces), or M2 tests show that capacity-based occupancy overlap rules need a different model.

## Accepted by

- Founder: _name, date_
- Founder: _name, date_
