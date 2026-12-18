#!/usr/bin/env bash
# Cherri Hosting — compressed Postgres backup with checksum and retention.
# See docs/DB-BACKUPS.md. Never prints DATABASE_URL.
set -euo pipefail
umask 077

usage() {
  cat <<'EOF'
Usage: backup-db.sh

Creates a timestamped gzip pg_dump of DATABASE_URL, writes a sha256 sidecar,
verifies that checksum, and prunes older cherri-*.sql.gz dumps.

Environment:
  DATABASE_URL            Required. Not printed.
  BACKUP_DIR              Dump directory. Default: ./cherri-backups
  BACKUP_RETENTION_COUNT  How many newest dumps to keep. Default: 14. Minimum: 1.
  BACKUP_RETENTION_DAYS   Optional. Also delete dumps older than this many days.
  PG_DUMP_BIN             pg_dump executable. Default: pg_dump
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi
if [[ $# -ne 0 ]]; then
  usage >&2
  exit 2
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "backup-db: DATABASE_URL is required" >&2
  exit 2
fi

PG_DUMP_BIN="${PG_DUMP_BIN:-pg_dump}"
BACKUP_DIR="${BACKUP_DIR:-$PWD/cherri-backups}"
RETENTION_COUNT="${BACKUP_RETENTION_COUNT:-14}"

if ! [[ "$RETENTION_COUNT" =~ ^[1-9][0-9]*$ ]]; then
  echo "backup-db: BACKUP_RETENTION_COUNT must be a positive integer" >&2
  exit 2
fi
if [[ -n "${BACKUP_RETENTION_DAYS:-}" ]] && ! [[ "$BACKUP_RETENTION_DAYS" =~ ^[1-9][0-9]*$ ]]; then
  echo "backup-db: BACKUP_RETENTION_DAYS must be a positive integer" >&2
  exit 2
fi
if ! command -v "$PG_DUMP_BIN" >/dev/null 2>&1; then
  echo "backup-db: pg_dump not found" >&2
  exit 2
fi

mkdir -p "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%S)"
nanos="$(date -u +%N 2>/dev/null || true)"
if [[ -z "$nanos" || "$nanos" == *N* ]]; then
  nanos="$$"
fi
base="cherri-${stamp}${nanos}"
dest="$BACKUP_DIR/${base}.sql.gz"
n=0
while [[ -e "$dest" ]]; do
  n=$((n + 1))
  dest="$BACKUP_DIR/${base}-${n}.sql.gz"
done

tmp="$(mktemp)"
cleanup_tmp() { rm -f "$tmp"; }
trap cleanup_tmp EXIT

if ! "$PG_DUMP_BIN" --dbname="$DATABASE_URL" --no-owner --no-acl --format=plain >"$tmp"; then
  echo "backup-db: pg_dump failed" >&2
  exit 1
fi
if [[ ! -s "$tmp" ]]; then
  echo "backup-db: pg_dump produced an empty file" >&2
  exit 1
fi
if ! gzip -c "$tmp" >"$dest"; then
  rm -f "$dest"
  echo "backup-db: gzip failed" >&2
  exit 1
fi
rm -f "$tmp"
trap - EXIT

hash="$(sha256sum "$dest" | awk '{print $1}')"
printf '%s  %s\n' "$hash" "$(basename "$dest")" >"${dest}.sha256"
actual="$(sha256sum "$dest" | awk '{print $1}')"
if [[ "$actual" != "$hash" ]]; then
  rm -f "$dest" "${dest}.sha256"
  echo "backup-db: checksum verification failed" >&2
  exit 1
fi

prune_backups() {
  local dir="$1"
  local keep="$2"
  local -a files=()
  local mtime_s path
  while IFS=$'\t' read -r mtime_s path; do
    [[ -n "$path" ]] && files+=("$path")
  done < <(find "$dir" -maxdepth 1 -type f -name 'cherri-*.sql.gz' -printf '%T@\t%p\n' | sort -nr)

  local now cutoff="" i=0 f drop mtime
  now="$(date +%s)"
  if [[ -n "${BACKUP_RETENTION_DAYS:-}" ]]; then
    cutoff="$((now - BACKUP_RETENTION_DAYS * 86400))"
  fi

  for f in "${files[@]}"; do
    drop=0
    if (( i >= keep )); then
      drop=1
    fi
    if [[ -n "$cutoff" ]]; then
      mtime="$(stat -c %Y "$f")"
      if (( mtime < cutoff )); then
        drop=1
      fi
    fi
    if (( drop == 1 )); then
      rm -f "$f" "${f}.sha256"
    fi
    i=$((i + 1))
  done
}

prune_backups "$BACKUP_DIR" "$RETENTION_COUNT"
echo "backup-db: wrote $(basename "$dest")"
echo "backup-db: sha256 ${hash}"
