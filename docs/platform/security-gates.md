# Security gates and known limitations

What is enforced today, what is deliberately not built, and what must happen before real records or real users. Nothing here relaxes the gates in [plan.md](../plan.md) (Checkpoints B–D) or [architecture.md](../architecture.md) §9.

## Enforced today (with tests)

- Workspace isolation by RLS on every table. Members of the same workspace share records; outsiders, revoked members and anonymous visitors see nothing. Tested in pgTAP, through the real Data API and in the browser.
- No direct writes. Commands take the actor from the JWT, check role, scope and version, and write audit + event + outbox atomically.
- Composite scope keys: no cross-workspace or cross-property references, even for the database owner.
- Append-only audit events, domain events and authority versions. Immutable scope columns.
- Release gates as check constraints: learning-only properties, no external actions, no permitted authority actions, no external outbox consumers, and workspaces that can only be *declared* synthetic or de-identified.
- External actions disabled in code: no outbound adapter exists, and requesting one throws.
- The web runtime refuses admin keys, privileged "publishable" keys, the wrong project ref, `APP_ENV=production` and non-synthetic data mode.
- Strict per-request nonce CSP, `frame-ancestors 'none'`, nosniff, same-origin referrers, `no-store` on authenticated and API responses, same-origin and JSON-only checks on mutations.
- Logs keep allowlisted fields only: correlation IDs, codes and statuses.

## What the database does not enforce

The `data_classification` constraint checks a **label** chosen by the administrator who creates the workspace. It does not, and cannot, inspect what people type into names, descriptions, addresses or contact labels. Nothing in the schema detects personal data.

**Real tenant information therefore remains prohibited by operating rule** in every environment that exists today, including the shared Sydney staging project, until the privacy and international-transfer gates below are satisfied. This applies to names, contact details, addresses, agreements, rent amounts, photos and documents. Anyone with access must enter only fictional or properly de-identified information. Removing names alone is not de-identification.

All external-action prohibitions are unchanged and remain enforced in code and in the database.

## Known limitations of M0/M1

| Area | Limitation | Planned |
|---|---|---|
| Authentication | Email one-time code (ADR-0013 C exception), no passkeys or step-up | Passkey spike before Checkpoint B. Supabase Auth exposes passkey/WebAuthn configuration. |
| Account recovery | Relies on email access; no recovery codes | With passkeys |
| Session revocation | Revoking a membership is immediate (RLS). Signing a user out everywhere requires the Supabase dashboard. | Admin CLI command |
| Collaboration | 10-second polling, not realtime. A conflict is detected on save and surfaced while editing. | Realtime as a hint, if needed |
| Archived records | Archived spaces cannot be restored from the UI (the API allows it). Archived properties are read-only. | M1 follow-up |
| Rate limiting | Supabase Auth limits only; the app API has none of its own | Before external users |
| Adapters | No server identity for integrations; inbound endpoints not live | Separate decision |
| Address data | Optional property address fields exist; do not enter real addresses on staging | Privacy review |
| Retention | No deletion or retention jobs yet; audit is append-only | Before real data |

## Gates before any real personal data (Checkpoint B and the contract)

1. Both founders accept ADR-0011/0012/0013 and the contract, or amend them.
2. The repository is private (ADR-0006).
3. Privacy programme: notices, privacy impact assessment, data inventory, retention and deletion jobs with tests, and an access and correction runbook.
4. **T35 specifically**: authorisation to process the records; lawful basis and notices; and an international transfer assessment, because staging is in Sydney and the data subjects are in Spain (GDPR). Decide whether real T35 records need EU hosting. Removing names alone is not anonymisation.
5. Passkeys and step-up for consequential actions; MFA on every infrastructure account.
6. Document pipeline (M3): private bucket, MIME sniffing, size limits, malware scanning, hashing, authorised short-lived downloads.
7. A separate production environment (database, auth, storage, keys, provider accounts, backups with a tested restore). It is not provisioned.
8. A security review of the authorization model, including the Supabase Security Advisor and an external review if possible.
9. An incident runbook and support ownership (plan.md §6).

## Gates before any external action (Checkpoint C and beyond)

These are unchanged from ADR-0004 and plan.md:

- a counsel-approved action allowlist enforced by the executor;
- approvals bound to material hashes;
- the safety activation gate;
- a live-phone drill.

The database constraints above must be lifted by reviewed migrations alongside those decisions, never by configuration.
