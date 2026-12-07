#!/usr/bin/env bash
# A separate, disposable local Supabase stack for destructive tests (db reset,
# security, e2e, acceptance, upgrade checks). It is a copy of supabase/ with its
# own project id and ports, kept in .disposable-stack/ (git-ignored).
#
# It never touches the founder's database (project "property-os", ports
# 54321/54322): every command checks that first.
#
#   scripts/disposable-stack.sh sync            copy supabase/ and remap id and ports
#   scripts/disposable-stack.sh start           sync, then start the stack
#   scripts/disposable-stack.sh reset           sync, guard, db reset, reload the API schema
#   scripts/disposable-stack.sh run -- <cmd>    run a command against it (guarded)
#   scripts/disposable-stack.sh env             print the variables to export
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$ROOT/.disposable-stack"
ID="${DISPOSABLE_PROJECT_ID:-property-os-phase2}"
APP_PORT_DISPOSABLE="${DISPOSABLE_APP_PORT:-3300}"

if [ "$ID" = "property-os" ]; then
  echo "disposable-stack: refusing project id 'property-os' (the founder's database)" >&2
  exit 1
fi

sync() {
  mkdir -p "$DIR"
  rsync -a --delete --exclude .temp --exclude .branches "$ROOT/supabase/" "$DIR/supabase/"
  python3 - "$DIR/supabase/config.jsonc" "$ID" "$APP_PORT_DISPOSABLE" <<'PY'
import re, sys
path, pid, app_port = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(path).read()
s = re.sub(r'"project_id":\s*"[^"]*"', f'"project_id": "{pid}"', s, count=1)
# 543xx -> 553xx for every local service port (API, DB, shadow, pooler, Studio, mail).
s = re.sub(r'\b543(2[0-9])\b', r'553\1', s)
s = s.replace("localhost:3000", f"localhost:{app_port}").replace("127.0.0.1:3000", f"127.0.0.1:{app_port}")
open(path, "w").write(s)
PY
}

export_env() {
  export SUPABASE_WORKDIR="$DIR"
  export E2E_PORT="$APP_PORT_DISPOSABLE" APP_PORT="$APP_PORT_DISPOSABLE"
  export DO_NOT_TRACK=1 SUPABASE_TELEMETRY_DISABLED=1
}

guard() {
  export_env
  local out
  out="$(cd "$ROOT" && npx supabase status -o json 2>&1 || true)"
  if echo "$out" | grep -qE '(127\.0\.0\.1|localhost):5432[12]'; then
    echo "disposable-stack: the CLI resolves to the founder's stack; aborting" >&2
    exit 1
  fi
  if [ "${1:-}" = "--running" ] && ! echo "$out" | grep -q '127.0.0.1:55321'; then
    echo "disposable-stack: the disposable stack is not running (scripts/disposable-stack.sh start)" >&2
    exit 1
  fi
}

case "${1:-}" in
  sync) sync ;;
  start) sync; export_env; (cd "$ROOT" && npx supabase start) ;;
  reset)
    sync; guard --running
    (cd "$ROOT" && npx supabase db reset)
    docker exec "supabase_db_$ID" psql -U postgres -d postgres -c "notify pgrst, 'reload schema'" >/dev/null
    echo "disposable stack reset"
    ;;
  run)
    shift; [ "${1:-}" = "--" ] && shift
    guard --running
    cd "$ROOT" && exec "$@"
    ;;
  env)
    echo "export SUPABASE_WORKDIR=$DIR E2E_PORT=$APP_PORT_DISPOSABLE APP_PORT=$APP_PORT_DISPOSABLE"
    ;;
  *) sed -n '2,13p' "$0"; exit 2 ;;
esac
