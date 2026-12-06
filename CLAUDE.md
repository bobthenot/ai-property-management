# Property OS: instructions for Claude Code sessions

Follow the builder protocol in [docs/process/builder-protocol.md](docs/process/builder-protocol.md). Record every task in the single ledger, [docs/platform/integration-ledger.md](docs/platform/integration-ledger.md).

- **Goal:** Triana, the Madrid co-living pilot, becoming operationally useful. Judge progress by whether the operator can complete real workflows, not by features, tests or commits.
- **Discovery first.** Until the operator's current process has been observed ([docs/triana/operator-discovery.md](docs/triana/operator-discovery.md)), don't start broad implementation. Map evidence to the existing product, name the adoption blockers, and propose the smallest sufficient fix.
- **Architecture stays as it is** unless an observed operational problem requires a change. The current state of the platform is in [docs/platform/phase-2.md](docs/platform/phase-2.md).
- **Data:**
  - Synthetic data only until the real-data gate is approved.
  - Never put real tenant or operator material into Git, fixtures, prompts or logs. Observation notes live outside the repository, in `~/property-os-private/` (mode 700).
- **Databases:**
  - Destructive tests run only on a disposable stack with its own `project_id` and ports: `scripts/disposable-stack.sh run -- <command>`.
  - Never run `db reset` or `local:bootstrap` against the founder's database (`property-os`, ports 54321/54322).
  - Migrations are forward-only, and the released ones are hashed in `supabase/released-migrations.json`.
- **Founder approval** is needed for merges, deployments, hosted migrations, real data, live sends and any paid model use beyond the database budget.
- **Subagents:** Opus 5.5 at high effort or above. Use them only where they genuinely help, each with a task contract, and review with fresh context.
