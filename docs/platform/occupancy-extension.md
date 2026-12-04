# Optional room-level occupancy (M2 extension)

> **Phase 2 (3 December 2026):** room-level rights are persisted (`tenancy_space_rights`, `20261205040000`) and decide who a case affects; `tests/security/coliving.test.ts` covers three room agreements, a private bathroom and a shared kitchen. There is no UI to record rights yet, and day-to-day occupancy remains domain-only. See [phase-2.md](phase-2.md).

**Status:** domain logic, contracts, fixture adapter, presentational components and tests. Not persisted. **Optional:** after the tenancy-first redirection (3 December), general onboarding never requires rooms, rights or occupancy. This extension serves co-living properties such as Triana, where several agreements share one property.

| Concept | Record | Shape |
|---|---|---|
| Agreement | `tenancies`, `lease_versions` | Mirrors the consolidation stack (`agent_records` migration) |
| Who is party to it | `tenancy_participants` | Contract §2 P0-B (planned) |
| What it grants, per space | `tenancy_space_rights` (`exclusive` / `shared`) | Contract §2 P0-B (planned) |
| Who actually lives where | `occupancy_assignments` | Contract §2 P0-B (planned) |
| Agreed capacity | `SpaceCapacity` | From a verified fact or owner entry (Phase 2) |

**Rules** (`src/modules/records/occupancy/validate.ts`, enforced by every command):

- Verified exclusive rights cannot overlap another agreement's verified rights to the same space; shared rights may overlap.
- Joint occupancy is checked against recorded capacity. Without a recorded capacity it is flagged, never assumed to be one per room.
- Rights and occupancy are separate. Occupancy that contradicts rights produces a warning to review, not a block.
- Only verified rights and participants answer "who has a right" or "who is affected". A proposal from an unreviewed document never does. Verifying a right needs evidence and owner confirmation.
- Amendments are new lease versions. The previous version is kept, closed the day before and marked superseded.
- A space with no rights of its own (such as an ensuite) follows its enclosing room's rights.

**Phase 2:** map the three planned tables onto Liam's consolidated `tenancies` and `lease_versions`, add the constraints as database checks and commands (the same rules), and replace `FixtureOccupancyRepository`. Tests: `tests/unit/occupancy` (19).
