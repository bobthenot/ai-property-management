# Archive: design inputs, November–December 2026

Read-only. These documents were merged into the unified base in `docs/` on 1 December 2026 and are **not current scope**. Where they disagree with the base, the base wins. They are kept because they hold useful detail (workflow steps, test-set designs, error tables) and their reasoning.

| File | What it was |
| --- | --- |
| `INDEX-original.md` | Original index of the nine agent design docs |
| `platform-design.md` | Seven-agent platform design (US-general) |
| `tenant-concierge.md`, `tenant-concierge-build-plan.md` | Tenant messaging design and build plan |
| `maintenance-coordinator.md` | Repair workflow design |
| `accounting.md`, `late-payments.md` | Books, owner reports, arrears follow-up |
| `compliance.md` | Jurisdiction rules, deadlines, notices |
| `leasing-marketer.md`, `applicant-screener.md` | Leasing and screening (deferred) |
| `unified-spec-rev-0.2.md` | First attempt to merge everything (30 Nov 2026) |
| `review-2026-12-01.md` | Independent review of rev 0.2; its findings are built into the base |

Main differences in the base: NSW only; owner-side first release; no automatic dispatch, marketplace defaults or money movement; the 95%-handled target is retired; Postgres-only runtime; event-triggered NSW deadlines as the product edge.

To remove the archive entirely, run `git rm -r docs/archive`. History keeps every file.
