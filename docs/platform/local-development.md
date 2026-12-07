# Local development

Everything runs on your machine with synthetic data. Nothing here touches the hosted staging project.

## Prerequisites

- Node.js 22 (`engines` pins `22.x`; the prototype needs 22.13+).
- Docker running (Docker Desktop, OrbStack or Colima). The Supabase CLI starts Postgres 17, Auth, PostgREST, Storage, Realtime and Mailpit in containers.
- No global Supabase CLI is needed: the pinned `supabase@3.5.0` dev dependency is used through `npx` and the `npm run db:*` scripts.

## First run

```bash
npm ci
```

```bash
npm run db:start
```

```bash
npm run local:bootstrap
```

```bash
npm run build && npm start
```

`db:start` applies all migrations and the local seed. The seed creates the *Property OS development (synthetic)* workspace and an **empty** T35 learning property. `local:bootstrap` writes `.env.local` (git-ignored) for the local stack and creates three synthetic accounts: `founder-a@example.test` (owner), `founder-b@example.test` (editor) and `outsider@example.test` (in a separate workspace).

Open <http://localhost:3000>, enter one of those addresses, and read the 6-digit code in the local mail viewer, Mailpit, at <http://127.0.0.1:54324>. No real email is sent. Use a second browser profile to sign in as the other founder and watch changes appear within about 10 seconds.

`npm run dev` also works. The strict CSP adds `'unsafe-eval'` in development only.

## Daily commands

| Command | What it does |
|---|---|
| `npm run db:reset` | Recreate the local database from migrations and the seed |
| `npm run db:test` | pgTAP suite (`supabase/tests/database`) |
| `npm run db:lint` | plpgsql_check on `public` and `private`; fails on warnings |
| `npm run db:types` | Regenerate `src/lib/supabase/database.types.ts`; commit the result |
| `npm run lint` / `npm run typecheck` | ESLint (including module-boundary rules) / `tsc --noEmit` |
| `npm test` | Unit tests (Vitest `unit` project) |
| `npm run test:security` | Isolation tests through the real local Data API with real sessions |
| `npm run test:e2e` | Playwright against `next start` on port 3000; run `npm run build` first |
| `npm run test:prototype` | The original `prototype/digital-property` tests (unchanged) |
| `npm run admin -- … --local` | Named admin operations against the local stack (see [staging.md](staging.md)) |
| `npm run test:acceptance` | The integrated owner scenario (22 steps, restart in the middle) against a production build on `E2E_PORT` (default 3300); restarts the stack's API container, so it requires `SUPABASE_WORKDIR` (or `ACCEPTANCE_ALLOW_DEFAULT_STACK=1` for a disposable repository stack) |
| `npm run lease:worker -- --fake` | Read uploaded agreements with the controlled fake reader (no model calls) |
| `npm run actions:execute` | Send approved outbound actions through the fake provider (nothing leaves the machine) |
| `npm run admin -- model-budget --total-usd 15 --daily-usd 5 --per-request-usd 2 --authorized-by "<founder>" --local` | Authorise a model budget on the **local** database (`--show` for spend so far, `--withdraw` to stop all paid calls). No paid call is possible without one. The database caps any budget at $50 total, $10 a day and $2 a call |

The security and e2e suites create their own random synthetic users and workspaces on every run and refuse to run against a non-loopback Supabase URL.

## Running a second, disposable stack

Use this to keep an existing local database untouched (for example, one holding a founder's records) while you test with another.

**The script does all of this:**

```bash
scripts/disposable-stack.sh start                     # first time: copy supabase/ to .disposable-stack/, own id and ports (553xx), start
scripts/disposable-stack.sh reset                     # db reset of the disposable stack only, then reload the API schema
scripts/disposable-stack.sh run -- npm run test:security
scripts/disposable-stack.sh run -- npm run test:acceptance
```

Every command first checks that the CLI resolves to the disposable stack and refuses the founder's (54321/54322). The manual steps below are what it automates.

1. Copy `supabase/` to a scratch directory and change `project_id` and every port in its `config.jsonc` (for example `55321`, `55322`, `55324`). Disable Studio. Copy the files rather than symlinking them; the CLI rejects symlinks.
2. Run the CLI with `--workdir <scratch>`, or export `SUPABASE_WORKDIR=<scratch>`, which `db:check-migrations`/`db:check-upgrade` honour.
3. Run the app on another port with `APP_PORT` (bootstrap) or `E2E_PORT` (e2e and acceptance), for example `3300`.
4. Before every `db reset`, check that the target is the scratch stack, never `54321`/`54322`. To stop a stray server, kill only the PID listening on your port, not every `next-server`.

## Changing the schema

1. `npx supabase migration new <name>` creates a timestamped file in `supabase/migrations/`. This is the only schema source: no dashboard DDL, no `db/` directory, no ORM schema.
2. Write additive SQL. Follow the conventions in [database.md](database.md): explicit grants, RLS, composite scope keys, and commands for writes.
3. `npm run db:reset && npm run db:lint && npm run db:test`, then `npm run db:types`.
4. Add pgTAP tests for every new table, policy and command. The structural tests in `01_schema_security.test.sql` fail automatically if a table lacks RLS or a definer function breaks the pattern.

## Troubleshooting

- **Images fail to pull from `public.ecr.aws`.** Some networks block the CLI's default registry. Set `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io` before `npm run db:start` to pull the same images from Docker Hub.
- **No sign-in email.** Mailpit is part of the stack, at <http://127.0.0.1:54324>. Auth rate-limits repeated code requests for the same address (about one a minute).
- **`.env.local` points at the wrong stack.** Run `npx tsx scripts/local-bootstrap.ts --force-env`.
- **"Something went wrong" after a rebuild.** Make sure no older `next start` process is still serving: stop it and start again.
