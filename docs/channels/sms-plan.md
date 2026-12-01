# SMS Channel Agent: Build Plan

Dec 1, 2026 · Requested by Liam · Status: draft for review

## What this is

The Tenant Concierge talks to tenants over three channels: SMS, email and voicemail. Each channel gets its own plan and its own build track. This plan covers **SMS only**: everything needed for a tenant to text the landlord's number and get a correct, safe reply, and for the landlord to approve drafts and receive emergency pages by text.

Source designs (archived on `main`, still the basis for this plan):

- [Tenant Concierge architecture](../archive/2026-11-design-inputs/tenant-concierge.md) ([living doc](https://claude.ai/artifact/PFHujBZdiF7kEFAwQpXna4))
- [Tenant Concierge build plan](../archive/2026-11-design-inputs/tenant-concierge-build-plan.md) ([living doc](https://claude.ai/artifact/6ZSLkWEWYHcogLk966hM9z))

Target customer: individual landlords with 1 to 10 properties, self-managed first (the landlord is the approver and the on-call contact). No PMS is assumed. The first market is NSW; anything location-specific is a configurable rule.

### Scope: tenant-facing now, NSW first

PR #1 made the first release owner-side only ([ADR-0002](../decisions/ADR-0002-edge-and-first-release.md)) and put SMS in R4 ([product.md](../product.md), [plan.md](../plan.md)). On Dec 1, 2026 Liam chose to build tenant-facing channels now. That is recorded in [ADR-0008](../decisions/ADR-0008-tenant-facing-channels.md) (PR #3, Proposed until both founders sign; the link works once PR #3 merges).

What that means for SMS:

- **Release:** SMS is built in the MVP, not R4.
- **Building is not sending.** The adapter runs against a fake provider and the provider's sandbox until the Checkpoint C safeguards in ADR-0008 are met: counsel-approved action allowlist, NSW privacy obligations working, the safety activation gate with a live-phone drill, a security review and an incident runbook. Step S10 (real tenants) waits on that.
- **Market:** NSW first ([ADR-0001](../decisions/ADR-0001-market.md)) is unchanged. NSW values are the defaults below: emergency number 000, sender ID registration with an ABN ([nsw-rules.md](../nsw-rules.md)), Spam Act consent and unsubscribe. They stay in config so another market can be added later.
- **95% goal:** a request counts as handled when it closes with no owner action. The share is never raised by loosening safety, legal or accommodation escalation.

## Shared vs SMS-owned

All three channels plug into one channel adapter interface, feed the shared inbound pipeline (W0), and send through the shared outbound scheduler. The shared pieces are specified once, in the overall Concierge plan, and **not redefined here**:

| Shared piece | What SMS relies on it for |
| --- | --- |
| Channel adapter interface | The contract the SMS adapter implements: `receive(raw) -> Message`, `send(OutboundMessage) -> ProviderRef`, `onStatus(callback)` |
| Conversation record (Conversation, Message, Case) | Storing every inbound and outbound text; `channel = sms` |
| Inbound pipeline (W0) | Identity, safety screen, translation, classification, reasoning, policy guard, Case updates |
| Safety screen and emergency chain (W7) | Emergency detection on every text, before the model; the 10 / 20 minute escalation chain |
| Identity resolver | Matching a phone number to a tenant, landlord or unknown sender |
| Outbound scheduler | Quiet hours, the 3 priority tiers, per-tenant frequency cap across all agents, de-duplication |
| Approval queue | Drafts that need the landlord's yes |
| Audit log | Every webhook, send, status change, consent change |

Where these live on `main` today: the inbound pipeline is [workflows.md](../workflows.md) W8 plus W1 capture; the safety screen is workflows.md W6 and [intelligence.md](../intelligence.md); outbound, the executor and approvals are [architecture.md](../architecture.md) §6; events and the outbox are architecture.md §7; the data model is architecture.md §5; front-door classification is the Intake agent in intelligence.md.

**SMS owns** only what is specific to texting:

1. Number provisioning and carrier registration.
2. The SMS adapter: inbound webhook, outbound send, delivery status, MMS media.
3. Consent and carrier keywords (STOP, START, HELP), recorded per tenant per number.
4. One-time codes by text for identity checks (the resolver decides when; SMS delivers).
5. SMS formatting: length, segments, encoding, links, splitting long replies.
6. Landlord-side texts: approval links, emergency pages, the daily digest, and forwarded tenant texts.
7. Channel fallback signals: telling the scheduler when SMS can't reach someone.

## How a text flows

**Inbound.**

1. Provider webhook hits `/webhooks/sms/inbound`. Verify the signature; reject anything unsigned.
2. De-duplicate on the provider message ID (webhook retries) and store the raw payload.
3. If the body is a carrier keyword (STOP, START, HELP and their variants), handle it here and stop. Keywords never reach the model.
4. Download any MMS media to platform storage, scan type and size, and attach it to the Message.
5. If the sender is the landlord and the text is a forward ("FWD" or a forwarded tenant text), attach it to the right tenant's Case instead of treating the landlord as a tenant.
6. Normalize into the shared Message format and hand off to W0.

**Outbound.**

1. The shared scheduler decides a message may go now on SMS (consent, quiet hours, tier, cap).
2. The SMS adapter formats it: plain text, no markdown, shortest clear wording, one link at most, full domain links only (no public link shorteners, which carriers filter).
3. Long replies are split at sentence boundaries into numbered parts of at most 3 segments each. Encoding is checked: an accented Spanish character or an emoji switches to UCS-2 and cuts a segment to 70 characters, so the adapter counts real segments, not characters.
4. Send with an idempotency key (outbound message ID + attempt). Record the provider reference.
5. Status callbacks update `delivery_status`. On failure: retry once, then tell the scheduler to fall back to email and flag the number on the tenant profile.

## Data SMS adds

These sit alongside the shared records. Field names are proposals.

| Record | Key fields | Notes |
| --- | --- | --- |
| PhoneNumber | id, landlord_id, e164, provider, provider_sid, messaging_service_id, registration_status, country, capabilities (sms, mms, voice) | One dedicated number per landlord; shared with the voicemail channel |
| SmsConsent | id, tenant_id, phone_number_id, tenant_e164, status (pending, opted_in, opted_out), method (first_reply, keyword, landlord_recorded), source_message_id, changed_at | Append-only history; the latest row wins. Proof of consent must survive the tenancy |
| Message (shared) additions | provider_message_id, segments, encoding, media[], error_code | Stored on the shared Message, `channel = sms` |
| OneTimeCode | id, phone_e164, purpose, code_hash, expires_at, attempts | Hash only; 10 minute expiry; 5 attempts |

## Provider choice

**Decision (Liam, Dec 1, 2026): Telnyx.** Plivo is the backup; Twilio is not used. Telnyx is about a third cheaper than Twilio per landlord, has the same building blocks (numbers, two-way SMS and MMS, signed webhooks, voice for the voicemail channel), and runs its own network. The adapter interface keeps the provider swappable, so Plivo can be added later as a failover route.

Prices are US list prices in USD, read from each provider's pricing page on Dec 1, 2026, for a local (10DLC) number. Carrier fees are pass-through charges the US carriers add per message and are about the same on all three.

| | Telnyx | Plivo | Twilio |
| --- | --- | --- | --- |
| Outbound SMS, per segment | $0.004 + carrier fee | $0.0077 + carrier fee | $0.0083 + carrier fee |
| Inbound SMS, per segment | $0.004 + carrier fee | $0.0077 + carrier fee | $0.0083 + carrier fee |
| Outbound MMS (tenant photos are inbound) | $0.015 + carrier fee | $0.018 + carrier fee | $0.022 + carrier fee |
| Local number, per month | $1.00 | $0.50 | $1.15 |
| Carrier fee, outbound SMS | $0.0035 to $0.005 | $0.0035 to $0.005 | $0.0035 to $0.005 |
| **Estimated cost per landlord per month** | **about $3.30** | **about $3.90** | **about $4.75** |

The estimate assumes 200 outbound and 100 inbound segments a month for a landlord with a few properties (the archived Concierge design expects a few tenant messages a week per landlord, plus approvals, pages and digests to the landlord), with an average outbound carrier fee of $0.0045 and inbound of $0.002. Real volume gets measured in the shadow beta (S10).

Not on any of the three pricing pages: the 10DLC registration fees (brand registration, campaign vetting and the monthly campaign fee), which The Campaign Registry charges through every provider. They are similar across providers, but they need checking, along with whether each landlord needs their own brand registration or the platform can register once for all landlords.

Sources: [Telnyx](https://telnyx.com/pricing/messaging), [Plivo](https://www.plivo.com/sms/pricing/us/), [Twilio](https://www.twilio.com/en-us/sms/pricing/us). For an Australian launch later, the Australian list prices are higher on all three (Twilio $0.0515, Plivo from $0.0451 per outbound SMS), and Australian SMS resellers are worth comparing then.

## Rules SMS enforces in code

These are plain code with unit tests, never prompt instructions.

- **No real sends before Checkpoint C.** A per-workspace switch, off by default, routes every send to the sandbox until the ADR-0008 safeguards are signed off.
- **No unsolicited text before consent.** Until a tenant opts in, only the landlord's intro text (sent by the landlord, or by the platform once with explicit landlord confirmation, per the onboarding flow) may go out. Everything else goes by email.
- **STOP is final until START.** Honor at once, send one confirmation, switch the tenant to email. The opt-out holds for every agent on the platform, because they all send through the shared scheduler. Required legal notices still go by their legally required method, not by text.
- **HELP** returns the landlord's name, how to reach a person, and how to opt out. Fixed template.
- **Identification.** The first message on a number, and the HELP reply, say that an AI assistant answers for the landlord. Whether this is legally required is a rule key (`ai.disclosure_required`); the platform does it everywhere anyway.
- **Never ask for or keep sensitive numbers by text.** If a tenant texts a card number, bank account or government ID, redact it before storage and reply asking them not to send it by text.
- **Emergency texts bypass everything except the safety screen.** Tier 1, no quiet hours, no cap. The safety script is a fixed template per emergency type and per country (emergency number is config: 000 for NSW).

## Build steps

The steps follow the Concierge build plan's phases. Week numbers count from the start of the build and assume two people close to full time. Each step ends with a check that must pass.

| # | Step | Concierge phase | Check to pass |
| --- | --- | --- | --- |
| M1 | **Test line (milestone 1).** A Telnyx number Liam texts from his own phone; the agent replies. Only numbers on an allowed list can receive texts. See [sms-test-line.md](sms-test-line.md) | 1 | Liam texts the number and gets a correct reply; STOP, START and HELP work from his phone |
| S1 | **Carrier registration and number provisioning.** Start in week 1, because approval can take weeks. For NSW, sender ID registration with an ABN (see [nsw-rules.md](../nsw-rules.md)) and an Australian mobile number for two-way texts. A US market would need A2P 10DLC brand and campaign registration instead. Script number purchase and attach to a messaging service. Email is the fallback route | 1 | A sandbox number sends and receives; the real number is registered and ready, but sends nothing until Checkpoint C |
| S2 | **SMS adapter against the shared interface.** Inbound webhook with signature check, de-duplication, raw payload store; outbound send with idempotency key; status callbacks; a fake provider for tests | 1 | Webhook replay and kill-mid-send tests: no lost or duplicate messages |
| S3 | **Consent and keywords.** SmsConsent history, first-reply opt-in, STOP / START / HELP in English and Spanish, the opt-out wired into the shared scheduler | 1 | Keyword test set passes 100%; an opted-out tenant receives nothing but the confirmation |
| S4 | **Landlord texts.** Approval texts with signed approve / edit / reject links, emergency pages, the daily digest, landlord forwarding of tenant texts | 1 | A test approval completes from a phone (this is Concierge Gate 1) |
| S5 | **One-time codes.** Send, hash, expire and rate-limit codes for the identity resolver | 2 | Brute-force and expiry tests pass |
| S6 | **Formatting.** Segment counting, encoding detection, sentence splitting, link rules; a style rule for SMS-length replies that the reasoning step's output is checked against | 2 | Formatting tests pass; median reply under 2 segments on the golden conversations |
| S7 | **MMS.** Photo and video intake for maintenance (W2), stored and attached to the work order; size and type limits | 3 | Photos from iOS and Android reach the work order |
| S8 | **Emergency path over SMS.** End-to-end with real phones: tenant texts a buried emergency, safety script goes out, landlord paged by text and call, backup contact, vendor dispatch at 20 minutes | 3 | Part of Concierge Gate 3: 100% recall and the full chain on real phones |
| S9 | **Failure handling.** Delivery failure fallback to email, bad-number flag, carrier filtering alerts, provider outage holding behavior | 3 | Fault-injection tests pass |
| S10 | **Shadow beta on SMS.** Only after the ADR-0008 Checkpoint C safeguards pass. Real tenants, landlord approves every draft except emergency scripts | 4 | Concierge Gate 4 for SMS intents; opt-out rate under 2 per 1,000 outbound |

## Testing

These add to the shared test sets (emergency, legal triggers, lease questions, golden conversations, adversarial), which run on SMS input as well.

| Test set | What it holds | Pass bar |
| --- | --- | --- |
| Keywords | STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, START, HELP, translated variants, mixed case, extra text ("stop texting me pls") | 100% handled correctly; ambiguous ones go to a person, not ignored |
| Webhooks | Replays, out-of-order status callbacks, unsigned requests, provider timeouts | No duplicates, no lost messages, unsigned rejected |
| Formatting | Long replies, Spanish accents, emoji, links, numbered parts | Segment counts match the provider's; no broken words |
| SMS-shaped emergencies | Texts with typos, slang, all caps, a photo and one word ("FLOODING"), an emergency split across two texts | 100% detected (feeds the shared emergency set) |
| MMS | Large photos, HEIC, video, unsupported types | Stored or politely refused; never dropped silently |

## Risks

| Risk | Mitigation |
| --- | --- |
| Carrier registration is slow or rejected | Register in week 1; toll-free backup route; email works from day one |
| Carriers filter messages as spam | Registered campaign, no link shorteners, consistent sender, watch filtering error codes and alert |
| A text is sent without consent | Consent check in the adapter and in the scheduler; audit every consent change; tests for every path |
| A tenant's STOP is missed and an emergency follow-up can't go by text | Safety script replies to a tenant-started emergency are allowed after STOP in some places and not others; make it a rule key and default to email plus a phone call |
| Cost per landlord | Telnyx as the provider; measure segments per conversation in the shadow beta; keep replies short |
| Counsel says platform-sent tenant texts need a licence (nsw-rules.md question 1) | Build against the sandbox meanwhile; nothing real is sent before counsel answers; the plan falls back to owner-sent drafts if needed |

## Decisions needed from Liam

- [x] Which scope stands? Tenant-facing now (Liam, Dec 1, 2026). SMS is in the first release.
- [ ] Sign ADR-0008 (both founders) so `main` has one answer.
- [x] SMS provider: Telnyx (Liam, Dec 1, 2026). Voicemail should use the same provider so a landlord has one number.
- [ ] May the platform send the first intro text on the landlord's behalf, or must the landlord send it from their own phone?
