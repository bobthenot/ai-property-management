# Shared staging: release procedure and current blockers

**Status (10 December 2026):** hosted staging has the migrations up to `20261205050000_pilot_controls` (applied by Sol on 5 December). The 14 newer migrations on `main` are not applied yet: use `scripts/hosted/apply-migrations.sh taynlgpwgxxmmjjkzwhh` (plan 16 §1), which wraps §2 below. Nothing is deployed. With the pinned CLI (3.x), `db push`, `migration list` and `db lint` target the local stack unless you pass `--remote`. The steps need founder approval, credentials that only founders hold, and a commercial-use Vercel team. Follow them in order. Contract §5 lists the gates.

## Current blockers (updated after the review fixes, 3 December 2026)

| # | Blocker | Who resolves it |
|---|---|---|
| 1 | **No commercial-use Vercel team.** Only a personal Hobby workspace exists, and Property OS must not be deployed on Hobby (contract §5). Creating a team may involve a paid plan, which needs explicit approval. | Founders |
| 2 | **Migrations and the API contract need both founders' review** (contract §5 step 1; ADR-0006 item 4). | Both founders |
| 3 | **The repository is public.** ADR-0006 and the contract require it to be private before confidential work. This branch holds only synthetic data and code, but the docs include pricing and risk material. | Repository owner |
| 4 | ~~Staging status unknown~~ **Resolved:** independently verified on 3 December as `property-os-staging` (`taynlgpwgxxmmjjkzwhh`), Sydney, `ACTIVE_HEALTHY`, no application tables, no applied migrations. The build environment itself still cannot reach the project. | — |
| 5 | **ADR-0011/0012/0013 are proposed, not accepted**: the co-living model, staging auth exception, roles and topology. | Both founders |

## 0. Give both founders infrastructure access

Infrastructure access is separate from membership in the application's workspace (contract §1, §9). Each founder uses their own account with MFA. Never share logins, keys or passwords. Keep personal usernames and email addresses out of this public repository.

| Service | Who adds whom | How |
|---|---|---|
| GitHub | Already shared: Liam's account owns the repository | Protect `main` (required reviews and CI) before the first staging release |
| Supabase | The founder who owns the *Property OS* organisation | Organisation settings → Team → Invite. Supabase invites by **email**, so use the email address on the GitHub account Liam signs in to Supabase with. Choose **Owner** so either founder can recover the organisation, and require MFA. |
| Vercel | The founder who creates the commercial-use team | A personal Hobby account cannot have members, so first create the team (blocker 1, needs spend approval). Then Team settings → Members → Invite Liam's Vercel account (by email if the form does not accept usernames). Restrict deployment permissions as contract §5 requires. |
| Application workspace | Either founder, with the admin CLI (§3) | `invite --role owner` (or `editor`) with the email Liam will use to sign in. This is the only way to create an app membership. |

## 1. Supabase staging project (`property-os-staging`, ref `taynlgpwgxxmmjjkzwhh`, Sydney)

Do these in the dashboard before applying migrations. None of them changes the plan, region or organisation.

- **Auth → Sign In / Providers**
  - Disable new user sign-ups (invite-only).
  - Keep the Email provider on with 6-digit OTP and a 600-second expiry.
  - Disable anonymous sign-ins.
  - Leave phone and social providers off.
- **Auth → Email templates → Magic link**: hosted staging temporarily uses the default PKCE magic-link template while custom SMTP is deferred (proposed ADR-0013 amendment). Keep local/CI OTP templates unchanged. Use the stable staging origin to request a link and open it in the same browser; a different browser lacks the PKCE verifier. A mail scanner may consume a link; request a new one if necessary.
- **Auth → URL configuration**: set the Site URL to the stable Vercel staging URL once it exists. Allow the stable staging URL, its exact `/auth/callback` URL and `http://localhost:3000` in the redirect allowlist. Do not add wildcard preview URLs.
- **Auth → Rate limits**: keep the defaults or lower them.
- **Auth → SMTP**: the built-in sender only delivers to members of the Supabase organisation and is heavily rate-limited. That is enough for two founders. Configure custom SMTP before inviting anyone else.
- **API settings → Data API**: set the exposed schemas to `public` only (remove `graphql_public`). If the dashboard offers automatic exposure or grants for new tables, turn it off. The migrations also revoke default privileges explicitly.
- **Organisation**: require MFA for both founders' Supabase accounts. Infrastructure access is separate from application membership.

