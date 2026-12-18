---
name: Build security (untrusted user code)
description: How Cherri runs strangers' code at build time, the dependency policy, and the residual risk that cannot be removed on this host.
---

# Build security — running strangers' code

Cherri builds (and the future backend lane runs) **untrusted user code**.
Production dispatches builds to a **separate worker process** (`BUILD_WORKER_URL`
+ `BUILD_WORKER_TOKEN`) that refuses to start if app secrets are in its
environment. That is secret isolation, not a fresh container per build:
`getBuildIsolation()` keeps `containerized:false` and sets `secretIsolated:true`
only for the remote worker. It is surfaced per-build via `job.security` + the
`/builds/:jobId` poll route. Honesty over fake isolation.

`BUILD_RUNNER=local` is an explicit non-production opt-in for the hardened
in-process runner. Production never falls back to it, including when the worker
is only half-configured. See `docs/BUILD-WORKER.md`.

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

## Residual risk
The user's own `build` script still runs arbitrary code. On the worker that is
outside the app process (sanitized throwaway env+HOME, 0700 temp dirs,
wall-clock timeout with process-group SIGKILL, best-effort ulimit -t/-f, output
caps, single-build queue) and the worker host is not given app secrets.
RSS/CPU are NOT hard-capped (no cgroups), and builds on one worker share that
host — `describeRemoteBuilder()` reports whether the worker is configured and
does not claim a container. Do not expand the allowlist casually. The local
runner, when explicitly enabled, still shares the app host; its child env is
sanitized but `secretIsolated` stays false.

## Per-app DB credential isolation
`assertPerAppDbIsolation()` (provisioningService) enforces that a user backend's
`DATABASE_URL` is a Railway var ref `${{<svc>.DATABASE_URL}}` to its OWN Postgres
— never a literal connection string and never Cherri's master `DATABASE_URL`.
