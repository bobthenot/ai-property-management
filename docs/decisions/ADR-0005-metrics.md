# ADR-0005: Retire the 95%-handled target

**Status:** Proposed

## Context

The archived design inputs set a goal of 95% of requests closed with no landlord action. By their own account, that goal depended on automatic tradie dispatch under a spend cap, a marketplace default when no tradie is on file, and automated payments. This product does none of these. Keeping the target would create pressure to loosen safety rules.

## Decision

Primary metrics:

- Deadlines met
- Owner active minutes against a baseline
- Time to first useful record
- Verified resolution (closed-unconfirmed reported separately)
- Safe escalation
- Reliability: duplicates, unauthorised actions, wrong recipients, stale approvals and unknown deliveries, all targeted at zero

Autonomy is tracked per intent as a diagnostic, never as a goal.

## Accepted by

- Founder: _name, date_
- Founder: _name, date_
