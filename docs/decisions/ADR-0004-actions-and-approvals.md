# ADR-0004: Actions and approvals

**Status:** Proposed

## Decision

- Every external effect is a typed `Action`, with a discriminated payload. Kinds that are not on the counsel-approved allowlist are rejected by the executor.
- An approval binds a hash of the action kind's **material fields**, plus the authority version, the policy version and the open holds. A change to any of these invalidates the approval; non-material changes do not.
- Approval links open a confirmation page. GET never executes anything. Execution needs an authenticated POST with passkey step-up.
- `SEND_SAFETY_TEMPLATE` runs under a standing reviewed policy with no approval wait. It is the only kind that can.
- Delivery is at least once. An `UNKNOWN` result is reconciled with the provider before any retry.
- R1 ships with no executor adapters.

## Tests that prove it

- Property-based test: an approval is invalidated if and only if a material field changes.
- A scanner GET on an approval link has no effect.
- A replayed webhook produces one side effect.
- An "accepted, then timeout" send is reconciled and never resent blindly.

## Accepted by

- Founder: _name, date_
- Founder: _name, date_
