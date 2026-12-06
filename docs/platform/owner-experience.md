# Owner experience and the local review surface (WP-E)

## Navigation (real app)

The workspace's primary navigation is:

1. Overview
2. Tenancies
3. Inbox
4. Maintenance
5. Finances
6. Documents
7. Properties
8. Settings

- **Overview** (`/w/:wid`) shows only what is stored today: the M1 property count. It also explains that "what needs you" needs tenancy storage.
- **Tenancies, Inbox, Maintenance, Finances and Documents** are visible, marked "not available yet" in the navigation, and say which tables they wait for. They never show sample data.
- **Properties** is the former Portfolio. **Settings** is the former Members page.
- The workspace list now opens the Overview.

## Local review surface: `/local-review/owner-journey`

This is a fixture-backed walk-through of the first acceptance scenario:

1. Upload a synthetic lease.
2. Confirm the extracted terms.
3. Establish the tenancy.
4. Generate the rent schedule.
5. Reconcile a payment.
6. Receive a simulated maintenance request.
7. Review the owner's required actions.

| Property | How |
|---|---|
| Real code | Each step calls the real modules: `tenancy` (review, compile, plan, establish, lifecycle), `money` (schedule, CSV import, allocation), `cases` (intake, impact, required actions). The lease "extraction" runs the real model-gateway pipeline with `FakeProvider` replaying a recorded correct answer |
| Synthetic | Fictional parties, address and bank lines only (`src/modules/records/tenancy/fixtures.ts`, `src/preview/owner-journey.ts`) |
| Not saved | Everything lives in browser state; no request writes anything |
| Not deployed | `localReviewEnabled()` allows it only with `APP_ENV=local` or `ci`. It is a 404 in Vercel previews (asserted in `tests/preview`) and in staging. It needs no sign-in, because it contains no stored data |
| Labelled | A page banner, plus "Synthetic · not saved" on every step |

**Run it:**

```bash
npm run build && npm start
```

Then open <http://localhost:3000/local-review/owner-journey>. A local Supabase stack is not needed for this page.

**Tests:**

- `tests/unit/journey/acceptance.test.ts` runs the scenario without a UI;
- `tests/e2e/owner-journey.spec.ts` drives the page in Chromium and saves screenshots under `test-results/`.

**What the scenario shows:**

- Nothing is confirmed until the owner acts: "Use these confirmed terms" stays disabled until the essentials are settled.
- Establishing the tenancy lists the commands the real flow will run. Property and party steps are available now; tenancy steps are marked "after consolidation".
- The schedule starts with a one-day prorated stub (Sunday start, Monday due day). Nothing counts as paid before payments are recorded.
- The bank export has a short last payment, a repeated row and a fee. The repeat and the fee are flagged, and the outstanding amount is $250.00, paid to 2026-11-29.
- The dishwasher message becomes a case affecting the whole home. The contractor contact waits for approval, and nothing is sent.
- Required actions list:
  - rent outstanding, with "check the bank before contacting anyone";
  - the fixed term ending;
  - approval to contact the contractor;
  - triage of the new repair;
  - bond lodgement not recorded.

  The scenario does not invent a bond receipt date, so no lodgement deadline is shown.
