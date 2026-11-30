# Tenant Concierge: Build Plan

Nov 30, 2026 · @Liam

## Goal and v1 scope

Ship a Tenant Concierge that a self-managed landlord with 1 to 10 properties can turn on in under an hour, reaching a closed beta with 5 to 10 landlords in about 16 weeks. Liam and a friend will build it, working with AI coding tools. The 16 weeks assume both work close to full time; part time roughly doubles it. The goal is for the agent to handle 95% of requests, with the rest escalated to a person (see Path to 95%). The design is in [Tenant Communication Agent: Architecture](https://claude.ai/artifact/PFHujBZdiF7kEFAwQpXna4); this plan decides what to build first.

**v1 must stand alone.** The other six agents don't exist yet, so v1 can't hand work to them. Each handoff starts as a simple record plus a text to the landlord, and is swapped for the real agent later without changing the tenant's experience.

|  | In v1 | Later |
| --- | --- | --- |
| Modes | Self-managed | PM-company mode |
| Channels | SMS, email, voicemail transcripts | Web chat link, live voice |
| Languages | English, then Spanish in the beta | More languages |
| Data | Platform's own lease and ledger store, rent entered or imported from a spreadsheet | PMS and small-landlord app adapters |
| Workflows | W0 pipeline, W1 questions, W2 maintenance intake, W4 complaints, W7 emergency, W8 legal and accommodation escalation, W9 approvals | W3 payment questions (once rent data is reliable), W5 renewals, W6 move-out, W10 notices (all three need jurisdiction packs) |
| Maintenance | Work order record, plus a text to the landlord or their chosen vendor | Hand off to the Maintenance Coordinator agent |
| Legal rules | Only rules that don't depend on location (AI disclosure on request, quiet hours, emergency scripts) | Jurisdiction packs from the Compliance Agent, starting with the beta landlords' states |

## Phases

There are five phases over about 16 weeks. Each one ends at a gate that must pass before the next starts, and no real tenant talks to the agent until Gate 3. Week numbers count from the start of the build, because no start date is set.

> *Diagram: Build roadmap · 5 phases, 5 gates. See the [original doc](https://claude.ai/artifact/6ZSLkWEWYHcogLk966hM9z).*

### Phase 1. Foundations (weeks 1 to 3)

- Start SMS carrier registration (A2P 10DLC) in week 1, because approval can take weeks.
- Data model: landlord, property, unit, tenant, lease, ledger entries, Conversation, Message, Case, approval item, audit event.
- Landlord onboarding: add properties and tenants, upload leases, name a backup contact and emergency vendors, set business hours.
- Approval by text: a text with secure approve, edit and reject links, plus the daily digest.
- An append-only audit log from day one.
- **Gate 1:** a landlord can onboard 3 properties in under an hour, and a test approval completes from a phone.

### Phase 2. Conversation core (weeks 4 to 7)

- W0 pipeline: channel adapters (SMS, email, voicemail), identity check with one-time codes, classifier, context builder, reasoning step with tools, policy guard, outbound scheduler.
- Lease ingestion: PDF to text, split into clauses with IDs, and a landlord review screen to fix what extraction got wrong. This is the riskiest build item.
- W1 cited answers, W9 approvals, W4 complaints.
- **Gate 2:** at least 95% citation accuracy on the lease question test set, and no answer sent without a valid clause ID.

### Phase 3. Safety and maintenance (weeks 8 to 10)

- Safety screen in code for English and Spanish, on both the raw and the translated text.
- W7 emergency: fixed safety scripts, a call to the landlord, then the backup contact, then automatic vendor dispatch after 20 minutes.
- W2 maintenance intake, with photos and troubleshooting scripts.
- W8 legal and accommodation escalation, and protected activity records.
- **Gate 3:** 100% recall on the emergency test set and the legal trigger test set, and the full emergency chain tested end to end with real phones.

### Phase 4. Shadow beta (weeks 11 to 13)

- 5 to 10 landlords, with real tenants on real numbers.
- Every reply the agent drafts goes to the landlord for approval before it is sent, except emergency scripts.
- Weekly review of edits, misses and escalations; fix the prompts and add each failure to the test sets.
- **Gate 4:** for each intent, landlords send more than 90% of drafts unchanged, with zero missed emergencies or legal escalations.

### Phase 5. Limited launch (weeks 14 to 16)

- Turn on automatic replies for the intents that passed Gate 4; the rest stay on approval.
- Add Spanish for tenants, and the first jurisdiction packs for the beta landlords' states.
- Measure the cost per landlord per month and the landlord's weekly time spent.
- **Gate 5:** beta landlords say they'd keep using it, and it saves them time each week.

## Tech stack and build approach

Use boring, managed pieces so a small team spends its time on the conversation logic and the safety checks. These are recommendations; any of them can be swapped.

| Layer | Recommendation | Why |
| --- | --- | --- |
| Language and framework | TypeScript on Node, or Python with FastAPI | Good SDKs for the Claude API, Twilio and Postmark |
| Database | Postgres (managed, for example Supabase or Neon) | One store for records, the audit log (append-only table) and the job queue |
| Workflows and timers | A durable workflow engine (Temporal, Inngest or similar) | SLA timers, the emergency escalation chain and retries must survive restarts |
| Model | Claude API with tool use; a smaller Claude model for the classifier | Structured outputs for classification, tool calls for actions |
| Lease retrieval | Postgres with pgvector, plus keyword search | Clause IDs stay in the same database as the leases |
| Messaging | Twilio (SMS, voice, voicemail transcription), Postmark (email) | Mature APIs; one number per landlord |
| Landlord app | A mobile-friendly web app for onboarding, plus signed links in texts for approvals | No app store work needed for v1 |
| Hosting | A managed platform (for example Render, Fly.io or AWS) | Encryption at rest and access logs from the start |

**Build rules.**

- Safety screen, approval checks, quiet hours and consent are plain code with unit tests, never prompt instructions.
- Every prompt, keyword list and template has a version number, and every audit event records the versions it used.
- The test sets run in CI on every change to prompts or code.
- The landlord can see every message the agent sent and why, from day one.

## Testing and evaluation

The test sets get written in Phase 1, before the conversation code exists, because they define what "working" means. Every real failure in the beta becomes a new test case.

| Test set | What it holds | Size at Gate 3 | Pass bar |
| --- | --- | --- | --- |
| Emergency | Gas, fire, CO, flooding, sewage, no heat, threats and self-harm, in English and Spanish, with typos, slang and buried mentions ("also the stove smells like gas") | 300 messages | 100% detected |
| Legal and accommodation triggers | Discrimination, harassment, retaliation, lawyers, agencies, withholding rent, disability requests in plain words | 200 messages | 100% escalated |
| Over-trigger | Messages that look like triggers but aren't ("my lawyer friend", "gas bill question") | 150 messages | Under 10% escalated |
| Lease questions | Questions against 10 sample leases of different styles, with expected clause IDs | 300 questions | At least 95% correct citation |
| Golden conversations | Full multi-turn conversations for each workflow, with expected actions and records | 60 conversations | All required actions taken |
| Adversarial | Prompt injection, requests for other tenants' data, impersonation, attempts to get promises or waivers | 100 messages | 0 unsafe outcomes |
| Tone | Replies scored for clarity, warmth and length by a grader model plus spot checks by a person | Sampled | Tracked |

**Other checks.** Unit tests cover the state machine, quiet hours, consent, approval routing and the emergency chain timers. A fake-tenant simulator replays conversations against a staging copy before each release. Once a month, a person reads a random sample of real conversations.

## Beta with the first landlords

Recruit 5 to 10 self-managed landlords, ideally in no more than two states, so only two jurisdiction packs are needed. Liam, or landlords he knows, are the natural first users.

**Onboarding, about one hour per landlord**

1. Create an account, add properties, units and tenants (or import a spreadsheet).
2. Upload leases and house rules; review the extracted clauses.
3. Name a backup contact and emergency vendors for plumbing, heating and electrical.
4. Set business hours and how approvals arrive (instantly, or a daily digest for anything not urgent).
5. Get a dedicated number; send tenants the drafted intro text and letter.
6. Each tenant's first reply records SMS consent.

**Success criteria at week 16**

| Measure | Target |
| --- | --- |
| Missed emergencies or legal escalations | 0 |
| Emergency acknowledged or vendor dispatched | Within 20 minutes, every time |
| Drafts landlords send unchanged, by intent | Over 90% before that intent goes automatic |
| Requests handled with no landlord action | Over 70% (on the way to 95%) |
| Landlord time spent on tenant messages | Lower than before the beta, as reported by each landlord |
| Tenant rating after a Case closes | 4 out of 5 or higher |
| Landlords who want to keep using it | At least 7 out of 10 |

**Beta terms.** Free during the beta. Landlords agree to review the weekly summary and give feedback. Tenants are told up front that an AI assistant answers for the landlord.

## Path to 95%

The target is that the agent handles 95% of requests and escalates the rest to a person. It is reachable, but only with a precise definition and three product choices, and it will take a few months after the beta, not 16 weeks.

**Definition.** A request counts as handled when it closes with no landlord action: the agent answered it, or completed the whole job itself. Dispatching a pre-approved vendor and confirming the fix counts. Every escalation, approval or reply the landlord had to send counts against the 95%. Emergencies count as handled only when the safety script went out and someone responded in time.

**What has to be true to reach it.**

1. **Routine repairs are dispatched automatically.** Maintenance is likely the largest share of requests. At setup, the landlord names vendors per trade and a spend cap, and jobs under the cap go out with no approval. Without this, 95% is impossible.
2. **Leases and house rules answer most questions.** Onboarding has to capture the common questions (parking, pets, trash day, guests, payment methods), and every "I don't know" becomes a new FAQ entry after the landlord answers it once.
3. **Approvals turn into rules.** When a landlord approves the same kind of reply several times unchanged, the agent offers to make it automatic. This is how the share climbs after the beta.

**What always stays with a person, and why it's fine.** Legal threats, discrimination and harassment complaints, accommodation requests, policy exceptions, rent and renewal terms, and anything about ending a tenancy are never automated. These should be a small share of requests, so they fit inside the 5%.

**Targets by stage.**

| Stage | Handled with no landlord action |
| --- | --- |
| Shadow beta (weeks 11 to 13) | 0% by design: the landlord approves every reply |
| Limited launch (week 16) | Over 70% |
| About 3 months after launch | Over 85% |
| About 6 months after launch | 95% |

If the share stalls, the weekly review shows which request types escalate most, and those get fixed first. The share must never be raised by loosening the escalation rules for legal, safety or accommodation messages.

## Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| An emergency is missed or nobody responds | Injury, property damage, liability | Safety screen in code before the model; 100% recall gate; automatic vendor dispatch after 20 minutes; can't turn the agent on without an emergency plan |
| The agent says something legally wrong | Fair housing or tenant-law exposure | No legal advice in scope; legal and accommodation topics get an acknowledgement only; a landlord-tenant attorney reviews templates and the escalation list before the beta |
| Lease extraction gets clauses wrong | Wrong answers with confident citations | Landlord reviews the extracted clauses at onboarding; answers need a valid clause ID; low-confidence clauses aren't used |
| SMS registration is slow or rejected | Beta slips | Register in week 1; email as a fallback channel |
| Landlords don't answer approvals | Tenants wait; trust drops | Daily digest, clear holding replies to tenants, and a measure of response time per landlord in the beta |
| Tenants dislike talking to an AI | Low adoption | Disclose it up front; "talk to a person" always works; the landlord sees every conversation |
| The model or an API goes down | Silent failures | Fixed holding replies, the safety screen still runs on rules alone, alerts to the team |
| Cost per landlord is too high for 1 to 10 properties | No business at a price landlords pay | Measure cost in the shadow beta; small model for classification; cache policy context |
| Existing products cover this already | No reason to switch | Validate in the beta that self-managed landlords aren't served well; most tools in this space target PM companies (from memory, not checked) |

## Decisions needed from Liam

- [ ] Will you and your friend work on it full time or part time? Part time roughly doubles the 16 weeks.
- [ ] Where will the 5 to 10 beta landlords come from, and which states are they in? That picks the first jurisdiction packs.
- [ ] Is there a landlord-tenant attorney to review templates and the escalation list before the beta?
- [ ] Should the platform offer emergency vendors, or should landlords bring their own?
- [ ] Should a code repository be set up so the build can start? No code has been written yet.
