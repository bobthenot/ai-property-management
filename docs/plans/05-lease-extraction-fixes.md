# Plan 5: Lease extraction fixes

**Ledger:** Phase 2 §10 item 1 (run the real lease reader). **Risk:** medium (no new member-facing behaviour; one small table). **Test lease:** the signed 2434 Fulton lease, extracted on the local database only. Its content never goes in git; only counts and costs are recorded here.

## Goal

Make the real lease reader cheap and complete enough to run on every uploaded lease under the $2-per-call budget:

1. Split the lease into sections **in code**; the model only tags each section with topics.
2. Extract rules **over chunks of the lease**, once each, instead of 7 topic passes that each resend the whole lease. Give the model an example line, and dedupe the results.
3. Fix key-term wording: grace period, garbled late-fee clauses, and names.
4. Collapse whitespace so the whole lease fits comfortably under 100k tokens for Haiku 5.5.
5. Warn when no sections come back, and keep the raw model output for diagnosis.

## Current state on main

- `src/intelligence/lease-intake-worker.ts` runs three extractors on the whole document: `extractLeaseTerms` (`lease-terms.ts`, 4,000 output tokens), `extractLeaseSections` (`lease-sections.ts`, 32,000 output tokens) and `extractLeaseRules` (`lease-rules.ts`).
- **Sections:** the prompt asks the model to write `SECTION | clause | heading | topics | <full text>`. The model rewrites the whole lease as output, so a long lease runs out of output room.
- **Rules:** `TOPIC_GROUPS` makes 7 passes (rent and deposit; utilities and insurance; pets, guests, subletting, smoking; noise, shared spaces, parking; alterations, entry, move-out; repairs; other), each with the whole lease as a cached document and up to 32,000 output tokens.
- **Terms:** hints in `src/integrations/contracts/lease-terms.ts`. `grace_period_days` says "how many days after the due date rent may be paid before it is late or a late fee applies"; `tenant_names` says "full names of every tenant who signs".
- **Budget:** `governed-llm.ts` reserves the worst case before each call. PDFs are priced at 150 tokens per KB of decoded bytes, so a PDF lease reserves far more than its text (the Fulton PDF came to about $3.30, over the $2 cap).
- `extraction_runs.warnings` (jsonb) exists but nothing writes a "no sections" warning, and raw model output is not kept.

**7 December test on Fulton (text copy, local database):**

| Model | Cost | Rules | Terms | Sections |
|---|---|---|---|---|
| Sonnet 5.5 | $3.39 | 373 | 13 of 15 | truncated at about 36% |
| Haiku 5.5 | $0.92 | 334 | not recorded | 0 |

## Design

### 1. Normalise the text first (code)

- **PDF to text in code** (for example `pdfjs-dist`), keeping page numbers. The model then gets text, which is priced at text rates and reserves far less than the PDF. A scanned PDF with no text layer is flagged `needs_ocr` and not sent (OCR is a later item).
- **Collapse whitespace**: runs of spaces and tabs to one space, three or more newlines to two, strip page headers and footers that repeat on every page. Keep a map from normalised offsets back to the original page and line, so citations still point at the source.
- Refuse (warning `too_long`) a lease above a fixed size, for example 100k tokens by the model's own token counter, rather than truncating silently.

### 2. Sections split in code, tagged by the model

- `splitSections(text)` finds headings: numbered clauses (`1.`, `12.3`, `(a)`), `CLAUSE`/`SECTION` words, all-caps lines, and the Spanish forms (`Cláusula`, `PRIMERA`, `SEGUNDA`, ...). It returns sections with a key, clause number, heading, body and locators.
- Fallback: if fewer than 5 headings are found, split on blank-line paragraphs into blocks of about 1,500 characters, never mid-sentence.
- The model gets a numbered list of section headings with their first 300 characters, and answers one line per section: `TAG | <section_key> | <topic>, <topic>`. Output is small (a few tokens per section), so it can't truncate.
- `lease_sections.body` is the code's verbatim text, never the model's copy.

### 3. Rules over chunks, once each

