# Dual-path hosting architecture

Cherri Hosting runs one hosting engine with two front doors.

**Path A — Standalone, works today.** A developer hosts on Cherri, pastes the Pi `validation-key.txt` value, and gives `develop.pi` the Cherri hosted URL. Cherri serves the key, Pi Browser headers, and PiNet metadata. No Pi Core Team permission is required.

**Path B — Plug-and-play native adapter.** The same engine is reachable through a versioned provider API and a swappable `DomainDriver`. When Pi Core Team grants native `*.pinet.com` / `.pi` DNS or webhook access, operators set `DOMAIN_DRIVER=pinet-native-dns` and the Core Team credentials. Site provisioning, deploys, rollbacks, and status stay on the same routes.

## Shared engine

Both paths use:

- Per-site `validation-key.txt` storage and public serving at `/hosted/:id/validation-key.txt`
- Pi Browser headers (CSP with `sdk.minepi.com`, `socialchain.app`, PiNet `frame-ancestors`; no `X-Frame-Options`)
- PiNet manifest + Open Graph helper
- Free vs Paid Full-Stack capability definitions (`GET /api/hosting/tiers`)
- Hosted URLs under `/hosted/:id/`

Path A writes keys through the authenticated project API. Path B writes sites through `/api/v1/provider/*`. Public verification does not care which door created the site.

## Domain drivers

`server/src/services/dns/driver.ts` defines `provision`, `verify`, `getStatus`, `teardown`, and `getCapabilities`.

| Driver | Env | Behavior today |
| --- | --- | --- |
| `standalone-url` | default | Cherri-hosted URL, validation-key serving, CNAME/TXT guidance. Does not claim `.pi` DNS is connected. |
| `pinet-native-dns` | `DOMAIN_DRIVER=pinet-native-dns` | Calls Pi Core Team DNS API when `PINET_NATIVE_DNS_API_URL` and `PINET_NATIVE_DNS_API_KEY` are set. Otherwise returns `PENDING_CORE_TEAM` and writes no DNS. |

Switching drivers does not change deploy, pin, or rollback code.

## Provider API

`/api/v1/provider/*` is authenticated with `X-Cherri-Provider-Key` or `Authorization: Bearer`, compared in timing-safe form, rate-limited, and validated with Zod.

- `GET /capabilities` — tiers, runtimes, active DNS driver, Pi Auth mode, limits
- `POST /sites` — provision a site (`Idempotency-Key` supported)
- `POST /sites/:siteId/deployments` — create a deployment, return live/preview URL + id
- `POST /sites/:siteId/domains` — attach a domain through the active driver
- `GET /sites/:siteId/status` — health, active deployment, domain, resource usage
- `POST /sites/:siteId/rollback` — restore a prior deployment id

The OpenAPI document is `docs/openapi/provider-provisioning-v1.yaml`. MCP tools for Pi's Developer Web Console are in `docs/mcp/cherri-hosting-tools.json`.

## What this change does not do

It does not modify live production infrastructure, merge to `main`, or claim that `.pi` DNS is delegated. Native DNS stays honest until Core Team credentials exist.
