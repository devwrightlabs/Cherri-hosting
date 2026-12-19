# Cloudflare-first hybrid hosting

Cherri Hosting publishes sites to **Cloudflare Edge by default**. Pinata IPFS is an optional paid add-on. The Node/Express/Prisma server remains the control plane. This document is a runbook; it does not change live production infrastructure.

## Architecture

| Layer | Default | Optional |
| --- | --- | --- |
| Control plane | Node.js + Express + Prisma + PostgreSQL | Cloudflare Worker + D1 scaffolding in `workers/` |
| Site hosting | Cloudflare Pages (or the local preview adapter when Pages keys are unset) | Pinata IPFS pin of the same bundle |
| Bundle storage | Local `.hosted-sites/` in preview-adapter mode | R2 bucket `R2_BUCKET` |
| Rollback | Re-point current version; Pages rollback API when a live deployment id exists | IPFS CIDs stay immutable; rollback changes which Cloudflare version is current |

Deploy path:

1. User stages and verifies a build (unchanged).
2. `POST /api/deployments/:stageId/pin` deploys to Cloudflare Edge.
3. If the Pinata IPFS add-on toggle is on **and** Pinata is configured, the same bundle is pinned.
4. If the toggle is on and Pinata is **not** configured, the Cloudflare deploy still succeeds and the API stores an actionable `ipfsAddonMessage`.
5. Each successful deploy gets a monotonic `versionNumber` and an instant `previewUrl`.
6. `POST /api/deployments/:id/rollback` marks that version current.

## Environment

Required for live Pages deploys:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` (Pages Write)
- `CLOUDFLARE_PAGES_PROJECT`

Optional:

- `R2_BUCKET` — bundle archive storage
- `PINATA_JWT` or `PINATA_API_KEY` + `PINATA_API_SECRET` — IPFS add-on only
- `PUBLIC_APP_URL` — origin used for local preview URLs
- `HOSTED_SITES_DIR` — local bundle directory (defaults to `server/.hosted-sites`)

Core boot, `/healthz`, `/readyz`, and Cloudflare deploys succeed with **zero Pinata credentials**.

When Cloudflare Pages keys are unset, `CloudflareHostingProvider` writes the bundle locally and returns `/hosted/:projectId/vN/index.html` preview URLs. That keeps local development and tests free of Railway, Pinata, and Cloudflare spend.

## Local runbook

```bash
cp server/.env.example server/.env
# Fill DATABASE_URL. Leave Pinata and Cloudflare keys blank for local preview mode.

cd server && npm install && npx prisma generate --schema ../prisma/schema.prisma
npx prisma migrate deploy --schema ../prisma/schema.prisma
npm run dev

cd client && npm install && npm run dev
```

Open a project, deploy, then use **Open live preview**. Use **Roll back to vN** on Project Detail to restore an earlier version.

## Cloudflare Worker / D1 scaffolding

These files are scaffolding only. Do not run `wrangler deploy` or `wrangler d1 execute` against a live account from this change.

- `wrangler.jsonc` — Worker, D1, optional R2 bindings
- `workers/src/index.ts` — Worker API adapter (`/health`, `/api/status`, project reads)
- `workers/schema.sql` and `workers/migrations/0001_init.sql` — D1 tables matching projects, deployments, and versions

When an operator later chooses to host the control plane on Cloudflare:

1. Create a D1 database and put its id in `wrangler.jsonc`.
2. Apply `workers/schema.sql`.
3. Optionally create the R2 bucket named in `R2_BUCKET`.
4. Keep the Express server until the Worker adapter covers auth, billing, and staged builds.

## Honesty rules

- Never report a Pages URL unless a live Pages deploy returned one.
- Never fail a Cloudflare deploy because Pinata is missing.
- Never treat Pinata as required for health checks.
- Rollback never deletes later versions; it only changes which version is current.
