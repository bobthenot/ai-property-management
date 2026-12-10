#!/usr/bin/env bash
# Apply main's migrations to a hosted Supabase project (plan 16 §1).
#
#   scripts/hosted/apply-migrations.sh <project-ref>
#
# Staging: scripts/hosted/apply-migrations.sh taynlgpwgxxmmjjkzwhh
#
# Wraps docs/platform/staging.md §2 so it cannot be run against the wrong
# project or skip a check. Run it from your own terminal: it asks for your
# Supabase login and the database password, and neither is stored here.
# It never uses --include-seed or --include-all.
set -euo pipefail

ref="${1:-}"
if [ -z "$ref" ]; then
  echo "Usage: scripts/hosted/apply-migrations.sh <project-ref>" >&2
  exit 2
fi

cd "$(git rev-parse --show-toplevel)"

step() { printf '\n== %s\n' "$1"; }
fail() { printf '\nSTOPPED: %s\n' "$1" >&2; exit 1; }

step "1. Checking this is a clean copy of origin/main"
git fetch --quiet origin main
[ -z "$(git status --porcelain)" ] || fail "you have uncommitted changes. Commit or stash them first."
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || fail "this checkout is not origin/main. Run: git checkout main && git pull"
echo "OK: $(git log -1 --format='%h %s')"

step "2. Installing the pinned tools and checking the migration files"
npm ci --silent
npm run --silent db:check-migrations
expected="$(sed -n 's/.*EXPECTED_SCHEMA_VERSION = "\([^"]*\)".*/\1/p' src/lib/readiness.ts)"
echo "Schema version on main: $expected"

step "3. Signing in to Supabase (opens your browser if you are not signed in)"
npx supabase projects list >/dev/null 2>&1 || npx supabase login

step "4. Linking project $ref"
printf 'Type the project ref again to confirm (%s): ' "$ref"
read -r confirm
[ "$confirm" = "$ref" ] || fail "the ref you typed does not match."
npx supabase link --project-ref "$ref"

step "5. Dry run: these migrations would be applied"
npx supabase db push --remote --dry-run
printf '\nCheck the list above. It must contain only migrations from supabase/migrations on main.\nType apply to apply them, anything else to stop: '
read -r go
[ "$go" = "apply" ] || fail "nothing was applied."

step "6. Applying"
npx supabase db push --remote

step "7. Verifying"
npx supabase migration list --remote
npx supabase db lint --remote --schema public,private --level warning || echo "Lint reported warnings: copy them into the release notes."

url="https://$ref.supabase.co"
key="$(npx supabase projects api-keys -o json 2>/dev/null | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    try { const k = JSON.parse(s).find((x) => x.type === "publishable" || x.name === "anon"); process.stdout.write(k ? k.api_key : ""); } catch {}
  });' || true)"
if [ -n "$key" ]; then
  got="$(curl -fsS -X POST "$url/rest/v1/rpc/platform_readiness" -H "apikey: $key" -H 'Content-Type: application/json' -d '{}' \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).schema_version))}catch{}})' || true)"
  if [ "$got" = "$expected" ]; then
    echo "Readiness probe: schema $got matches main."
  else
    fail "readiness probe says schema '${got:-unreachable}', main expects '$expected'."
  fi
else
  echo "Could not read the publishable key; check readiness by hand: POST $url/rest/v1/rpc/platform_readiness"
fi

printf '\nDone. Record the commit (%s), the migration list above and the lint result in the release notes.\n' "$(git rev-parse --short HEAD)"
