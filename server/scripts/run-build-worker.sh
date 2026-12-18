#!/bin/sh
# Start the isolated build worker with a clean environment.
#
# Anything in the parent shell — DATABASE_URL, PI_API_KEY, PINATA_*, JWT_SECRET,
# and the rest of the app — is dropped on purpose. The process also refuses to
# start if a denylisted secret is still present.
#
# Usage (from anywhere):
#   BUILD_WORKER_TOKEN="$(openssl rand -hex 32)" server/scripts/run-build-worker.sh
#
# Requires `npm run build` in server/ first (or use `npm run worker` for tsx).

set -eu

cd "$(dirname "$0")/.."

if [ -z "${BUILD_WORKER_TOKEN:-}" ]; then
  echo "BUILD_WORKER_TOKEN is required (a dedicated secret, 16+ characters)." >&2
  exit 1
fi

if [ ! -f dist/worker/index.js ]; then
  echo "dist/worker/index.js is missing. From server/, run: npm run build" >&2
  exit 1
fi

exec env -i \
  PATH="${PATH:-/usr/local/bin:/usr/bin:/bin}" \
  HOME="${HOME:-/tmp}" \
  NODE_ENV="${NODE_ENV:-production}" \
  PORT="${PORT:-4100}" \
  BUILD_WORKER_TOKEN="$BUILD_WORKER_TOKEN" \
  BUILD_DEPENDENCY_POLICY="${BUILD_DEPENDENCY_POLICY:-balanced}" \
  BUILD_CPU_SECONDS="${BUILD_CPU_SECONDS:-}" \
  BUILD_MAX_FILE_BYTES="${BUILD_MAX_FILE_BYTES:-}" \
  BUILD_MAX_PROCESSES="${BUILD_MAX_PROCESSES:-}" \
  BUILD_ADDRESS_SPACE_BYTES="${BUILD_ADDRESS_SPACE_BYTES:-}" \
  BUILD_WORKER_MAX_BODY_BYTES="${BUILD_WORKER_MAX_BODY_BYTES:-}" \
  node dist/worker/index.js
