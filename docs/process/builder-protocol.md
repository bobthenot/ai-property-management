# Property OS: lightweight builder protocol

**Status:** adopted by Sol for Property OS development on 5 December 2026; proposed to Liam. It is a working discipline adapted from the Sovereign/VELA Builder. It is not a scheduler, an orchestration framework or new architecture. Accepted ADRs and the release gates in [security-gates.md](../platform/security-gates.md) take precedence.

## 1. Objective and authority

- **Measure progress by the operator.** The question is whether the operator can complete a real workflow with less effort than before. Features, agents, tests and commits produced are not the measure.
- **Authoritative context:** Git (the latest remote heads), accepted decisions, current source, test evidence, the [integration ledger](../platform/integration-ledger.md) and the operator's observed workflow. Always say which statements are facts, which are assumptions and which are open decisions.
- **Who decides what.** The primary Claude Code session owns integration. The founders keep authority over product, spending, security, real data, external actions, merges and deployment. No subagent widens its own scope or authorises a release.
- **Data.** Existing data and hosted infrastructure stay untouched unless explicitly approved. Synthetic-only restrictions stay in force until a reviewed gate lifts them. Real tenant material never goes into fixtures, prompts, Git, logs or unapproved services.

## 2. Builder loop

`ORIENT → MINIMIZE → SPECIFY → BUILD → VERIFY → INDEPENDENT AUDIT → CHALLENGE / REPRODUCE → COMPOUND → FOUNDER APPROVAL → MERGE`

1. **Orient:** the exact candidate head, the relevant files and interfaces, and the operator's actual problem.
2. **Minimize:** the smallest sufficient change. Reuse what exists, and list what will not be built.
3. **Specify:** the task contract (§4), acceptance scenario, risk tier and dependencies.
4. **Build:** one scoped owner, in an isolated worktree when it writes code, with clear ownership of files and migrations.
5. **Verify:**
   - run targeted deterministic tests;
   - exercise the real workflow in the browser, not only fixtures;
   - record exact commands and results.
6. **Independent audit:** a fresh reviewer checks the exact candidate commit. There is no self-approval.
7. **Challenge / reproduce:**
   - reproduce any disputed finding, then repair it;
   - rerun the affected tests and re-review the new head;
   - escalate after two unsuccessful repair cycles.
8. **Compound:** record only durable, verified findings, in the existing docs, tests or ledger. No customer information goes into Git.
9. **Founder approval and merge:** a short acceptance packet (§7). Never merge, deploy, migrate a hosted database, enable real data or send live without the matching explicit approval.

## 3. Roles (not standing agents)

One orchestrator, usually 2–3 concurrent workers. Increase concurrency only for work that is demonstrably independent. Don't delegate trivial edits. Each worker gets a small, task-specific context, not the whole conversation.

| Role | Work | Output |
|---|---|---|
| Operator/workflow analyst (read-only) | Turns observation notes into current workflows, pain points and acceptance cases | Prioritised problems with evidence |
| Feature engineer | One bounded vertical slice, using the canonical commands and modules | A reviewable commit, targeted tests, a runnable workflow |
| UX/localisation engineer | Spanish copy, mobile, navigation, operator-facing wording | A working interface, checked in a real browser |
| Data/security engineer | Migrations, real-data readiness, authorisation, financial integrity | Forward-only changes, isolation tests, explicit release blockers |
| Independent reviewer (read-only first) | Challenges the exact candidate head | Findings by severity, evidence, a release recommendation |

**Model choice:**
- **Subagents:** Opus 5.5 at high effort or above.
- **Routine inspection:** a cheaper model only where that is sufficient.
- **Spending:** engineering credits never authorise application API spend; that needs the database model budget.

## 4. Task contract

Write this before delegating or starting any non-trivial task, and record it in the ledger:

```yaml
id: TRI-00N
problem: operator problem, with the observation that supports it
baseline: exact Git SHA
outcome: observable workflow improvement
scope: allowed paths and interfaces
excluded: non-goals
risk: low | medium | high
prerequisites: accepted task IDs or contracts
owner: one agent or person
verification: commands and acceptance scenarios
budget: time/token limit set by the orchestrator
stop: material blocker, or two unsuccessful repair cycles
```

**Statuses:** `ready → leased → building → verifying → reviewing → accepted-for-integration`, or `blocked`. A lease is only explicit ownership for this session. On interruption, record the last committed state and the tests still to run, then resume rather than duplicate.

**Coordination:**
- **Parallel:** independent UI, research, test preparation and domain work.
- **Serial:** migrations, canonical contracts and shared files.
- **Conflicts:** the orchestrator resolves them. Nobody force-pushes or edits the other founder's branches.
- **Databases:** worktrees isolate files, not databases. Destructive tests use a separately named disposable Supabase stack on its own ports ([local-development.md](../platform/local-development.md), "Running a second, disposable stack"). **Never reset the founder's database (`property-os`, ports 54321/54322).**
- **Integration:** small batches, with combined checks after each. A review of an earlier commit does not approve a later one.

## 5. Risk-based verification

| Tier | Examples | Minimum evidence |
|---|---|---|
| Low | Copy, Spanish labels, layout | Targeted tests and a browser check; orchestrator review |
| Medium | A new operator workflow, document capture, reminders | Unit and integration tests, browser acceptance, independent review |
| High | Migrations, money, identity, access, lease interpretation, real data, external actions | Independent adversarial review, real authorisation tests, upgrade or recovery evidence, founder sign-off |

Tests should show outcomes the customer can see and the failures that matter, in this order of priority:
1. persistence after a restart;
2. duplicate events;
3. permissions;
4. stale writes;
5. partial failure;
6. manual fallback.

A larger test count is not a goal.

## 6. Triana priorities (hypotheses until discovery is done)

1. **Observe first.** Record a baseline of the operator's current process: time, tools, recurring problems, frequency and workarounds. Use redacted or synthetic examples until the real-data gate is approved. The discovery guide is [operator-discovery.md](../triana/operator-discovery.md).
2. **Find the highest-friction recurring workflow.** Assess the Spanish language, mobile use, local dates and currency, and preferred channels.
3. **Prepare the minimum real-data gate.** It covers:
   - a privacy and transfer assessment;
   - approved hosting and processors;
   - restricted access;
   - retention and deletion;
   - backup and recovery;
   - a review of the legal workflows that apply.

   EU hosting alone is not assumed to be enough. Live-action gates stay in place.
4. **Deliver one complete useful workflow at a time.** Verify on synthetic examples, then on approved real records. A manual, assisted pilot is fine. Don't make the operator keep duplicate records indefinitely.
5. **Observe real use.** Fix adoption blockers before adding breadth. Compare against the operator's previous workflow and against competitors.

**Not to be built merely because it is interesting:**
- new schedulers or agent frameworks;
- general multi-jurisdiction legal engines;
- detailed digital twins;
- abstractions without a measured workflow need.

## 7. Acceptance packet

At each meaningful milestone, report:

- the problem solved;
- the exact commit and scope;
- the operator workflow, with before and after evidence;
- tests run, with outcomes;
- the independent reviewer's findings;
- remaining gaps, risks and release gates;
- the next highest-value task.

Mark each capability as `fixture-backed`, `persisted`, `integrated` or `approved for pilot`. The primary metrics are adoption, less duplicate entry, time saved and reliable closure.

**Working principle:** build the smallest useful increment, verify it independently, learn from actual use, and repeat.
