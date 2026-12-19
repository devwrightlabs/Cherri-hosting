---
name: Build security (untrusted user code)
description: How Cherri runs strangers' code at build time, the dependency policy, and the residual risk that cannot be removed on this host.
---

# Build security — running strangers' code

Cherri builds (and the future backend lane runs) **untrusted user code**. The
build host is Replit/NixOS with **no Docker / cgroups / root**, so true container
isolation is impossible here. The builder is a **hardened local runner**, NOT a
container — never claim otherwise. `getBuildIsolation()` reports
`containerized:false` and is surfaced per-build via `job.security` + the
`/builds/:jobId` poll route. Honesty over fake isolation.

## Dependency policy (env `BUILD_DEPENDENCY_POLICY`, default BALANCED)
- strict / balanced → install runs with `--ignore-scripts` (CLI flag beats a
  project `.npmrc`); permissive → scripts run, suspicious ones flagged.
- BALANCED additionally **rebuilds** native packages so real apps still work —
  but ONLY when their identity is proven.

## The non-obvious rule: provenance comes from the LOCKFILE, not package.json
**Why:** a "vetted allowlist" of native packages (esbuild, sharp, @swc/core, …)
is only meaningful because on the **public npm registry a name is globally
unique** — so a registry-sourced `esbuild` genuinely IS the vetted package. The
ONLY way to smuggle attacker code under an allowlisted name is to redirect that
name to a non-registry source (file:/link:/git/url/`npm:` alias/override) or pin
a malicious tarball in the lockfile.

**How to apply:** before re-running an allowlisted package's lifecycle scripts
(`npm rebuild`), prove every installed copy resolves from
`https://registry.npmjs.org/` with integrity and is not a link, by parsing the
post-install `package-lock.json` (`proveRegistryFromNpmLock`). Root
package.json specs are NOT provenance — they miss lockfile-pinned tarballs and
transitive/hoisted fake copies. Also require the installed `.name === name` and
that the root hasn't redirected it. pnpm/yarn rebuilds are **disabled** (their
lockfiles aren't verified yet) — skip + log honestly, never guess. Any future
change to the rebuild path MUST keep lockfile-based proof or it reopens a hole.

## Where the build runs
`describeRemoteBuilder()` is available only when `BUILD_WORKER_URL` is an
http(s) origin with no userinfo and `BUILD_WORKER_SECRET` is 64 hex characters
(`openssl rand -hex 32`) on the API. The API then HMAC-signs a zip of the
source and polls the worker (`server/src/buildWorker.ts`). Production
(`NODE_ENV=production`) **refuses** the in-process runner unless
`ALLOW_INPROCESS_BUILDS=true` (local break-glass — never on a public host).
A remote failure does not fall back to the API process.

The worker process must not have API secrets. `assertWorkerBootSafe` exits if
`DATABASE_URL`, `PI_API_KEY*`, `PINATA_*`, `JWT_SECRET`, `ENV_ENCRYPTION_KEY`, `PI_PROXY_ENCRYPTION_KEY`, `CLOUDFLARE_API_TOKEN`, `R2_*` keys, and the other names in
`buildWorkerConfig.ts` are set. It prints the names, never the values. Build
steps drop to `BUILD_WORKER_RUN_UID` when the worker is root so they cannot
read `/proc/<worker>/environ`. `buildEnv()` is still a whitelist and does not
receive `BUILD_WORKER_SECRET`.

`getBuildIsolation()` reports `remote-worker` / `containerized: true` only when
`CHERRI_BUILD_WORKER=1` (the worker process). The API process still reports
`local-hardened` / `containerized: false`. The worker is one shared service,
not a fresh container per build, and registry egress is not filtered yet.
Do not expand the allowlist casually.

Deploy: `docs/BUILD-WORKER.md`, `server/Dockerfile.build-worker`, and the
`Cherri-build-worker` service in `.railway/railway.ts` (private network only).

## Per-app DB credential isolation
`assertPerAppDbIsolation()` (provisioningService) enforces that a user backend's
`DATABASE_URL` is a Railway var ref `${{<svc>.DATABASE_URL}}` to its OWN Postgres
— never a literal connection string and never Cherri's master `DATABASE_URL`.
