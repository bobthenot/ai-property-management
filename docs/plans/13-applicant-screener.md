# Plan 13: Applicant Screener

**Ask (Liam, 8 December 2026):** draft a plan for the Applicant Screener. **Starting point:** the original design, `docs/archive/2026-11-design-inputs/applicant-screener.md` (30 November). **Risk:** high: screening is the platform's highest legal risk (discrimination, privacy, credit-reporting rules) and holds the most sensitive data we will store. Nothing in this plan is used with real applicants until the real-data gate (TRI-001) and counsel review pass.

## Built (8 December 2026): a general screener

Liam (8 December): "make a general screener, we will FDE this per landlord". So no market's rules are built in: each property has its own criteria set, configured per landlord and published. The jurisdiction rules table below is **not** built; switching on for a market is done by configuring that landlord's criteria with counsel.

- Migration `20261211060000_applicant_screening.sql` and `src/modules/screening/`: criteria sets (draft, published, frozen), vacancies with an application link, the applicant's page (`/apply/...`, `/a/...`), documents in a private bucket, consent, a deterministic engine (pass, fail, needs review), the owner's decision with database-checked rules, notices.
- Not built: reading documents into draft facts with a model (slice 3), bureau checks, retention job.

## Two rules this plan keeps from the original

1. **A deterministic rules engine does the scoring.** Plain, versioned code applies the property's published criteria to verified facts. Same facts and same criteria version give the same result. The model never scores, ranks, recommends or judges an applicant.
2. **The owner decides every application.** Approve, approve with conditions, and deny are all the owner's tap, never automatic, including for applicants who pass everything (the original's open question 1, answered "always tap").

## What changes from the original design

The original was written for US law (FHA, FCRA, fair-chance rules) and assumed agents that don't exist yet. Since then:

- **Market:** ADR-0001 says NSW first; Sol's Triana pilot (PR #21) is in Spain; properties carry a `jurisdiction_code` (migration `20261207000000`). The screener must be jurisdiction-driven, and **only switched on for a jurisdiction once its rules row is filled and counsel-reviewed**. US-specific pieces (FCRA adverse action notices, fair-chance staging) become entries in that table, not code paths. NSW changed its rental application rules from 19 May 2025 (limits on what applicants can be asked for, and new personal-information protections) ([NSW Government](https://www.nsw.gov.au/housing-and-construction/renting-a-place-to-live/starting-a-residential-tenancy/finding-and-applying-for-a-rental-property)); Spain's GDPR rules limit credit-file checks. Counsel sets each jurisdiction's allowed fields.
- **No other agents to lean on yet:** there is no Leasing Marketer, no Compliance Agent and no bureau or ID vendor. The first build replaces them with: an owner-shared application link, code checks in place of the Compliance audit, and document upload in place of vendor checks.
- **Email is out for now** (Liam, 8 December). Applicant messages go by SMS (templated) and the application page, which holds the durable copy of every notice.

## Build in slices

### Slice 1: Criteria and the rules engine (no applicants yet)

- **Criteria sets** per property: income multiple (rent-to-income), rental history (references, past tribunal or court orders in a lookback), required documents, occupancy limit, and the conditions menu (larger bond within the legal cap, guarantor). Built from a platform default per jurisdiction that the owner adjusts.
- **Validation in code** against the jurisdiction rules row: blocks fields the jurisdiction bars (for example a credit score minimum, or asking for data NSW no longer allows), checks bond caps and lookbacks.
- Published sets are **immutable and versioned**, with a public link the owner can paste into a listing, so every applicant sees the same text.
- **Rules engine** (`src/modules/screening/engine.ts`, pure TypeScript, no I/O): input = verified facts + criteria version; output = one result per criterion (`pass`, `fail`, `needs_review`, `not_applicable`) with an explanation code, and a recommendation from a **fixed mapping table** (all pass → approve; curable fails → approve with conditions; other fails → deny; any `needs_review` → hold). Property-based tests prove determinism.

### Slice 2: Application page and documents

- Owner opens a vacancy (property + space + rent + date) and gets an application link (`/a/<token>`, same build as the job page: hashed token, POST-only, `noindex`, phone-first, `en`/`es`).
- Applicants (each adult, plus guarantor) enter only the fields the jurisdiction allows, upload documents to a private bucket (`application-documents`), and give **consent** to the checks listed, stored with the text version and time.
- **Completeness** in code; standard reminders at day 1, 3 and 5 by SMS, the same for everyone; closed as incomplete after 7 days (setting).
- Applications are queued in **completion order** and the owner sees them in that order.

### Slice 3: Reading documents into facts

