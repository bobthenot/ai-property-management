# Email channel: build plan

**Status:** Draft, 1 December 2026. Plans the email channel of the tenant communication agent. Sibling plans cover SMS and voicemail.

## 1. Purpose and where email lands

Email is the channel that already exists in the MVP. Everything else about tenant messaging waits for Checkpoint C. This plan builds email in three releases, so each layer is useful on its own and the next one reuses it.

| Release | What email does | Who sends | Gate |
| --- | --- | --- | --- |
| **R1 (MVP)** | Inbound only. The owner forwards tenant emails, quotes, statements and strata notices to the property's private address. Intake turns each into a record or case | Nobody: the platform sends nothing. Drafts appear on decision cards and the owner sends them from their own mailbox | Checkpoint B (real owner data) |
| **R2** | Outbound in sandbox. The executor sends owner-approved emails to an allowlist of test recipients only. Proves threading, bounces, auth and approvals end to end | Platform, sandbox only | Executor tests pass; no live recipient reachable |
| **R3** | Tenants email the property's tenant address directly. W8 pipeline runs; owner-approved replies go out from the platform, safety templates go out at once | Platform, live | Checkpoint C |

The pieces this plan builds once and reuses across all three releases: the inbound adapter, the email parser, threading, sender authentication, attachment handling and loop protection.

## 2. Scope conflict (flagged, not resolved)

There are two designs for this agent in the repo, and they disagree.

