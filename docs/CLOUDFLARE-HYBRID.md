# Cloudflare-first hybrid hosting

Cherri Hosting publishes sites to **Cloudflare Edge by default**. Pinata IPFS is an optional paid add-on. The Node/Express/Prisma server remains the control plane. This document is a runbook; it does not change live production infrastructure.

## Architecture

| Layer | Default | Optional |
| --- | --- | --- |
| Control plane | Node.js + Express + Prisma + PostgreSQL | Cloudflare Worker API adapter in `workers/` |
| Site hosting | R2 prefixes + edge-router Worker | Pinata IPFS pin of the same bundle |
| Bundle storage | Local `.hosted-sites/r2/` when R2 keys are unset | R2 bucket `R2_BUCKET` |
| Rollback | Re-point that project's `active.json` only | IPFS CIDs stay immutable |
| Paid full-stack DB | One D1 database per tenant (`cherri-tenant-{projectId}`) | Stubbed locally when Cloudflare credentials are missing |

**Do not deploy every tenant into one shared Cloudflare Pages project.** That overwrites the previous tenant's site. Each deploy is immutable under:

```
projects/{projectId}/{deployId}/...
projects/{projectId}/active.json
```

Deploy path:

1. User stages and verifies a build (unchanged).
2. `POST /api/deployments/:stageId/pin` uploads the bundle to that project's R2 prefix, then writes only that project's active pointer.
3. The edge-router Worker (`workers/edge-router/`) resolves custom hostname, subdomain slug, or `/hosted/:slug`, reads `active.json`, and serves `projects/{projectId}/{deployId}/<path>` with MIME types, SPA fallback, and Pi Browser CSP. `X-Frame-Options` is never sent.
4. If the Pinata IPFS add-on toggle is on **and** Pinata is configured, the same bundle is pinned.
5. If the toggle is on and Pinata is **not** configured, the Cloudflare deploy still succeeds and the API stores an actionable `ipfsAddonMessage`.
6. `POST /api/deployments/:id/rollback` updates only that project's active pointer. Other tenants and prior prefixes stay intact.

## Environment

Required for live R2 deploys:

- `CLOUDFLARE_ACCOUNT_ID`
- `R2_BUCKET`
- `CLOUDFLARE_API_TOKEN` **or** `R2_ACCESS_KEY_ID` + `R2_SECRET_ACCESS_KEY`

Optional:

- `PUBLIC_EDGE_URL` — origin used for live preview URLs
- `PINATA_JWT` or `PINATA_API_KEY` + `PINATA_API_SECRET` — IPFS add-on only
- `PUBLIC_APP_URL` — origin used for local preview URLs
- `HOSTED_SITES_DIR` — local bundle directory (defaults to `server/.hosted-sites`)

`CLOUDFLARE_PAGES_PROJECT` is unused by the default engine. Core boot, `/healthz`, `/readyz`, and Cloudflare deploys succeed with **zero Pinata credentials**.

When R2 keys are unset, `CloudflareHostingProvider` writes the bundle to the local R2 adapter and returns `/hosted/:projectId/vN/index.html` preview URLs.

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

- `wrangler.jsonc` — control-plane Worker, D1, R2 bindings
- `workers/src/index.ts` — Worker API adapter (`/health`, `/api/status`, project reads)
- `workers/edge-router/` — production hostname/slug router that serves tenant sites from R2
- `workers/schema.sql` and `workers/migrations/` — D1 tables matching projects, deployments, versions, and per-tenant database metadata

When an operator later chooses to host sites on Cloudflare:

1. Create the R2 bucket named in `R2_BUCKET`.
2. Deploy `workers/edge-router` and bind that bucket.
3. Point tenant hostnames / `*.cherri.app` at the edge router.
4. Provision one D1 database per paid full-stack project; never reuse a database across tenants.

## Honesty rules

- Never report a live edge URL unless the R2 upload and active pointer write succeeded.
- Never fail a Cloudflare deploy because Pinata is missing.
- Never treat Pinata as required for health checks.
- Rollback never deletes later versions; it only changes that project's current pointer.
- Never share one Pages project or one D1 database across tenants.
