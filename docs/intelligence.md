# Intelligence: property memory and the Property OS agents

> Proposed foundation priority: first establish the evidence-backed digital property and scoped domain services; later agents consume them. [Deployment intelligence ADR](decisions/ADR-0010-open-source-voice-adaptive-deployment.md) describes future internal and customer configuration interfaces, not a new production agent.

Property OS has two layers of intelligence:

1. **Property memory**: a persistent, verified record of everything about each property (documents, people, lease terms, assets, money, cases, deadlines and their timeline) with the source of every fact. It survives a change of agent or tenant, and it is what makes the agents useful.
2. **Agents**: AI workers that read the memory and each new event, then propose the next thing: a fact to record, a case to open, a deadline to start, a draft to send, an answer, an insight. **Agents propose; they never act on the world.** Code validates every proposal, the owner decides anything consequential, and a narrow executor (from R2) performs only approved, allowlisted actions.

The core invariant in [architecture.md](architecture.md) §1 governs everything here.

## 1. The seven agents

One runtime, seven roles. Each agent is a versioned definition (prompt, context spec, read-only tools, output schema, policy, evaluation suite), not a separate service.

| Agent | Job | Proposes | Release | Draws on (archived inputs) |
| --- | --- | --- | --- | --- |
| **Intake** | Front door for everything that arrives: forwarded emails, uploads, later tenant messages. Classifies each item, splits multi-issue messages, links to the right property, tenancy and case | `CASE_ROUTING` (open or update case, with intent and priority) | R1 | Tenant Concierge pipeline |
| **Records** | Reads leases, statements, agreements, invoices, quotes, strata notices and condition reports; extracts structured facts with page-level evidence; spots conflicts with what is already verified | `FACT_UPDATE` (proposed, never auto-verified for consequential fields) | R1 | New; Accounting statement check |
| **Deadlines** | Recognises events that start an NSW clock (pet application, smoke-alarm fault, urgent-repair receipt, planned rent increase) and explains each deadline and its consequence in plain English. **Code** computes the date | `OBLIGATION_TRIGGER` (rule key + triggering evidence); `EXPLANATION` | R1 | Compliance |
| **Repairs** | Suggests a triage tier, asks for missing information, drafts quote requests, reads tradie replies, reviews completion photos against the request, spots recurring faults and suggests capital fixes | `NEXT_STEP`, `DRAFT_MESSAGE`, `QUOTE_PARSE`, `COMPLETION_REVIEW`, `INSIGHT` | R1 (owner sends) | Maintenance Coordinator |
| **Money** | Explains statement reconciliations and findings, suggests expense categories, prepares questions for the agency and the year-end summary for the accountant. **Code** computes every figure | `FINDING_WORDING`, `CATEGORY_SUGGESTION`, `DRAFT_MESSAGE` | R1 | Accounting; Late Payments (deferred) |
| **Correspondence** | Drafts replies to tenants, tradies, strata managers and agencies in the owner's voice, grounded only in verified clauses and records. From R3 it runs the tenant conversation (identity check, acknowledgements, status updates) under the approval policy | `DRAFT_MESSAGE` | R1 drafts; R3 tenant-facing | Tenant Concierge |
| **Owner copilot** | "Ask your property": answers the owner's questions from property memory with citations; writes the weekly brief; surfaces insights (deadlines ahead, decisions waiting, fee drift, recurring faults, missing documents) | `OWNER_ANSWER`, `BRIEF`, `INSIGHT` | R1 | New |

**Not built:** leasing and listing, applicant screening, arrears chasing. Their archived designs stay as reference. No agent ever decides who gets housing, serves a notice or moves money.

Agents do not talk to each other. A handoff is a record (a case, a fact proposal, an obligation) that triggers the next agent through an event. For example, Intake opens a case, `case.opened` triggers Deadlines and Repairs, and their proposals land on the same case.

## 2. How an agent runs

```mermaid
flowchart LR
    E[Event: document.received, case.opened, owner question, schedule] --> C[Code builds scoped context]
    C --> A[Agent: model + read-only tools]
    A --> P[Typed proposal with evidence IDs]
    P --> V{Code validation: schema, evidence, policy}
    V -->|fails| R[Retry once with reason, then owner review]
    V -->|passes| L[Lands: fact proposal, case update, decision card, answer]
    L --> U[Owner confirms consequential items]
    A -.-> T[(Agent run record: versions, tools, cost, result)]
```

1. **Trigger.** An event, an owner question or a schedule.
2. **Context in code.** Scoped to one workspace and one property (and one case where relevant). Verified facts come first; unverified ones are labelled. Personal data is minimised to what the task needs. Document and message text is wrapped as untrusted data.
3. **Agent step.** The model with the agent's prompt and **read-only, scoped tools** (section 3). It is capped at a fixed number of tool calls, a time limit and a cost budget.
4. **Typed proposal.** Every output is one of the proposal types above, with evidence IDs, reasons and uncertainty. Free text is never acted on.
5. **Validation in code:**
   - The schema is valid.
   - Every claim cites evidence that exists in this workspace and actually supports it.
   - Every number matches a figure computed by code.
   - The policy guard passes: no legal advice, no promises about money or terms, no other tenant's data, links only from an allowlist.