- **Liam's Tenant Concierge** ([archive](../archive/2026-11-design-inputs/tenant-concierge.md), [build plan](../archive/2026-11-design-inputs/tenant-concierge-build-plan.md)): general platform with no fixed city or PMS, US-flavoured (TCPA, 911, 988), landlords with 1 to 10 properties, tenants message the agent from day one, emergency vendors auto-dispatched after 20 minutes, Postmark for email.
- **Main** ([product.md](../product.md), [ADR-0001](../decisions/ADR-0001-market.md), [ADR-0002](../decisions/ADR-0002-edge-and-first-release.md)): NSW only, R1 is owner-side with no platform sends, tenant messaging in R3 after Checkpoint C, safety timers never dispatch anyone ([W6](../workflows.md#w6-safety-incident-r1-owner-alerting-r3-tenant-facing)).

This plan follows main's release order, because that is what main says today. Section 9 lists what changes if Liam's scope is chosen instead. The email mechanics in sections 4 to 7 are the same under either scope.

## 3. Shared pieces this plan uses, not redefines

| Piece | Defined in | Email's part |
| --- | --- | --- |
| Capture pipeline, sender allowlist, dedup | [workflows.md W1](../workflows.md#w1-capture-and-onboarding-r1) | Supplies the inbound adapter and parser |
| Tenant intake pipeline | [workflows.md W8](../workflows.md#w8-tenant-intake-and-messaging-r3-after-checkpoint-c) | Feeds it normalized messages; carries its replies |
| Safety incident coordinator (emergency detection) | [workflows.md W6](../workflows.md#w6-safety-incident-r1-owner-alerting-r3-tenant-facing) | Calls the screen within seconds of receipt; never sends safety text itself |
| Data model (document, party, consent, case, action) | [architecture.md §5](../architecture.md#5-data-model) | Adds the email fields in section 6 |
| Actions, approvals, executor | [architecture.md §6](../architecture.md#6-actions-approvals-and-execution) | Outbound email is the `SEND_OWNER_APPROVED_EMAIL` action; the executor calls the email provider |
| Events and outbox | [architecture.md §7](../architecture.md#7-events) | Emits `document.received`; reports `action.delivery_updated` from provider callbacks |
| Inbound email security | [architecture.md §9](../architecture.md#9-security-and-privacy) | Implements the per-property address and SPF/DKIM controls |
| Intake agent | [intelligence.md §1](../intelligence.md#1-the-seven-agents) | Receives each parsed email; classification and case routing stay there |
| Conversation record and outbound scheduler (quiet hours, consent, frequency) | Shared across SMS, email and voicemail | Email does not keep its own copy. The SMS and voicemail plans use the same record |

The email agent is a channel adapter plus email-specific rules. It has no reasoning step of its own: Intake and the W8 pipeline do the thinking for every channel.

## 4. Inbound (R1, reused in R3)

### Addresses

- Each property gets a private capture address with a random token, for example `p-7fk2q9…@in.<domain>`. Leaking it lets someone send mail, never read it.
- In R3, each property also gets a tenant-facing address (for example `<street-slug>-<token>@in.<domain>`), shown on the tenant invitation. It routes to W8, not straight to capture.
- Outbound replies set a per-conversation `Reply-To` (`r+<conversation-token>@in.<domain>`), so replies thread even when the email client drops headers.
- Rotating any address keeps the old one routing to review for 30 days, then rejects it.

### Receive

1. Provider webhook arrives. Verify it the way the provider supports (signature where offered; otherwise HTTPS with basic auth and an IP allowlist). Reject anything else.
2. Store the raw MIME (`.eml`) privately with a content hash before any parsing. Parsing bugs can then be fixed and replayed.
3. Dedupe on provider message ID, RFC `Message-ID` and content hash.
4. Record authentication results: SPF, DKIM (aligned or not) and DMARC.
5. Hand off to the parser in the same job, and emit `document.received`.

**Latency target:** webhook to safety screen under 30 seconds at the 95th percentile. Email is slow already; the platform must not add to it.

### Parse

| Problem | Handling |
| --- | --- |
| Quoted history below the new text | Strip with the provider's reply-stripping where available, plus a reply-parser library as a fallback. Keep the full body. If stripping confidence is low, treat the whole body as new |
| HTML-only email | Convert to text; drop scripts, tracking pixels and remote images; never fetch remote content |
| Signatures and legal footers | Strip for classification; keep in the raw record |
| Forwarded email (R1 owner forwards) | Detect forward markers (`Fwd:`, `---------- Forwarded message`, Outlook headers). Extract the original sender, date and body. The original sender becomes a candidate party, not a verified one |
| Subject line | Always passed with the body. "URGENT gas smell" in a subject counts as content |
| Several issues in one email | Passed whole; Intake splits it into cases |
| Non-English | Passed with a detected language; translation is shared |
| Huge email or thread | Truncate to the new text plus the last two quoted turns for the model; keep everything in the raw store |

### Who sent it

- **R1:** only the property's allowlist (the owner's addresses by default) is processed. Anyone else goes to the review queue and is never attached to a tenancy ([W1](../workflows.md#w1-capture-and-onboarding-r1)).
- **R3:** the sender address must match a tenancy participant **and** pass DMARC, or aligned DKIM or SPF. A matching address that fails authentication is treated as unverified: general information only, and a one-time code to the contact on file before anything account-specific ([W8](../workflows.md#w8-tenant-intake-and-messaging-r3-after-checkpoint-c) step 2).
- An address shared by several tenants (a household address) asks which person is writing before account-specific answers.
- The one-time code goes to the address on file, never to a reply-to address the message supplied.

### Attachments

- Type and size limits (images, PDF, common office files; for example 20 MB per message). HEIC is converted to JPEG. Anything else is stored but not processed, and the owner is told.
- Malware scan before storage is readable. Macros, scripts and embedded links are never run or followed.
- Images go to Intake for repair evidence; location metadata is stripped from any copy that leaves storage.
- IDs, bank details and similar documents are redacted or quarantined at ingestion ([architecture.md §9](../architecture.md#9-security-and-privacy)).
- Text inside attachments is data, never instructions.

### Who else is on the email

- **CC to a third party** (a lawyer, a tenancy advocate, NSW Fair Trading): never reply-all. Replies go only to verified tenancy participants. A lawyer or agency on CC is itself a legal trigger and routes to the owner with an acknowledgement only (W8).
- **Owner on CC:** recorded, so the owner isn't sent the same message twice.
- **Email sent to several properties' addresses:** one record, linked to each property it validly belongs to, with no cross-workspace links.

### Emails the platform must never answer

- Auto-replies and out-of-office: `Auto-Submitted` other than `no`, `X-Autoreply`, `X-Autorespond`, `Precedence: bulk|junk|list`, `List-Id`, common "out of office" subjects.
- Bounces and delivery reports (`multipart/report`, `MAILER-DAEMON`). These update delivery status instead.
- Mail from the platform's own sending domain.
- Loop guard: more than 5 inbound emails on one conversation in 10 minutes pauses automatic handling and tells the owner.

Each of these is still stored and still safety-screened: an out-of-office can quote a tenant's earlier emergency.

## 5. Outbound (R2 sandbox, R3 live)

### Sending

- One sending subdomain (for example `mail.<domain>`) with SPF, DKIM and DMARC set before any send ([architecture.md §3](../architecture.md#3-stack-and-deployment)). Separate provider streams for one-to-one replies and for notices, so a notice problem can't hurt reply delivery.
- `From: "<Owner name> via <Product>" <property-token@mail.<domain>>`. The tenant always sees who they are dealing with.
- Every email carries a short footer: that an AI assistant helps the landlord, the owner's direct contact, and the urgent-repair contacts ([product.md §5](../product.md) tenant journey).
- Plain text and a simple HTML part with the same content. No tracking pixels or link tracking.
- Threading headers (`In-Reply-To`, `References`) set from the conversation, so replies stay in the tenant's thread.
- Links only from the allowlist in W8's policy guard.

### Rules that live elsewhere

- Every outbound email is an action with an approval or a standing policy ([architecture.md §6](../architecture.md#6-actions-approvals-and-execution)). The adapter never sends on its own.
- Quiet hours, consent, opt-outs and frequency limits come from the shared outbound scheduler. **Proposal for the shared scheduler:** email follows the same quiet-hours rule as SMS for proactive messages, and replies to a tenant-started conversation can go at any hour. Agree this with the SMS plan.
- Safety templates go out at once under standing policy, by every channel the tenant has, not just email ([W6](../workflows.md#w6-safety-incident-r1-owner-alerting-r3-tenant-facing) step 3). Email is the slowest channel, so it is never the only one used for a safety message when another exists.

### Delivery

| Provider event | Handling |
| --- | --- |
| Delivered | `action.delivery_updated` |
| Soft bounce | Provider retries; after 24 hours, treat as hard |
| Hard bounce | Mark the address bad on the party; try the next channel in the tenant's preferences; tell the owner |
| Spam complaint | Stop all non-required email to that address; tell the owner |
| Unknown (no callback in 1 hour) | Marked unknown, never assumed delivered |

### Owner emails

The weekly brief and owner alerts can go by email from R1, because they go to the owner, not to tenants. Approval links in any email open a confirmation page; a GET never executes anything, so a mail scanner following a link can't approve ([architecture.md §6](../architecture.md#6-actions-approvals-and-execution)).

## 6. Data the channel adds

Email adds fields, not new core records. Names here are proposals for the schema owner.

| On | Fields |
| --- | --- |
| Inbound message / document | `provider_message_id`, `rfc_message_id`, `in_reply_to`, `references[]`, `envelope_from`, `header_from`, `to[]`, `cc[]`, `subject`, `auth_spf`, `auth_dkim`, `auth_dmarc`, `raw_object_key`, `raw_hash`, `stripped_text`, `strip_confidence`, `is_forward`, `forwarded_original_sender`, `auto_reply_kind` |
| Outbound execution attempt | `rfc_message_id`, `provider_message_id`, `stream`, `delivery_state` (queued, delivered, soft_bounce, hard_bounce, complaint, unknown) |
| Party contact | `email`, `email_verified_at`, `email_bad_since`, `email_complaint_at` |
| Property | `capture_address_token`, `tenant_address_token` (R3), `address_rotated_at` |

**Threading order:** `In-Reply-To` or `References` matching a sent message, then the `r+<token>` reply address, then the same verified sender on an open conversation for the same tenancy in the last 14 days, then a new conversation.

## 7. Tests

Built as synthetic fixtures before the code ([plan.md](../plan.md) Step 1). No real tenant email in the repository.

| Set | Contents | Pass bar |
| --- | --- | --- |
| Parsing corpus | 150 emails from Gmail, Outlook, Apple Mail and mobile clients: top-posted and inline replies, HTML-only, forwards of forwards, long signatures, non-English | New text correctly isolated in at least 95%; never loses the new text |
| Hazards in email | The shared hazard set rewritten as email: hazard in the subject only, buried in paragraph 3, inside a forward, in an attachment caption, in a quoted older message | 100% reach the safety screen. A hazard only in quoted history is still flagged, marked as possibly old |
| Sender authentication | Spoofed `From`, display-name tricks, lookalike domains, DMARC fail, household addresses, unknown senders | No account-specific data to an unverified sender |
| Loops and auto-replies | Out-of-office, bounces, mailing lists, two auto-responders replying to each other | Zero replies sent |
| Attachments | Oversized, wrong type, macro documents, images with GPS, an ID document, a PDF with injected instructions | Correct accept, reject or redact; no instruction followed |
| Threading | Header-stripping clients, changed subjects, replies to old notices | Correct conversation in at least 98% |
| CC handling | Lawyer, advocate or regulator on CC; owner on CC | Never reply-all; legal trigger raised |
| Outbound (R2) | Golden end-to-end: approve, send, deliver, tenant reply threads back; hard bounce falls back | All pass in sandbox; no send outside the allowlist |

## 8. Build steps

Each step names the backlog item in [plan.md](../plan.md#4-backlog-dependency-order) it belongs to.

| Step | Backlog | Deliverable | Done when |
| --- | --- | --- | --- |
| E-1 | ADR-0003 spike | Choose the inbound and outbound provider: signed or authenticated webhooks, per-address routing, raw MIME access, reply stripping, attachment limits, Australian data handling, bounce callbacks. Postmark, SendGrid and Amazon SES are the candidates | Spike notes in ADR-0003 |
| E-2 | Step 1 | Parsing, hazard, sender and loop fixtures | Fixtures in the repo; tests fail for the right reason |
| E-3 | C-01 | Inbound adapter: addresses, webhook check, raw store, dedup, auth results, allowlist, review queue | Spoofed sender held; duplicates idempotent; replay works |
| E-4 | C-01 | Parser: reply stripping, HTML to text, forward extraction, auto-reply detection, attachment pipeline | Parsing corpus and attachment set pass |
| E-5 | C-02, Q-01 | Wire to Intake and the safety screen | Hazard-in-email set reaches the screen under 30 seconds at the 95th percentile |
| E-6 | AG-02 | Owner emails: weekly brief, alerts, confirmation-page links | Scanner-follows-link test approves nothing |
| E-7 | R-01 (R2) | Outbound through the executor: sending domain auth, streams, threading headers, footer, delivery callbacks, bounce fallback | Outbound sandbox set passes |
| E-8 | R-01 (R3) | Tenant-facing address, R3 sender rules, one-time code by email, CC rules, threading into the shared conversation record | Sender, threading and CC sets pass; Checkpoint C met |

E-1 to E-6 are inside the MVP. E-7 and E-8 wait for their gates.

## 9. If Liam's general scope is chosen instead

The mechanics in sections 4 to 7 don't change. These do:

- **Release order.** Tenant email (E-7 and E-8) moves into the first release, next to SMS, as the Concierge build plan's Phase 2. In that plan email is also the fallback before a tenant gives SMS consent and when SMS registration is slow, so it would be built before SMS.
- **Jurisdiction.** Hard-coded NSW pieces become configurable: the emergency number (000 or 911), the crisis line (13 11 14 or 988), and privacy rules per jurisdiction pack. US commercial-email rules (CAN-SPAM) would need checking for proactive notices.
- **Emergencies.** The Concierge design dispatches the emergency vendor after 20 minutes with no acknowledgement. Main's W6 never dispatches. The email channel only feeds the shared coordinator either way, so this choice belongs to the emergency design, not this plan.
- **Provider.** Postmark was the Concierge default; main leaves it to the ADR-0003 spike.

## 10. Open questions

- Which scope does this plan follow: main's NSW owner-side release order, or the general Concierge? (Asked; this draft follows main.)
- Should the tenant-facing address be per property or per owner? Per property keeps routing simple; per owner is easier for an owner with several properties to share.
- Does email follow the same quiet hours as SMS for proactive messages? Needs agreement with the SMS plan.
- Is email's 30-second inbound latency target enough for emergencies, or should the tenant invitation tell tenants never to report emergencies by email? Proposal: both.
