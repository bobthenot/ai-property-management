# ADR-0011: Shared remote platform and co-living pilot

**Status:** Proposed for founder review — 2 December 2026. If ADR-0011 is already assigned, renumber this record before committing. No existing release gate or founder approval is superseded.

> **Proposed amendments (3 December 2026):** the staging region is the provisioned Sydney project, not an EU region ([ADR-0013](ADR-0013-connected-platform-baseline.md) A). The co-living model is recorded in [ADR-0012](ADR-0012-co-living-spaces.md). Detailed implementation baseline: [infrastructure-contract.md](../infrastructure-contract.md). Number check: ADR-0008 is in open PR #3, and ADR-0009 and ADR-0010 are on main, so 0011 is free.

## Context and decision

The next milestone is Connected Digital Property v0.1, not another isolated local demo. Both founders must be able to sign in independently and work on the same remotely hosted property records while channel development continues in parallel. GitHub is the source of truth for code, not customer data.

Use a Next.js/React/TypeScript application, hosted on a shared Vercel team, with PostgreSQL, Auth, private Storage and optional Realtime via a shared Supabase organization. These providers are proposed defaults, not a mandate to purchase a plan. Keep the canonical schema, migrations, service contracts and policy tests in the repository. Maintain separate local, shared staging and future production environments; no production secrets or real customer data in previews, fixtures or Git. Use commercial-use-compatible hosting. Start staging with synthetic data in an EU region for the Madrid learning case; assess privacy, retention, legal authority and hosting requirements before any real records. NSW remains the commercial launch market; a separate Australian production environment is planned.

## Collaborative workspace

- Individual verified founder accounts; invite-only onboarding, explicit workspace memberships and least-privilege roles. Publicly reachable HTTPS login, never public property records. Disable anonymous access, enforce RLS for all tenant-scoped tables and storage objects; keep privileged keys server-side only.
- Shared canonical property service with stable IDs, actor-attributed audit events, optimistic revision checks, transactional outbox, and scoped subscriptions or refresh. A change by either founder must be visible to the other without copying files or running either laptop as a server.
- Canonical model: workspace, property, nested spaces, assets, people, agreements, time-bounded occupancy and access rights, documents/evidence, typed fact proposals and verification, maintenance cases and impacted spaces/occupants, actual expenses, responsibility assessments and charge proposals. All cross-entity references must enforce workspace/property consistency in the database.
- First learning property: one multi-room Madrid co-living residence, one landlord, individually occupied rooms plus shared facilities. Record actual rooms, agreements and assets only from authorized evidence; use a fictional alias in public repository fixtures. Repair urgency and affected occupants are independent of attribution or liability. Shared facility outages are tracked across affected occupants; private bathroom incidents stay scoped unless evidence shows broader impact. No automatic allocation of costs to occupants; distinguish verified expenses, suspected responsibility, reviewed proposals and actual authorized charges. All live payments, messages, legal rules and dispatch disabled in staging.
- Liam's SMS/email/voicemail work remains independent until shared APIs and event contracts are ready. Adapters resolve identity and authority via the platform, not private copies of the property record. No production channel activation before existing gates.

## Implementation sequence

1. Establish company-controlled accounts, recovery and MFA; invite both founders with distinct logins; create staging database and hosting project. Review plan costs before provisioning paid services. Make repository private before confidential work; restrict deployment access.
2. Build application shell, authentication, workspace membership, RLS and migrations, with tests of anonymous and cross-workspace denials. Set default external actions to disabled.
3. Implement property, space, asset and occupancy services, version checks and audit events; create a synthetic shared co-living property in staging through the application, never a public seed with identifiable information.
4. Add private document upload, quarantine, evidence review and scoped retrieval. Implement validated extraction only after storage and authorization tests pass. No real personal documents before access, privacy and retention review.
5. Implement maintenance impact, case history and cost responsibility as separate workflows. Integrate Liam's adapters via shared authenticated contracts and fake executors.
6. Run discovery with landlords in parallel; prioritize repeatable needs, not bespoke one-off code. Keep Company OS, general AI FDE and adaptive workflow generation deferred.

## Acceptance gates

- Two independent invited accounts can access the same staging workspace over HTTPS; anonymous and unrelated accounts cannot read/write its records or files.
- Each founder can create a space or synthetic record and the other can see it; changes have actor/timestamp and concurrent edits cannot silently overwrite newer data.
- A single property supports multiple occupancy agreements and private/shared spaces; synthetic maintenance cases show affected occupants without assigning liability by default.
- Documents are private, verified against source and never committed to Git; storage access and database isolation have negative tests.
- Staging deployments from reviewed commits and migrations are repeatable; secrets stay outside Git; a rollback and backup/restore approach is documented and tested before real data.
- Liam has a versioned service/event contract and no live sends are possible in staging.

## Accepted by

- Founder: _name, date_
- Founder: _name, date_