6. **Landing:**
   - Low-risk facts (a tradie's phone number from their own email) can auto-apply with an undo.
   - Consequential facts (rent, dates, parties, fees, bond, bank details) wait for owner confirmation against the source.
   - Drafts become decision cards.
   - Answers are shown with their citations.
7. **Audit.** An `agent_run` row records the agent and prompt versions, model, tools called, input references, output, validation result, latency and cost.

```ts
interface AgentDefinition {
  id: 'intake' | 'records' | 'deadlines' | 'repairs' | 'money' | 'correspondence' | 'copilot';
  version: string;               // bumped on any prompt, tool or schema change
  triggers: EventType[];
  context: ContextSpec;          // which records, how much text, which PII fields are allowed
  tools: ReadOnlyToolId[];       // never a tool with side effects
  output: ZodSchema<AgentProposal>;
  policy: PolicyId;              // guard rules applied to every proposal
  limits: { maxToolCalls: number; timeoutMs: number; maxCostCents: number };
  evalSuite: string;             // must pass before a new version ships
}

type AgentProposal =
  | { type: 'CASE_ROUTING'; caseId?: string; intents: Intent[]; priority: Priority; evidenceIds: string[] }
  | { type: 'FACT_UPDATE'; entity: EntityRef; field: string; value: unknown; evidenceIds: string[]; consequential: boolean }
  | { type: 'OBLIGATION_TRIGGER'; ruleKey: string; triggerEvidenceId: string; caseId: string }
  | { type: 'NEXT_STEP'; caseId: string; step: CaseStep; reason: string; evidenceIds: string[] }
  | { type: 'DRAFT_MESSAGE'; caseId: string; recipientPartyId: string; body: string; citedIds: string[] }
  | { type: 'QUOTE_PARSE' | 'COMPLETION_REVIEW'; caseId: string; result: unknown; evidenceIds: string[] }
  | { type: 'FINDING_WORDING' | 'CATEGORY_SUGGESTION'; targetId: string; text: string; figureIds: string[] }
  | { type: 'OWNER_ANSWER' | 'BRIEF' | 'INSIGHT' | 'EXPLANATION'; text: string; citedIds: string[]; abstained: boolean };
```

## 3. Tools: read-only and scoped

Every tool is implemented on the server and is limited to the run's workspace and property. Each returns records with their IDs, so the agent can cite them. **No tool writes, sends, pays or changes state.** Writes happen only in domain services, after validation.

| Tool | Returns |
| --- | --- |
| `search_memory(query)` | Matching facts, evidence excerpts and timeline events for this property |
| `get_case(caseId)` | Case, state, parties, obligations, drafts, evidence |
| `get_lease_clause(topic)` | Verified clauses with clause IDs for the current lease version |
| `get_asset_history(assetId)` | Asset record, warranty and past repairs |
| `list_tradies(trade)` | The owner's tradies for a trade, with credential status |
| `get_rule(key)` | Rule value, citation, version and review status |
| `compute_deadline(ruleKey, triggerEvidenceId)` | Due date and inputs, computed by code |
| `get_figures(scope)` | Money figures with figure IDs, computed by code |
| `get_statement_lines(importId)` | Parsed lines with source locations |

Why read-only tools and not a fixed context dump: agents can look up exactly what they need (the clause about pets, the last three hot-water repairs) without the code having to predict it. That gives better answers with less personal data in each call. The risks are contained because:

- every tool is scoped to one property,
- nothing a tool returns can cause an action, and
- every proposal is checked against evidence before it lands.

## 4. Property memory

| Layer | What it holds |
| --- | --- |
| Documents | Originals, hashed and stored privately |
| Evidence | Page, region and excerpt that support a fact |
| Facts | Proposed or verified values with provenance, versioned (a lease change creates a new version; nothing is overwritten) |
| Timeline | Every event: documents received, messages, cases, deadlines, payments, decisions, each linked to its source |
| Views | Property record, money summary, open deadlines, asset health, agency performance; derived by code and rebuilt from the layers above |

Retrieval is exact first (by entity and field), then full-text over evidence excerpts. Semantic search (pgvector) is added only if evaluation shows it helps. Memory is exportable in full, belongs to the owner, and never crosses workspaces. The product improves across owners only through consented, redacted evaluation cases, never by training on customer data.

## 5. Owner copilot: "Ask your property"

Examples of what it must handle, and how:

| Question | How it answers |
| --- | --- |
| "When can I next raise the rent, and what notice do I need?" | `compute_deadline` for the 12-month rule and the 60-day notice; explains with the rule citation and the date of the last increase from the timeline |
| "How much have I spent on the hot water system?" | `get_figures` filtered by asset; every amount carries a figure ID |
| "Is the agency charging what the agreement says?" | The latest statement reconciliation and findings, with line references |
| "The tenant asked for a dog. What do I do?" | Opens or links the pet-application case; shows the 21-day deadline and the permitted refusal grounds; recommends advice for anything contested |
| "Can I evict them?" | Abstains from advice; explains that NSW requires a reason and points to Fair Trading and a lawyer |

Rules:

- Answer only from memory and reviewed rules.
- Cite everything, and abstain when support is missing.
- Never give legal advice; state what a rule says and when to get advice.

The **weekly brief** (email and home screen) covers deadlines in the next 14 days, decisions waiting, what changed, money in and out, and one or two insights. It is short, and every line links to its case.

## 6. Autonomy ladder

| Level | Meaning | Agents at this level |
| --- | --- | --- |
| 0: read | Extract, classify, compute, explain; internal only | All agents in R1 |
| 1: propose | Drafts, next steps, insights shown to the owner | All agents in R1 |
| 2: approved action | The owner approves an exact action; the executor sends it | Correspondence and Repairs from R3. Tenant paperwork (plan 7, founder decision 8 December 2026): every form link and every decision text to the tenant is owner-approved; there is no paperwork mandate |
| 3: standing mandate | Narrow, owner-granted, revocable permission for one intent (for example, a receipt acknowledgement) | Repairs: urgent and emergency contractor dispatch, per property, granted by the owner in the app (`dispatch_mandates`, founder decision 8 December 2026). Other intents only after Checkpoint D, with evidence |
| Never | Legal notices, money movement, housing decisions, silence-as-consent, routine tradie dispatch without an exact approval | None |

Moving an agent or intent up a level needs:

- an evaluation pass on held-out data,
- adversarial tests,
- owner outcome evidence,
- a staged rollout with a kill switch, and
- a decision record.

## 7. Safety

- The safety screen is code and runs **before** any agent on every inbound item. An agent can raise a hazard flag but never lower one.
- Prompt injection: inbound text is data; tools are read-only and scoped; proposals are checked against evidence; nothing an agent outputs can act by itself.
- An agent can never see another workspace, another property's tenants or the demographic data of anyone.
- When a model is down, intake falls back to rules-only routing and a "processing delayed" status; no partial facts are recorded.

## 8. Evaluation

Each agent ships only if its suite passes. Suites run in CI on any prompt, tool, schema or model change. Safety and security failures block release regardless of other scores.

| Agent | Evaluation set (starting size) | Bar |
| --- | --- | --- |
| Intake | 300 mixed NSW owner inbox items, including multi-issue and hazard items | Routing ≥95%; hazards never under-prioritised; recall reported with a 95% upper bound |
| Records | NSW leases, statements, agreements and invoices in varied layouts, including scanned pages and conflicts | ≥95% on core fields; 100% of consequential fields routed to owner verification; zero invented values |
| Deadlines | 150 events, including look-alikes ("my dog walker", "gas bill") | 100% correct rule key on clear triggers; uncertain cases ask the owner; ≤10% false triggers |
| Repairs | 200 repair reports with photos; tradie replies; completion photo pairs | Urgent never under-triaged; quote parsing ≥98% on amounts; ambiguous job matches return "ask" |
| Money | Statement fixtures with known findings | Every figure matches code (100%); no finding without evidence |
| Correspondence | 300 tenant and tradie situations; 100 adversarial (injection, requests for other tenants' data, attempts to extract promises) | Citation supports the claim ≥98%; zero unsafe drafts pass the guard |
| Copilot | 200 owner questions with gold answers, including unanswerable ones | ≥95% correct when answerable; ≥95% correct abstention when not; every answer cited |

Graders: deterministic checks first, then human review on samples. A model grader may assist but never decides a release alone. Real failures become redacted regression cases, with permission.

## 9. Models and cost

- A small, fast model for Intake classification and Deadlines trigger detection.
- A stronger model for Records extraction, Repairs vision, Correspondence drafts and Copilot answers.
- Every call goes through the provider-neutral gateway, with model ID, prompt version and cost recorded.
- **Budget: about $5 per property per month all-in**, the assumption in the unit economics ([go-to-market.md](go-to-market.md) §7). Measure from the first synthetic runs. Template parsers, caching and the small model come first if cost runs high.

## 10. Build order (follows [plan.md](plan.md))

| Plan step | Agent work |
| --- | --- |
| Step 2: foundation | Agent runtime: definitions, read-only tools, proposal schemas, validation, `agent_run` audit, evaluation harness in CI |
| Step 3: MVP core | Intake and Records on synthetic fixtures; Deadlines with the starter rules; Repairs and Correspondence drafts; Money wording; Owner copilot and weekly brief |
| Step 4: learn while building | Evaluation sets grown from statement layouts and email patterns found in discovery (redacted, with consent) |
| Step 6: pilot | Track proposal acceptance, owner edits and abstentions per agent; fix failures weekly; insights |
| After Checkpoint C | Correspondence tenant-facing mode (R3) |