- Group consecutive sections into chunks of about 8k tokens (never splitting a section unless it alone is bigger).
- One call per chunk, covering all topics, with the section tags from step 2 as hints. The prompt includes one worked example line in the exact output format, for instance `RULE | pets | requires_consent | Pets need the landlord's written consent | "<quote>"`.
- Each chunk goes to the model once, so the input cost is about one copy of the lease plus the prompt per chunk, instead of seven copies.
- **Dedupe** across chunks in code: same topic and effect, and either the same quoted passage (overlapping locators) or near-identical statements after normalising case, punctuation and numbers. Keep the one with the longest quote.
- Keep `MAX_OTHER_RULES` as a per-chunk cap for `other`.

### 4. Key-term wording fixes

In `lease-terms.ts` (`termsPrompt`) and the hints in `src/integrations/contracts/lease-terms.ts`:

- `grace_period_days`: "If a late fee or interest applies as soon as rent is unpaid on the due date, write 0. Write NOT_STATED only if the lease says nothing about when rent becomes late."
- `late_fee` and `late_fee_amount`: "If the late-fee clause is garbled or contradictory but the lease has a summary table of key terms, use the table's value and cite it. Write UNCLEAR only if neither gives a usable value."
- `tenant_names`, `landlord_names`, `agent_name`: "Copy names exactly as printed in the parties section at the start of the lease, not from signature blocks or later clauses."
- Terms run on the normalised text, and the summary table (usually on the first pages) is always in the first chunk.

### 5. Warnings and raw output

- If tagging returns zero sections, or code finds fewer than 5, add `no_sections` (or `few_sections`) to `extraction_runs.warnings`, and show it on the owner's review page. The run still saves terms and rules.
- Store each model call's raw output in a new private table (see below) so a bad run can be diagnosed without rerunning a paid call. Lease content stays in Supabase, never in git or logs.

### 6. Model choice

Keep `LEASE_EXTRACT_MODEL` and allow a per-pass override (`LEASE_TAG_MODEL`, `LEASE_RULES_MODEL`, `LEASE_TERMS_MODEL`). After the fixes, rerun Fulton on Haiku 5.5 and Sonnet 5.5 and compare rules found, terms correct (of 15) and cost. Default to Haiku 5.5 for tagging and rules if it matches Sonnet within a few percent on rules and all 15 terms; terms can stay on Sonnet (one small call).

## Schema and migration changes

Forward migration `2026120905xxxx_extraction_raw_outputs.sql`:

- `private.extraction_raw_outputs (id, workspace_id, property_id, extraction_run_id, pass text, chunk_index int, model text, output text, input_tokens int, output_tokens int, cost_micros bigint, created_at)`. Not readable by members; written by `agent_save_extraction_output` (agent runtime, scoped per plan 4); purged after 30 days by the existing purge pattern.
- No change to `lease_sections` or `lease_rules` columns. Extractor versions move to `lease-sections-extractor@0.2` and `lease-rules-extractor@0.3`, recorded per run as today.
- Readiness version bump.

## Tests

- Unit (synthetic leases only, in `tests/fixtures`): the splitter finds every heading in an English and a Spanish synthetic lease; the paragraph fallback never splits a sentence; whitespace collapse keeps citations pointing to the right page; dedupe merges duplicates and keeps distinct rules; the reservation for a 40-page text lease on Haiku is under $2.
- Unit: the new term hints parse; `0` is accepted for the grace period.
- Fake reader (`fake-lease-model.ts`) updated to the new tag and chunk formats, so `lease:worker -- --fake` and the acceptance scenario still pass.
- Real run, local only, on Fulton with each model. Record counts and costs in this doc (not content). Pass criteria: sections complete (no truncation), 15 of 15 terms or each miss explained, rules within 10% of the Sonnet baseline, cost under $1 on Haiku.

## Open questions

1. Which PDF text library? `pdfjs-dist` is the default; check it on the Fulton PDF's layout.
2. Should the owner see a "sections look incomplete" warning, or only the founders?
3. How long to keep raw outputs: 30 days like raw message payloads?

## Overlap with Sol's PR #21

None in code. Sol's TRI-002 (an activated agreement keeps each term's source passage) depends on citations staying accurate, which the offset map in step 1 protects. Sol's "accepted for now" note that agent-extracted rule sets are marked verified (phase-2 §7) is unchanged here.
