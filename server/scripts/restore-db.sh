#!/usr/bin/env bash
# Cherri Hosting — checksum-verified Postgres restore.
# The default (and --drill) path never writes to DATABASE_URL.
# See docs/DB-BACKUPS.md. Connection URLs are never printed.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage:
  restore-db.sh --check  <backup.sql.gz>
  restore-db.sh --drill  <backup.sql.gz>
  restore-db.sh <backup.sql.gz>          same as --drill
  restore-db.sh --restore <backup.sql.gz> --target-url <url> --confirm

--check
  Verify the sha256 sidecar and that gzip can read the dump. Writes nothing.

--drill
  Run --check. If DRILL_DATABASE_URL is unset, stop there (exit 0) and do not
  invoke psql. If it is set, restore into THAT database only.
  Refuses when DRILL_DATABASE_URL names the same host, port, and database as
  DATABASE_URL, even if the password differs.

--restore
  Overwrite --target-url. Requires --confirm.
  Refuses to target DATABASE_URL unless BOTH are set:
    RESTORE_OVERWRITE_SOURCE=yes
    --i-understand-this-overwrites-source

Environment:
  DATABASE_URL         Source URL, used only to refuse a drill/restore onto it.
  DRILL_DATABASE_URL   Optional scratch database for --drill.
  PSQL_BIN             psql executable. Default: psql
EOF
}

db_identity() {
  local url="$1"
  url="${url%%\?*}"
  url="${url#postgresql://}"
  url="${url#postgres://}"
  local db="${url##*/}"
  local hostport="${url#*@}"
  hostport="${hostport%%/*}"
  if [[ "$hostport" != *:* ]]; then
    hostport="${hostport}:5432"
  fi
  printf '%s/%s' "$hostport" "$db"
}

same_database() {
  local a="$1" b="$2"
  [[ -n "$a" && -n "$b" ]] || return 1
  [[ "$(db_identity "$a")" == "$(db_identity "$b")" ]]
}

verify_backup() {
  local file="$1"
  if [[ ! -f "$file" ]]; then
    echo "restore-db: backup not found" >&2
    exit 2
  fi
  local sidecar="${file}.sha256"
  if [[ ! -f "$sidecar" ]]; then
    echo "restore-db: checksum sidecar missing" >&2
    exit 1
  fi
  local expected actual
  expected="$(awk 'NR==1 { print $1 }' "$sidecar")"
  if [[ ! "$expected" =~ ^[0-9a-fA-F]{64}$ ]]; then
    echo "restore-db: checksum sidecar is invalid" >&2
    exit 1
  fi
  actual="$(sha256sum "$file" | awk '{print $1}')"
  if [[ "${actual,,}" != "${expected,,}" ]]; then
    echo "restore-db: checksum mismatch" >&2
    exit 1
  fi
  gzip -t "$file"
  echo "restore-db: integrity ok ($(basename "$file"))"
}

apply_dump() {
  local file="$1"
  local target="$2"
  local psql_bin="${PSQL_BIN:-psql}"
  if ! command -v "$psql_bin" >/dev/null 2>&1; then
    echo "restore-db: psql not found" >&2
    exit 2
  fi
  gunzip -c "$file" | "$psql_bin" "$target" -v ON_ERROR_STOP=1
  echo "restore-db: restore applied"
}

mode=""
file=""
target=""
confirm=no
understand=no

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --check|--drill|--restore)
      mode="${1#--}"
      shift
      ;;
    --target-url)
      if [[ $# -lt 2 ]]; then
        echo "restore-db: --target-url needs a value" >&2
        exit 2
      fi
      target="$2"
      shift 2
      ;;
    --confirm)
      confirm=yes
      shift
      ;;
    --i-understand-this-overwrites-source)
      understand=yes
      shift
      ;;
    --)
      shift
      break
      ;;
    -*)
      echo "restore-db: unknown option $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [[ -z "$file" ]]; then
        file="$1"
        shift
      else
        echo "restore-db: unexpected argument" >&2
        exit 2
      fi
      ;;
  esac
done

if [[ -z "$mode" && -n "$file" ]]; then
  mode="drill"
fi
if [[ -z "$mode" || -z "$file" ]]; then
  usage >&2
  exit 2
fi

verify_backup "$file"

case "$mode" in
  check)
    exit 0
    ;;
  drill)
    if [[ -z "${DRILL_DATABASE_URL:-}" ]]; then
      echo "restore-db: drill passed (integrity only; DRILL_DATABASE_URL unset, nothing was restored)"
      exit 0
    fi
    if [[ -n "${DATABASE_URL:-}" ]] && same_database "$DRILL_DATABASE_URL" "$DATABASE_URL"; then
      echo "restore-db: refusing to drill against the source database" >&2
      exit 3
    fi
    apply_dump "$file" "$DRILL_DATABASE_URL"
    echo "restore-db: drill restore applied to the drill database only"
    ;;
  restore)
    if [[ "$confirm" != "yes" || -z "$target" ]]; then
      echo "restore-db: --restore requires --target-url and --confirm" >&2
      exit 2
    fi
    if [[ -n "${DATABASE_URL:-}" ]] && same_database "$target" "$DATABASE_URL"; then
      if [[ "${RESTORE_OVERWRITE_SOURCE:-}" != "yes" || "$understand" != "yes" ]]; then
        echo "restore-db: refusing to overwrite the source database" >&2
        exit 3
      fi
    fi
    apply_dump "$file" "$target"
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
