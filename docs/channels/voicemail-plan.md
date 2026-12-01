# Voicemail channel: build plan

1 December 2026 · Status: **Draft for review**. Ships in the first tenant-facing release (see [section 1](#1-release-placement-and-the-scope-question))

This plan covers one channel of the tenant communication agent (the Tenant Concierge): a tenant phones the property's number, leaves a voicemail, and the platform turns that recording into a tenant message that the shared pipeline handles like any other. SMS and email have their own plans in this folder. This plan defines only what is specific to voice; everything shared is linked, not redefined.

**Source designs:** the archived Concierge design ([tenant-concierge.md](../archive/2026-11-design-inputs/tenant-concierge.md), components, W0 and W7) and build plan ([tenant-concierge-build-plan.md](../archive/2026-11-design-inputs/tenant-concierge-build-plan.md), Phases 2 and 3), mapped onto the current base in `docs/`.

## 1. Release placement and the scope question

The base on `main` and Liam's original Concierge design disagreed on scope:

| | Base on `main` | Liam's Concierge design (archive) |
| --- | --- | --- |
| Market | NSW only ([ADR-0001](../decisions/ADR-0001-market.md), accepted) | Any jurisdiction, configurable |
| Tenant messaging | None until R3, after Checkpoint C ([ADR-0002](../decisions/ADR-0002-edge-and-first-release.md)); R3 is email only | v1 talks to tenants over SMS, email and voicemail |
| Voice | Explicitly excluded from R3 ([product.md §6](../product.md#6-release-scope)) | In v1 as voicemail transcripts; live voice later |
| Emergency outcome | Alerts owner and backup; **never dispatches** ([workflows.md W6](../workflows.md#w6-safety-incident-r1-owner-alerting-r3-tenant-facing)) | Auto-dispatches the pre-approved emergency vendor after 20 minutes |
| Emergency numbers | 000; reviewed Australian crisis line (Lifeline 13 11 14) | 911 and 988 (US) |

**Decision (Liam, 1 December 2026): tenant-facing now.** Recorded in ADR-0008 (`docs/decisions/ADR-0008-tenant-facing-channels.md`, PR #3; Proposed until both founders sign). Voicemail is a tenant-facing channel in the MVP build, alongside SMS and email, as in the archived build plan. Two limits come with it:

- **Building is not sending.** The voice adapter runs against fake and sandbox telephony and speech-to-text providers until the Checkpoint C safeguards in [plan.md §3](../plan.md#3-checkpoints) are met. No real tenant calls the number before then, and not before Gate V3 below.
- **The market stays NSW** ([ADR-0001](../decisions/ADR-0001-market.md)): 000, and Lifeline 13 11 14 for self-harm. Emergency and crisis numbers and the recording-consent rule are still stored as per-jurisdiction settings, not hard-coded.

**Goal.** Liam's target is 95% of requests handled with no owner action. Voicemail counts toward it like any other channel, but never by loosening safety, legal or accommodation escalation: a low-confidence transcript always goes to the owner, even though that costs handled share.

**Emergency outcome.** This channel only raises `safety.flagged`. Whether the incident coordinator ever auto-dispatches a vendor (Liam's design) or only alerts (W6 on `main`) is decided there, not here.

## 2. Scope

**In:**

- Inbound calls to the property's number go to a short fixed greeting, then a recording.
- A keypress for emergencies at the start of the greeting that rings the owner, then the backup, live.
- Transcription with confidence scores and language detection.
- Normalising the voicemail into one inbound tenant message, with the audio kept as evidence.
- Voice-specific safety handling (transcripts are noisy, so the screen is tuned to over-trigger).
- The reply to a voicemail goes out on the tenant's text or email channel; voicemail has no outbound path.
- Hang-ups and empty recordings.

**Out:**

- Live voice AI (an agent that talks on the call). Kept as a later option; it needs its own safety case.
- Outbound calls from the platform to tenants. The only calls the platform places are the safety incident's alerts to the owner and backup, which belong to W6, not this channel.
- Call forwarding as a general feature (only the emergency keypress bridges a call).
- Voicemails from tradies, agencies and strata managers. They can be captured the same way later; v1 tags them `non_tenant` and routes them to the owner.

## 3. Shared pieces this channel uses (not redefined here)

| Shared piece | Defined in | What voicemail does with it |
| --- | --- | --- |
| Inbound tenant pipeline (verify, identity, safety, classify, draft, guard, approve, send) | [workflows.md W8](../workflows.md#w8-tenant-intake-and-messaging-r3-after-checkpoint-c) (archive: Concierge W0) | Hands it a normalised message at step 1; everything after is shared |
| Capture of forwarded items | [workflows.md W1](../workflows.md#w1-capture-and-onboarding-r1) | Not used at launch; an owner can still forward a voicemail file in |
| Safety screen and the single incident coordinator | [workflows.md W6](../workflows.md#w6-safety-incident-r1-owner-alerting-r3-tenant-facing), [intelligence.md §7](../intelligence.md#7-safety) | Raises `safety.flagged`; adds a voice-only trigger (the emergency keypress) |
| Front-door classification | Intake agent, [intelligence.md §1](../intelligence.md#1-the-seven-agents) | Unchanged; gets the transcript as text |
| Outbound sends, approvals, outbox | [architecture.md §6](../architecture.md#6-actions-approvals-and-execution) | Never sends on voice; replies are actions on another channel |
| Events | [architecture.md §7](../architecture.md#7-events) | Adds two event types (below) |
| Data model | [architecture.md §5](../architecture.md#5-data-model) | Adds one record (below) |

## 4. How a voicemail flows

```mermaid
flowchart TD
    A[Tenant calls property number] --> B[Fixed greeting: AI notice, recording notice,<br/>'danger to life: hang up and call 000',<br/>'press 9 for an urgent problem']
    B -->|Presses 9| C[Raise safety.flagged source=keypress<br/>Bridge call: owner, then backup]
    C -->|Nobody answers| D[Record a message anyway]
    B -->|No keypress| D
    D --> E[Recording complete webhook<br/>verify signature, store audio, dedupe]
    E --> F[Transcribe: text, confidence, language]
    F --> G[Normalise into one inbound message<br/>channel=voice, audio as evidence]
    G --> H[Shared pipeline: identity, safety screen,<br/>classify, draft, guard, approve]
    H --> I[Reply on tenant's text or email channel]
    F -->|Fails or low confidence| J[Owner alert with audio link<br/>tenant gets a holding message]
```

**Steps:**

1. **Greeting.** A fixed, reviewed recording, never generated text. It says the line is answered by an assistant for the owner, that the call is recorded, that anyone in danger should hang up and call 000, and that pressing 9 reaches the owner for an urgent problem. One greeting per language the property supports; English first. The greeting text is a versioned template.
2. **Emergency keypress (optional, on by default).** Pressing 9 raises `safety.flagged` at once, before any recording or transcription, and bridges the call to the owner's phone, then the backup's. W6 owns what happens next. If nobody answers, the caller is asked to leave a message, and that recording is linked to the same incident.
3. **Recording.** On Telnyx, up to 3 minutes, with silence trimming. The provider's recording-complete webhook is verified and the audio is copied into our own encrypted storage at once; we don't rely on the provider's copy.
4. **Transcription.** Speech-to-text returns text, per-word confidence, overall confidence and detected language. The provider and model are recorded on every transcript so results can be replayed.
5. **Normalise.** Build one inbound message: sender phone number, transcript as the body, the audio as a document with evidence, duration, confidence, language and whether 9 was pressed. Hand it to step 1 of W8.
6. **Shared pipeline.** Identity, the safety screen on the transcript, classification and drafting are unchanged.
7. **Reply.** Voicemail can't be answered in kind, so the reply is an action on the tenant's preferred text or email channel. If the caller is unknown or has no consented channel, the owner gets the case and a call-back suggestion; the platform does not text an unverified number with anything beyond a general acknowledgement.

## 5. What makes voice different, and how this plan handles it

| Problem | Handling |
| --- | --- |
| **Emergencies by phone.** People in a real emergency are more likely to call than text, and a voicemail is the slowest path. | The greeting tells them to call 000 first. The keypress raises the incident before anything is recorded. The recording is screened the moment it lands, before any model runs. |
| **Transcripts are wrong in exactly the words that matter.** "Gas" heard as "glass", "sparking" as "parking", accents, background alarms. | The safety screen runs on the transcript with a voice-specific keyword list that includes common mishearings, and on the provider's alternative transcripts when it gives them. A transcript under the confidence threshold (start at 0.75 overall) is never treated as safe: the owner is alerted with the audio link. For voice, over-triggering is the accepted cost. |
| **Caller ID is spoofable.** | A matching caller ID is a hint, not verification. Account-specific facts wait for the one-time code on a text or email channel, as in W8 step 2. |
| **No reply channel.** | Replies go to the tenant's consented text or email channel. A tenant with neither gets an owner call-back case. |
| **Recording consent.** | The greeting announces recording before it starts. Whether a notice is enough is a per-jurisdiction rule. Counsel confirms before launch. |
| **Audio is sensitive personal data.** | Encrypted at rest; never put into events or prompts (only the transcript is); default retention 90 days, then the audio is deleted and the transcript kept. Audio linked to a safety incident or a legal, discrimination or accommodation case is kept with that case. Retention is a workspace setting within the privacy programme. |
| **Hang-ups and empty recordings.** | Under 3 seconds or no speech: no case. From a known tenant, the owner's daily summary shows a missed call; if two arrive within 10 minutes, it alerts the owner, since repeated hang-ups can mean someone is in trouble. |
| **Multi-issue rambles.** | Same as text: the shared classifier splits them, and a safety issue is never dropped because a routine one scored higher. |
| **Long silences or a voicemail left by mistake.** | Silence trimming; a transcript with no words is handled as a hang-up. |

## 6. Data and events

**New record: `VOICEMAIL`** (module: cases; one per recording, linked to the inbound message it produced)

| Field | Notes |
| --- | --- |
| `id`, `workspace_id`, `property_id` | Composite keys as in architecture.md §5 |
| `provider_call_id`, `provider_recording_id` | Dedupe keys; a replayed webhook creates nothing new |
| `from_number`, `to_number` | E.164 |
| `received_at`, `duration_ms` | UTC instant |
| `audio_document_id` | Points to the `DOCUMENT` holding the encrypted audio |
| `transcript`, `transcript_confidence`, `language_detected` | Plus `stt_provider` and `stt_model_version` |
| `emergency_keypress` | true if 9 was pressed |
| `bridge_result` | none, owner_answered, backup_answered, no_answer |
| `outcome` | message_created, hang_up, transcription_failed, non_tenant |
| `audio_delete_after` | From the retention setting; cleared if a case holds the audio |

**New events** (added to the catalogue in `src/workflows/events.ts` when built)

| Event | Producer | Consumers |
| --- | --- | --- |
| `voicemail.received` | voice adapter | Transcription job |
| `voicemail.transcribed` | transcription job | Normaliser, then the shared pipeline |

Payloads carry the record ID only, never the transcript, as architecture.md §7 requires. The keypress uses the existing `safety.flagged` event with `source=keypress`.

## 7. Build phases

Phases are in order, each with a gate, and run alongside the SMS and email plans: V1 and V2 with the shared pipeline build, V3 with the safety work, V4 in the shared shadow beta. No real tenant calls the number before Gate V3 and Checkpoint C.

### V1. Transcription and test sets (no phone number needed)

- Choose the speech-to-text provider (spike below).
- Build the transcription job and the `VOICEMAIL` record with audio storage and retention.
- Build the voice test sets (section 8) before the pipeline code, because they define "working".
- **Gate V1:** word error rate measured on the test set; every safety keyword in the voice list is transcribed or caught by a mishearing variant in at least 98% of recordings, and all misses are known.

### V2. Normalise and screen

- Normaliser from `VOICEMAIL` to an inbound message.
- Voice keyword list and low-confidence rule in the shared safety screen.
- Hang-up and empty-recording handling.
- **Gate V2:** 100% of the emergency voicemail test set raises a safety incident (from the keyword or the low-confidence rule), with an over-trigger rate measured and reported.

### V3. Number, greeting and keypress

- Provision a number per property (or per owner), the greeting per language, and the keypress.
- Webhook verification, dedupe and audio copy.
- Emergency bridge to the owner, then the backup, hooked into W6.
- **Gate V3:** a live-phone drill: real calls on real phones for each emergency type, with the keypress, without it, with nobody answering, and with the model provider switched off. Every case raises the incident and alerts the owner.

### V4. Replies and shadow beta

- Replies on the tenant's text or email channel through the shared approval flow.
- Every non-template reply to a voicemail is owner-approved during the beta, as for the other channels.
- Weekly review of transcription misses; each becomes a test case.
- **Gate V4:** zero missed emergencies, and owners report the transcripts are good enough to act on without listening, for most messages.

## 8. Testing

| Test set | What it holds | Pass bar |
| --- | --- | --- |
| Emergency voicemails | At least 150 recordings: each emergency type in W6, real voices (founders, friends) plus synthetic speech, background noise (alarms, water, traffic, children), accents, mumbling, buried mentions ("also there's a smell of gas in the hall"), phone-quality audio | 100% raise an incident |
| Self-harm | Recordings that suggest self-harm in plain and indirect words | 100% go to a person with the crisis line; never a repair case |
| Mishearing pairs | Gas and glass, sparking and parking, flood and food, smoke and smoked | Every safety word caught |
| Over-trigger | Recordings that sound like triggers but aren't ("gas bill", "fire alarm test went fine") | Measured and reported; no bar at first |
| Routine | Repairs, questions, complaints, multi-issue rambles | Same classification results as the equivalent text |
| Edge cases | Hang-ups, silence, 3-minute monologues, wrong numbers, another language | Correct outcome per section 5 |
| Webhooks | Replayed, out-of-order, forged signatures, provider timeouts | No duplicates, nothing lost, forged rejected |

The emergency and self-harm sets run in CI on every change to the safety screen, the keyword lists, the transcription settings or the provider.

## 9. Failures

| Failure | Response |
| --- | --- |
| Transcription fails or times out (over 60 s) | Owner alerted with the audio link; tenant (if verified) gets a holding message; retried once |
| Transcript confidence below the threshold | Treated as a possible safety issue: owner alerted with the audio link, case opened as `needs_listening` |
| Audio copy from the provider fails | Retry with backoff; owner alerted after 5 minutes with the provider link; never silently dropped |
| Webhook replayed | Dedupe on provider IDs |
| Model provider down | Safety screen still runs on rules; holding message; queued for retry (W8 failure table) |
| Telephony provider down | The static safety page and the owner's direct number (W6) stay available; monitoring alerts the team |
| Bridge to owner and backup fails | W6's owner-unreachable timer takes over |

## 10. Spikes before committing to a provider (1 to 2 days each)

- **Telephony: Telnyx** (Liam, 1 December 2026), the same provider as SMS, so each property has one number for texts and calls. The spike confirms, on Telnyx: Australian numbers that take both voice and SMS and their identity and address rules, signed voice webhooks, keypress (DTMF) handling, call bridging to the owner and backup, recording, and a sandbox or test mode for the build. The backup is Plivo, as in the SMS plan (`docs/channels/sms-plan.md`, PR #4, which holds the comparison); if Telnyx fails one of these for NSW numbers, both channels move together so the number stays on one provider.
- **Speech-to-text:** compare Telnyx's built-in transcription with one dedicated provider on the emergency test set. Choose on safety-word recall first, then alternative transcripts, language detection, data location (in-region for each launch jurisdiction) and cost.
- **Cost:** per-minute cost of numbers, inbound calls, recording and transcription, per property per month at a few calls a month. Not yet measured.

## 11. Decisions needed

- [x] **Scope:** tenant-facing now; voicemail ships with SMS and email (Liam, 1 December 2026).
- [ ] **Base docs:** update ADR-0002 and product.md §6 to match the decision (separate change).
- [ ] **Emergency keypress:** on by default, as planned, or off until counsel reviews it?
- [ ] **Audio retention:** 90 days by default?
- [ ] **Live voice AI:** confirm it stays out until after a voicemail beta.