## 2. Apply the reviewed migrations (one authorised runner)

Run this from a clean checkout of the reviewed commit, with the pinned CLI. The database password is entered at the prompt; never paste it into chat or commit it.

```bash
npx supabase login
```

```bash
npx supabase link --project-ref taynlgpwgxxmmjjkzwhh
```

```bash
npx supabase db push --remote --dry-run
```

Check that the dry run lists exactly the 7 migrations `20261203044849`–`20261203044859`, then apply them:

```bash
npx supabase db push --remote
```

- Never use `--include-seed`. The local seed is for developer machines only.
- Do not use `--include-all` unless you have reviewed why history differs.

Verify:

```bash
npx supabase migration list --remote
```

```bash
npx supabase db lint --remote --schema public,private --level warning
```

```bash
npx supabase test db --remote
```

The pgTAP files run inside transactions that are rolled back. They create temporary synthetic users and workspaces, and nothing persists. Run them only on staging, never on a future production database. Then open the dashboard's **Security Advisor** and **Performance Advisor** and record any findings in the release notes.

If any step fails, stop. Do not fix it in the dashboard SQL editor; write a forward-fix migration and review it.

## 3. Create the workspace and invite the founders

The admin CLI is the only way to create workspaces and memberships. It uses the project's **secret key**, which must exist only in the operator's shell for the duration of the operation. Copy it from the dashboard (API keys) into an environment variable in your own terminal. Never put it in Vercel, a `.env` file in the repo, or chat.

```bash
export SUPABASE_URL=https://taynlgpwgxxmmjjkzwhh.supabase.co
```

```bash
read -rs SUPABASE_SECRET_KEY && export SUPABASE_SECRET_KEY
```

```bash
npm run admin -- create-workspace --name "Property OS (synthetic)" --slug property-os --confirm-project-ref taynlgpwgxxmmjjkzwhh
```

Use the workspace ID that command prints in each invite. Repeat for the second founder (owner or editor, by explicit decision):

```bash
npm run admin -- invite --workspace <workspace-uuid> --email <founder email> --role owner --display-name "<Name>" --confirm-project-ref taynlgpwgxxmmjjkzwhh
```

When you are done:

```bash
unset SUPABASE_SECRET_KEY
```

Create T35 **through the application** after the first sign-in: label `T35`, jurisdiction `ES-MD`, currency `EUR`, time zone `Europe/Madrid`. Record only rooms and assets you can support with authorised, synthetic or de-identified information. Real Spanish personal records are out of scope until the privacy and transfer review (see [security-gates.md](security-gates.md)).

## 4. Vercel project (after blocker 1 is resolved)

| Setting | Value |
|---|---|
| Team | Approved commercial-use team (not the personal Hobby workspace) |
| Project | `property-os-staging` (its "Production" environment is the stable staging URL, not customer production) |
| Repository and root | `bobthenot/ai-property-management`, repository root |
| Production branch | `main` |
| Framework, install, build | Next.js, `npm ci`, `npm run build` (also in `vercel.json`) |
| Node.js | 22.x (`package.json` `engines`) |
| Function region | `syd1` (`vercel.json` `regions`). Confirm the dashboard shows Sydney. |
| Deployment protection | Enable protection for preview deployments. Restrict who can deploy. |
| **System environment variables** | **Required:** turn on the project setting that automatically exposes Vercel's system environment variables, so `VERCEL_ENV` reaches the build and the server. Staging refuses to start without `VERCEL_ENV=production`. |

**Environment variables.** Vercel assigns each variable to one or more environments (Production, Preview, Development) when you add or edit it. Set every staging value with **only Production** ticked. Do not use a team-level shared variable or any "all environments" option for them. The **Preview** scope gets exactly one variable, and **Development** gets none.

*Preview scope (fixture-only previews):*

| Name | Value |
|---|---|
| `APP_ENV` | `preview` |

Nothing else, and in particular no Supabase variable. `APP_ENV` is required everywhere: the server has no default and refuses to start without it. The server also cross-checks Vercel's own `VERCEL_ENV`:

- a `preview` deployment that does not declare `APP_ENV=preview`, or that carries any Supabase variable, refuses to start;
- the project's `production` deployment must declare `APP_ENV=staging`;
- `APP_ENV=staging` requires `VERCEL_ENV=production`, so staging also refuses to start if the system variables are not exposed. The guard cannot silently switch off.

