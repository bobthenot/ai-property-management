# Shared staging: release procedure and current blockers

**Nothing in this document has been carried out yet.** Migrations have not been applied to the hosted project and nothing is deployed. The steps need founder approval, credentials that only founders hold, and a commercial-use Vercel team. Follow them in order. Contract §5 lists the gates.

## Current blockers (3 December 2026)

| # | Blocker | Who resolves it |
|---|---|---|
| 1 | **No commercial-use Vercel team.** Only a personal Hobby workspace exists, and Property OS must not be deployed on Hobby (contract §5). Creating a team may involve a paid plan, which needs explicit approval. | Founders |
| 2 | **Migrations and the API contract need both founders' review** (contract §5 step 1; ADR-0006 item 4). | Both founders |
| 3 | **The repository is public.** ADR-0006 and the contract require it to be private before confidential work. This branch holds only synthetic data and code, but the docs include pricing and risk material. | Repository owner |
| 4 | **Staging was not inspected from this session.** The build environment had no Supabase credentials and its network could not reach the project. Status as of the contract review (2 December): healthy, PostgreSQL 17, no application tables. | Founder with dashboard access |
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
- **Auth → Email templates → Magic link**: subject "Your Property OS sign-in code". Paste the body of `supabase/templates/magic_link.html`. It contains the code (`{{ .Token }}`) and no link, so mail scanners cannot consume it.
- **Auth → URL configuration**: set the Site URL to the stable Vercel staging URL once it exists. Allow only that URL and `http://localhost:3000` in the redirect allowlist. Do not add wildcard preview URLs.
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

**Environment variables.** Set these for the **Production** scope only. Leave **Preview** and **Development** empty.

| Name | Value |
|---|---|
| `APP_ENV` | `staging` |
| `APP_BASE_URL` | The assigned `https://…vercel.app` URL, exactly |
| `APP_DATA_MODE` | `synthetic` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://taynlgpwgxxmmjjkzwhh.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The project's **publishable** key (`sb_publishable_…`) |
| `SUPABASE_EXPECTED_PROJECT_REF` | `taynlgpwgxxmmjjkzwhh` |

Never set `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` in Vercel. The server refuses to start if either is present, if the publishable key is privileged, or if the URL does not match the expected ref.

Previews receive no variables, so they run in "no data backend" mode. If a preview is ever pointed at a hosted Supabase project, it refuses to start. No migrations run during builds.

These settings follow the contract. This environment could not reach vercel.com to re-check current Vercel documentation, so confirm the dashboard labels when you configure the project.

## 5. Release checks (contract §5 step 5)

1. `GET /api/v1/health` returns `{"status":"ok","appEnv":"staging","dataMode":"synthetic",…}` with the expected revision.
2. Signed out: `/workspaces` redirects to `/login`, and `GET /api/v1/workspaces` returns 401.
3. Both founders sign in from different computers and open the same T35 record. A change by one appears for the other within about 10 seconds (polling). A stale edit shows the conflict panel.
4. A third, uninvited account (if you create one for testing) sees no workspaces, and property URLs return the not-found page.
5. Check Vercel and Supabase logs for errors. Logs carry correlation IDs and codes only, never tokens, emails or record text.
6. Record the commit SHA, migration versions and check results in the release notes.

## Rollback

- **Application**: redeploy the previous known-good deployment in Vercel. The schema is additive, so older application versions keep working.
- **Database**: forward-fix migrations only. Do not reverse migrations blindly. Before real data exists, restoring the pre-migration backup needs both founders' approval.
