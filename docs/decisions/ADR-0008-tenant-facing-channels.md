# ADR-0008: Build tenant-facing SMS, email and voicemail now

**Status:** Proposed (Liam chose this on 1 December 2026; needs both founders' names below)

**Supersedes, once accepted:** ADR-0002 item 2 (owner-side-only first release) and ADR-0005 (retire the 95%-handled target). ADR-0001 (NSW first) is unchanged.

## Context

ADR-0002 made the first release owner-side only: the platform drafts, the owner sends from their own email, and nothing goes to tenants until Checkpoint C. product.md places tenant email in R3, SMS in R4, and leaves voice out of R3. ADR-0005 retired the earlier goal of agents handling 95% of requests.

On 1 December 2026 Liam asked to start building the Tenant Concierge with one workstream per channel (SMS, email, voicemail) and chose to make it tenant-facing now rather than follow the owner-side-first scope. Liam's stated goal is that the agents handle 95% of requests and escalate the rest to people.

## Decision

1. **Build tenant-facing channels now.** SMS, email and voicemail adapters, the tenant intake pipeline (workflows.md W8) and the Correspondence agent's tenant-facing mode are built in the MVP instead of after Checkpoint C. Each channel has its own plan in `docs/channels/`.
2. **Building is not sending.** Real messages to real tenants still need the safeguards Checkpoint C lists: a counsel-approved action allowlist enforced by the executor, NSW privacy obligations working, the safety activation gate and a live-phone drill, a security review and an incident runbook. Until then, adapters run against fake and sandbox providers only. What changes is the build order, not those safeguards.
3. **95% handled is a goal again, with guard rails.** A request counts as handled when it closes with no owner action. The ADR-0005 outcome metrics stay as the primary safety and quality measures, and autonomy is still tracked per intent. The 95% figure may never be reached by loosening safety, legal or accommodation escalation, or by any of the "never automatic" items in architecture.md §6.
4. **NSW specifics apply to every channel:** emergency number 000; SMS sender ID registration (nsw-rules.md); Spam Act consent and unsubscribe; electronic-service rules for notices; the NSW tenant-privacy amendment.

## Options considered

1. **Follow ADR-0002 (owner-side first).** Recommended by Claude on 1 December 2026 because counsel has not answered the licensing question for platform-sent messages (nsw-rules.md question 1). Not chosen.
2. **Tenant-facing now (chosen).**
3. **Pause until both founders agree.** Not chosen; this record is how the founders agree.

## Consequences

- plan.md §1 ("Not in the MVP: SMS…") and the R1 to R4 table in product.md need updating once this is accepted.
- Counsel questions 1, 3, 8 and 9 in nsw-rules.md move onto the critical path: they decide whether, and how, the platform may send to tenants at all.
- ADR-0002's "LORDLY already occupies tenant-facing" concern still stands. The matched benchmark should include tenant-facing scenarios.
- The executor and outbound adapters, which R1 left out, now need to be built earlier, with sandbox providers in CI.

## Revisit when

Counsel's memo arrives, or if counsel says platform-sent tenant messages need a licence.

## Accepted by

- Founder: _name, date_
- Founder: _name, date_
