# Isolated build worker

Untrusted site builds (`npm install` / `npm run build` of user uploads) run in a
separate process from the Cherri API. The API holds the database URL, Pi keys,
and Pinata credentials. The worker does not. If those variables are present,
the worker exits before it accepts a job.

The API sends each build as a zip and polls for status and the output archive.
Every request is HMAC-SHA256 signed with a shared secret. A bad, stale (over 5
minutes), or mismatched signature is rejected. Production does not fall back
to building inside the API process.

## Environment

Generate one secret and set it on **both** services:

```bash
openssl rand -hex 32
```

That value is 64 hex characters. Placeholders and shorter strings are treated
as "not configured".

| Variable | API service | Build worker | Notes |
| --- | --- | --- | --- |
| `BUILD_WORKER_URL` | yes | no | Origin only, for example `http://cherri-build-worker.railway.internal:4100`. No userinfo, query, or path. |
| `BUILD_WORKER_SECRET` | yes | yes | Same 64-hex value. This is the only shared credential. |
| `BUILD_WORKER_MAX_SOURCE_BYTES` | optional | optional | Default 512 MiB compressed and uncompressed cap. Set the same number on both if you change it. |
| `CHERRI_BUILD_WORKER` | no | `1` | Set in the worker image. Marks this process as the isolated runner. |
| `BUILD_WORKER_RUN_UID` / `BUILD_WORKER_RUN_GID` | no | `10001` | Build steps drop to this user when the worker is root, so they cannot read the worker's environment. |
| `BUILD_DEPENDENCY_POLICY` | optional | yes | `balanced` (default), `strict`, or `permissive`. The worker is the process that enforces it. |
| `ALLOW_INPROCESS_BUILDS` | local dev only | no | Exact string `true` lets a **production** API process build in-process. Do not set this on a public host. |

Do **not** set any of these on the worker: `DATABASE_URL`, `DIRECT_URL`,
`JWT_SECRET`, `PI_API_KEY` (including `_MAINNET` / `_TESTNET`),
`PI_PROXY_ENCRYPTION_KEY`, `ENV_ENCRYPTION_KEY`, `CHERRI_PROVIDER_API_KEY`,
`PINET_NATIVE_DNS_API_KEY`, `PINATA_*`, `SUPABASE_*`, `RAILWAY_API_TOKEN`,
`CLOUDFLARE_API_TOKEN`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
snapshot/S3 keys, `AWS_SECRET_ACCESS_KEY`, `GITHUB_TOKEN`, `NPM_TOKEN`.
Boot fails and names the variables without printing their values.

`NODE_ENV=production` on the API with no usable worker URL/secret refuses new
builds. `NODE_ENV=development` (local `npm run dev`) still uses the hardened
in-process runner when the worker is not configured.

## Local worker

From `server/`:

```bash
export BUILD_WORKER_SECRET="$(openssl rand -hex 32)"
export CHERRI_BUILD_WORKER=1
npm run worker:dev
```

Point the API at it with the same secret:

```bash
BUILD_WORKER_URL=http://127.0.0.1:4100
BUILD_WORKER_SECRET=<the same value>
```

Docker Compose starts the worker as `build-worker` and sets
`BUILD_WORKER_URL=http://build-worker:4100` on the API. Put
`BUILD_WORKER_SECRET` in the root `.env` that Compose reads. The worker
service's environment block does not include API secrets.

## Railway

`.railway/railway.ts` declares a second service, `Cherri-build-worker`:

- Dockerfile: `server/Dockerfile.build-worker` (context is the repo root)
- Start: `node dist/buildWorker.js`
- Health check: `GET /health` (unauthenticated, no secrets in the body)
- Private network endpoint: `cherri-build-worker`
- No public domain

After `railway config plan` / `railway config apply` (human step — do not apply
from an unattended agent):

1. Set `BUILD_WORKER_SECRET` on **Cherri-hosting** and **Cherri-build-worker**
   to the same `openssl rand -hex 32` output. The repo stores `preserve()` so
   the value is never committed.
2. Confirm the worker's `RAILWAY_PRIVATE_DOMAIN` and the port in its log line
   `cherri-build-worker listening port=...`. The API's `BUILD_WORKER_URL`
   must be `http://<that-domain>:<that-port>`. The checked-in value assumes
   `http://cherri-build-worker.railway.internal:4100`.
3. Do not copy the API service's variables onto the worker. Railway shared
   variables that include `DATABASE_URL` or provider tokens will fail the
   worker's boot on purpose.
4. Leave the worker off the public internet. The API reaches it on the private
   network. `/health` is the only unauthenticated route.

The image installs git, a C toolchain, pnpm, yarn, and a pinned Bun so
typical frontend builds can run, including projects with `bun.lock` /
`bun.lockb`. `bun` is on `PATH` for the non-root build user.

## What is and is not isolated

- The worker is a separate container and a separate environment from the API.
  User code does not see Cherri's database or payment credentials.
- Build steps run as uid 10001, not as the process that holds
  `BUILD_WORKER_SECRET`.
- The child environment is a whitelist (`PATH`, a throwaway `HOME`, `CI`).
  The worker secret is not in it.
- Builds are still one at a time on a shared worker, not a fresh container
  per build. Package-registry egress is allowed and not filtered yet.
- A failed or unreachable worker fails the build. It does not run the build
  inside the API.
