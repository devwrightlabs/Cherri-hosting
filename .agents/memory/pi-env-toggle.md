---
name: Pi env toggle (testnet/mainnet)
description: How TEST|LIVE environment switching works and the honesty rules that gate mainnet.
---

## Decision
The Pi environment (`testnet`|`mainnet`) is a standalone reactive store (`client/src/lib/piEnv.ts`, `useSyncExternalStore` + localStorage), NOT part of AuthProvider/PiSDKProvider. `getEnv()` is readable synchronously so the SDK init path can use `sandbox: sandboxFor(getEnv())`. Switching env re-inits the Pi SDK then re-authenticates (calls `signIn()` directly, no `signOut()` — that would double-fire the auto-sign-in effect).

**Why:** the SDK `sandbox` flag must be decided before/independently of React auth state, and a switch must deterministically re-init then re-auth. Keeping env outside the providers avoids init/auth ordering races.

## Honesty gating (critical — never fake real Pi)
- Mainnet is real only when the client build has `VITE_PI_MAINNET_ENABLED=true` AND the server checklist in `mainnetReadiness()` passes: `MAINNET_ENABLED=true`, `PI_NETWORK=mainnet`, a non-empty `PI_API_KEY_MAINNET`, `PI_SANDBOX` not true, and `NODE_ENV=production`. A mainnet key alone does not arm charges. Dev/test runtimes cannot charge mainnet.
- Client: when mainnet is disabled, the app refuses to boot into OR switch to mainnet (`readInitial` + `setEnv` both force/refuse), regardless of stale localStorage / `VITE_PI_ENV`.
- Server: `serverKeyFor('mainnet')` returns a key only when that checklist passes, and it has NO testnet fallback. Otherwise the call is an honest 503 (`MainnetNotReadyError`). `serverKeyFor('testnet')` falls back to legacy `PI_API_KEY`. The checklist is on `GET /api/status` (`piMainnet`) and `npm run mainnet:check`. It never prints the key.
- `env` is threaded through every Pi API call + `createPayment` metadata, persisted on `Subscription.env`, and cross-checked (request env must equal `metadata.env`) on complete/verify.

**How to apply:** any new Pi-money flow must thread `env`, call `mainnetBlockedFor` (or `serverKeyFor`) so mainnet stays refused until the full checklist passes, and degrade with an honest 503 rather than faking success. Do not broadcast an app-to-user refund from this server.