- The model (through `governed-llm.ts`, under the model budget) extracts fields from pay slips, employment letters, bank statements and references, each with a page cite. Output is a **draft fact**; the owner confirms or corrects it with the document beside it. Only confirmed facts reach the engine.
- **Redaction filter** in code: the engine and the summary never see name, age, nationality, language, family status, disability, source of income where protected, or any free text. The voluntary demographics survey (if Liam wants one) lives in a separate table no agent can read.
- Tamper or mismatch signals become `needs_review` items explained in plain words. Nothing is labelled fraud.

### Slice 4: Packet and the owner's decision

- The **packet**: criterion results, evidence links, rule version, and a short model-written summary that may only restate engine output. A code checker compares every number and verdict in the summary with the engine's and drops the summary if anything differs (the owner then sees the results table only).
- The owner gets an owner inbox item of kind `screening_decision` (plans 8 and 14), reminders at 24 and 48 hours, backup after 48.
- **Constraints in place of a second reviewer** (from the original W4): a denial must cite criteria the engine marked failed; denying someone who passed every criterion is blocked unless the owner picks a non-screening reason from a fixed list (unit taken, applicant withdrew); any departure from the recommendation needs a written reason and is logged for review. Approve and deny use the one-time code from plan 14 (owner agent).
- Accommodation requests ("I have an assistance animal") in any words, on the page or by text, pause the decision: the queue won't accept a decision until the owner has handled it.

### Slice 5: Outcome notices

- Templates only, per jurisdiction and language, counsel-reviewed before switch-on. No model-written legal text.
- Sent as an SMS with a link to the notice on the application page (`outbound_actions` kind `applicant_message`, approved by the owner's decision itself, payload hash bound). The page keeps a downloadable copy.
- Approve → the owner's normal tenancy intake (existing `tenancies/intake` page) pre-filled from the application. Lease signing stays outside the agent for now.
- Everyone else in the queue is told when the place is taken, with the same template.

### Later (not in this plan's build)

- Credit or tenancy-database checks through a `ScreeningBureauAdapter` once a vendor is chosen per jurisdiction (NSW tenancy databases have their own listing and disclosure rules). Off by default.
- ID verification vendor, income verification via bank connection.
- Criminal-history checks: off, and only ever where the jurisdiction row allows, after a conditional offer, with an individual assessment.
- Fairness monitoring job and a Compliance Agent audit before the owner sees a packet.
- Applicants texting the SMS agent: the director treats a number linked only to an application as an applicant and answers from the application status in code; anything else is a hand-off.

## Schema and migration changes

Forward migration `20261211060000_applicant_screening.sql` (one migration, but slices can ship behind a feature flag):

- `screening_jurisdiction_rules` (jurisdiction_code, version, allowed_fields, banned_criteria, bond_cap, lookbacks, notice_templates ref, counsel_reviewed_at; screening is refused for a property whose jurisdiction has no reviewed row).
- `screening_criteria_sets` (immutable once published), `vacancies`, `applications`, `applicants`, `application_documents` (storage ref + SHA-256), `application_consents`, `application_facts` (draft / confirmed, evidence refs), `criterion_results`, `screening_packets`, `screening_decisions` (outcome, reason codes, departure reason, decided_by), `applicant_notices`, `application_events` (append-only).
- Private storage bucket `application-documents`; RLS: owners and editors of the workspace only; the agent runtime role (plan 4) can read documents for extraction and write draft facts, nothing else.
- `outbound_actions`: kind `applicant_message`, subject kind `application`.
- **Retention:** a scheduled job deletes documents and facts of applicants who were not housed after the jurisdiction's period (default 6 months for NSW and Spain until counsel sets it), keeping only the decision and notice record. This also answers part of audit H8 (no erasure).
- Readiness version bump.

## Tests

- Engine: property-based determinism; each criterion's pass/fail at the boundary (exactly 3× rent); mapping table; banned criteria rejected at publish.
- Redaction: a fact or summary input containing a name, age or nationality field fails the build-time type check and the runtime filter.
- Summary checker: a summary with a wrong number is dropped.
- Decision rules: deny with no failed criterion and no allowed reason is refused by the command; approve without the one-time code is refused.
- pgTAP: RLS for every table and the bucket; agent role cannot write decisions; published criteria immutable.
- Acceptance: synthetic vacancy → two applications → owner confirms facts → packets → owner approves one, the other is notified → tenancy intake pre-filled.

## Open questions

1. Which jurisdiction is switched on first: NSW (ADR-0001) or Spain (Triana pilot)? Each needs counsel review of the rules row and templates.
2. Does Liam want the voluntary demographics survey for fairness checks, or rely on outside testing?
3. Applicant-paid vs landlord-paid checks, once a vendor is chosen (later slice).
4. Co-living (ADR-0012): is a room vacancy screened against the whole house's criteria, or per room?