To run the staging configuration on your own machine (for example, to check a key), you must set `VERCEL_ENV=production` yourself.

Copying staging variables into the Preview scope by mistake therefore produces a failing preview, never a preview connected to staging. With the correct configuration, a preview serves only the "no data backend" page. `/api/v1/health` reports `appEnv: preview`, `/api/v1/ready` and every data API return 503, and sign-in and app routes lead to the explanation page. `tests/preview` checks this in CI against a preview build.

*Production scope (the stable staging URL):*

| Name | Value |
|---|---|
| `APP_ENV` | `staging` |
| `APP_BASE_URL` | The assigned `https://…vercel.app` URL, exactly |
| `APP_DATA_MODE` | `synthetic` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://taynlgpwgxxmmjjkzwhh.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The project's **publishable** key (`sb_publishable_…`) |
| `SUPABASE_EXPECTED_PROJECT_REF` | `taynlgpwgxxmmjjkzwhh` |

Never set `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` in Vercel. The server refuses to start if either is present, if the publishable key is privileged, or if the URL does not match the expected ref.

No migrations run during builds.

**Verify after the first deployment** (the app enforces these rules, but confirm the dashboard matches):

1. The staging URL's `GET /api/v1/health` shows `"appEnv":"staging"` and `"vercelEnv":"production"`. A null `vercelEnv` means system variables are not exposed, and the server would have refused to start.
2. Open any preview deployment's `/api/v1/health`. It must show `"appEnv":"preview"`, `"vercelEnv":"preview"` and `"backend":"not_configured"`.
3. In Project → Settings → Environment Variables, filter by Preview. Only `APP_ENV=preview` may appear.

These settings follow the contract. This environment could not reach vercel.com to re-check current Vercel documentation, so the dashboard labels above are descriptive. The behaviour in the app is what is tested.

## 5. Release checks (contract §5 step 5)

1. **Liveness:** `GET /api/v1/health` returns `{"status":"ok","appEnv":"staging","dataMode":"synthetic",…}` with the expected revision. This checks configuration only.
   **Readiness:** `GET /api/v1/ready` returns 200 with `auth`, `database` and `schema` all `ok`. It contacts Supabase Auth and calls the public `platform_readiness()` probe with the publishable key only, so it proves connectivity and that the expected migrations (`2026-12-03.m1`) are deployed, without touching records. `schema: mismatch` means migrations are missing or out of date; `database: unreachable` means PostgREST or Postgres is not answering.
2. Signed out: `/workspaces` redirects to `/login`, and `GET /api/v1/workspaces` returns 401.
3. Both founders request fresh sign-in links from the stable staging URL and open each in the requesting browser. Both founders sign in from different computers and open the same T35 record. A change by one appears for the other within about 10 seconds (polling). A stale edit shows the conflict panel.
4. A third, uninvited account (if you create one for testing) sees no workspaces, and property URLs return the not-found page.
5. Check Vercel and Supabase logs for errors. Logs carry correlation IDs and codes only, never tokens, emails or record text.
6. Record the commit SHA, migration versions and check results in the release notes.

## Owner recovery

Every workspace that has an active owner keeps at least one: the database refuses any change that would remove the last one, whoever makes it. To replace an owner (someone leaves, loses their email account, or their account is compromised):

1. In your own shell, with the secret key (see §3), grant the replacement first:

```bash
npm run admin -- invite --workspace <workspace-uuid> --email <replacement email> --role owner --display-name "<Name>" --confirm-project-ref taynlgpwgxxmmjjkzwhh
```

2. Then remove the previous owner:

```bash
npm run admin -- revoke --workspace <workspace-uuid> --email <previous owner email> --confirm-project-ref taynlgpwgxxmmjjkzwhh
```

3. For a compromised account, also sign the user out of all sessions (or ban them) in Supabase Auth → Users.
4. To delete the previous owner's auth account, do it only after step 1. Deletion of a last owner is refused.

There is no bypass switch. A workspace can always be recovered this way, because the admin key does not depend on the lost owner.

## Rollback

- **Application**: redeploy the previous known-good deployment in Vercel. The schema is additive, so older application versions keep working.
- **Database**: forward-fix migrations only. Do not reverse migrations blindly. Before real data exists, restoring the pre-migration backup needs both founders' approval.
