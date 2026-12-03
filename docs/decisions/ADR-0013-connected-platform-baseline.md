# ADR-0013: Connected platform implementation baseline

**Status:** Proposed — 3 December 2026. Both founders must accept. Implements [ADR-0011](ADR-0011-shared-remote-platform.md) using [infrastructure-contract.md](../infrastructure-contract.md). Each item below amends an earlier document. If you accept the record with an exception, list the exception under "Accepted by".

## Context

ADR-0011 proposed a shared remote platform. Since then the founders provisioned a Supabase staging project (`property-os-staging`, ref `taynlgpwgxxmmjjkzwhh`, Sydney `ap-southeast-2`, PostgreSQL 17). They also reviewed the infrastructure contract. Several contract choices differ from earlier text, and this record lists them so that no change is silent.

## Decisions

| # | Decision | Amends |
|---|---|---|
| A | **Shared staging uses the existing Sydney project.** Synthetic or de-identified data only. ADR-0011 suggested "staging with synthetic data in an EU region for the Madrid learning case". That is superseded for staging. Whether real T35 records need EU hosting is a question for the privacy and international-transfer review. | ADR-0011 §Context |
| B | **`supabase/migrations/` is the single canonical schema source**, generated with the pinned Supabase CLI. There is no `db/` directory, Prisma or other parallel schema owner. | architecture.md §11 (`db/`) |
| C | **Synthetic staging authentication is invite-only email one-time code.** Self-signup is disabled; accounts are created by a named admin operation; memberships are never derived from user metadata. This is a temporary exception to the passkey direction in architecture.md §3 and [ADR-0004](ADR-0004-actions-and-approvals.md). Passkeys and step-up stay a gate before real data (Checkpoint B) and before any consequential action. Infrastructure accounts (GitHub, Supabase, Vercel) need MFA. | architecture.md §3 Auth row |
| D | **Workspace roles are `owner`, `admin`, `editor` and `viewer`.** Owners and admins manage memberships. Admins cannot grant or modify the owner role. Nobody can change their own role, and the last active owner cannot be removed. Editors write records. Viewers read. Infrastructure access (Supabase organisation, Vercel team) is separate from application membership. | contract §2 (owner/editor/viewer) |
| E | **Consequential writes go only through narrow database commands.** The `authenticated` role has `SELECT` (under row-level security) on exposed tables and no `INSERT`, `UPDATE` or `DELETE`. Each write is a `SECURITY INVOKER` wrapper in `public` that calls a `SECURITY DEFINER` function in the unexposed `private` schema. Those functions are owned by a no-login, no-`BYPASSRLS` role, have an empty `search_path`, and take the actor from `auth.uid()`, never from arguments. Each one checks membership, role, scope and expected version, and writes the change, audit event, domain event and outbox rows in one transaction. | architecture.md §3 "per-request scoped role" (clarified, not changed) |
| F | **Vercel topology.** The `property-os-staging` project's "Production" environment is the stable staging URL, not customer production. Functions run in `syd1`. Previews never receive staging credentials. The app is not deployed on a personal Hobby workspace; a commercial-use team needs spending approval. `property-os-production` and a separate Supabase project are future work behind privacy, legal, security and backup gates. | ADR-0011 §Implementation 1 |
| G | **Release gates live in the database.** Until a reviewed migration lifts them: workspaces can only be declared `synthetic` or `deidentified`, properties are `learning_only`, external actions are disabled, and authority versions grant no permitted actions. These are enforced by check constraints, not UI flags. The classification is a declared label: the database cannot detect personal data in what people type, so keeping real tenant information out is an operating rule until the privacy gates are met. | none (new) |

## Options considered

- **Accept the ADR-0011 text as written (EU staging).** Rejected for staging: the Sydney project already exists and the commercial market is NSW. The EU question moves to the real-data review.
- **Direct table writes under row-level security.** Rejected: they cannot guarantee version checks, audit and outbox in one transaction, and a client could bypass the API.
- **Passkeys from day one.** Preferred long-term. Deferred for synthetic staging only, so the two founders can collaborate sooner. Supabase Auth in CLI v3 exposes passkey and WebAuthn configuration, so a passkey spike should happen before Checkpoint B.

## Consequences

- Removing a gate in G needs a reviewed migration and a decision record.
- The admin CLI (`scripts/admin.ts`) is the only path that creates workspaces or adds members. It needs the Supabase secret key, which never goes into the web runtime or Vercel.
- Liam's adapters will call versioned API routes or domain services, never tables.

## Proposed amendment to C (hosted staging only)

The built-in hosted sender currently delivers a PKCE magic link rather than the local numeric-code template; custom SMTP is deferred. Permit invite-only PKCE email links for the two founders in synthetic staging, with explicit canonical callback, fixed post-login destination, same-browser verifier and no caching. Local and CI retain numeric OTP. This is not permission to use real data or onboard customers. The founders must review and accept this amendment; all other authentication, MFA and membership gates remain in force.

## Accepted by

- Founder: _name, date_
- Founder: _name, date_
