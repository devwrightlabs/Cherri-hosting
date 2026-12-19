# Isolated build worker

Site builds run untrusted install and build scripts. Those commands run on a
**separate worker process** that is not given the main app's secrets
(`DATABASE_URL`, Pi API keys, Pinata credentials, `JWT_SECRET`, signing keys,
Cloudflare and R2 credentials, `ENV_ENCRYPTION_KEY`, and the rest of the
denylist in `server/src/worker/isolation.ts`).

The app sends source, then polls status, logs, and a zip of the built files.
The worker never talks to the database and never pins or deploys. Preview and
pin stay on the app, after the artifact comes back.

This is process and host isolation. It is **not** a fresh container per build.
`containerized` stays `false`. `secretIsolated` is `true` only for the remote
worker.

## Production default

Production does **not** fall back to the in-process runner.

| Configuration | What happens |
| --- | --- |
| `BUILD_WORKER_URL` and `BUILD_WORKER_TOKEN` both set | Builds go to the worker |
| Only one of those is set | Builds are refused |
| `NODE_ENV=production` and no worker | Builds are refused |
| `BUILD_RUNNER=local` in production | Ignored if a worker is configured; otherwise builds are refused |
| `BUILD_RUNNER=local` and `NODE_ENV` is not `production`, and no worker URL/token | In-process hardened runner (development only) |
| Nothing set, not production | Builds are refused until you opt in |

A URL with embedded `user:password` is refused. Put the shared secret only in
`BUILD_WORKER_TOKEN`.

The dependency policy (`BUILD_DEPENDENCY_POLICY`, default `balanced`) is read
**on the worker**. The app cannot flip the worker into permissive mode.

## Authenticated interface

Every `/v1` request needs:

- `Authorization: Bearer <BUILD_WORKER_TOKEN>`
- `X-Cherri-Timestamp` — unix milliseconds, within 5 minutes
- `X-Cherri-Nonce` — single use inside that window
- `X-Cherri-Signature` — HMAC-SHA256 of `timestamp, nonce, METHOD, path+query, sha256(body)`, keyed by the token

`GET /health` is unauthenticated and returns `{ "ok": true, "role": "build-worker" }`.
It does not expose the environment.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/v1/builds` | Queue a build (`id`, `packageManager`, base64 `files`) |
| `GET` | `/v1/builds/:id` | Status |
| `GET` | `/v1/builds/:id/logs?offset=` | Log bytes from `offset` |
| `GET` | `/v1/builds/:id/artifact` | Zip of the output directory when status is `DONE` |
| `DELETE` | `/v1/builds/:id` | Cancel a queued or running build |

The worker listens on port **4100** by default. Keep that port on a private
network. Compose publishes it on `127.0.0.1` only.

## Run the worker by itself

From `server/`, after `npm run build`:

```bash
export BUILD_WORKER_TOKEN="$(openssl rand -hex 32)"
./scripts/run-build-worker.sh
```

`run-build-worker.sh` starts Node with `env -i`, so secrets in your shell are
not inherited. The process still exits if a denylisted variable is present.

For local iteration without a prior compile:

```bash
# Do not export the app .env into this shell.
export BUILD_WORKER_TOKEN="$(openssl rand -hex 32)"
npm run worker
```

Point the app at it (and do **not** set `BUILD_RUNNER=local` if you want the
remote path):

```bash
BUILD_WORKER_URL=http://127.0.0.1:4100
BUILD_WORKER_TOKEN=<the same token>
```

Optional worker knobs: `PORT`, `BUILD_DEPENDENCY_POLICY`, `BUILD_CPU_SECONDS`,
`BUILD_MAX_FILE_BYTES`, `BUILD_MAX_PROCESSES`, `BUILD_ADDRESS_SPACE_BYTES`,
`BUILD_WORKER_MAX_BODY_BYTES` (JSON body cap, default 1.5 GiB).

## Docker Compose

`docker-compose.yml` starts `build-worker` next to the API. The worker service
receives only `BUILD_WORKER_TOKEN` and `BUILD_DEPENDENCY_POLICY`. The API
receives `BUILD_WORKER_URL=http://build-worker:4100` and the same token, plus
the usual app secrets.

Generate a token and export it before `docker-compose up` (Compose reads it
from the shell or a repo-root `.env`):

```bash
openssl rand -hex 32
```

Do not add `env_file: server/.env` to the worker service. That file holds the
app secrets the worker exists to avoid.

To build the image alone, from the repo root:

```bash
docker build -f server/Dockerfile.worker -t cherri-build-worker server
```

The image compiles `tsconfig.worker.json` (worker graph only) and does not run
Prisma. Run it with the same limited environment as the compose service.

## Local development without a worker

`server/.env.example` sets `BUILD_RUNNER=local`. That is the explicit opt-in
for `npm run dev`. It is refused when `NODE_ENV=production`.

Startup logs either the worker origin (no token) or the reason builds are
refused. `GET /api/status` includes `integrations.buildRunner`:
`remote-worker`, `local-hardened`, or `unavailable`. The worker URL and token
are not included.

## What the worker will not do

- Read or write the Cherri database
- Call Pi, Pinata, Railway, or the signing code
- Fall back to building inside the API process
- Claim that each build has its own container

Per-build CPU and memory are still bounded by the wall-clock timeout, the
single-build queue, and best-effort `ulimit`s — the same limits as the local
runner — not by a cgroup.
