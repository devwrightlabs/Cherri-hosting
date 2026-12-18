/**
 * Run one project's install + build inside a throwaway directory.
 *
 * This is the code the isolated worker executes. It also serves the explicit
 * local development runner. Either way the child process gets a sanitized
 * environment — the caller's secrets are not copied in. The caller decides
 * whether this process is allowed to build at all (see selectBuildRunner);
 * this module does not re-check that, so the worker can build while the app
 * host refuses to.
 */

import { spawn } from 'child_process';
import crypto from 'crypto';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import { DeployFile, getMimeType, shouldIgnoreFile } from '../utils/deployFiles';
import { logger } from '../utils/logger';
import {
  augmentInstallArgs,
  BUILD_SCRIPT_ALLOWLIST,
  findShadowedAllowlisted,
  getBuildSecurityPolicy,
  getWorkerBuildSecurityDisclosure,
  proveRegistryFromNpmLock,
  rebuildArgs,
  resourceWrapper,
  scanPackageScripts,
  type BuildResourceLimits,
  type BuildSecurityDisclosure,
  type BuildSecurityPolicy,
} from './buildSecurity';
import type { PackageManager } from './buildTypes';

export const INSTALL_TIMEOUT_MS = 5 * 60 * 1000;
export const BUILD_TIMEOUT_MS = 5 * 60 * 1000;
export const MAX_OUTPUT_FILES = 5000;
export const MAX_OUTPUT_BYTES = 1024 * 1024 * 1024;

const OUTPUT_DIRS = ['dist', 'build', 'out', '_site', 'public'];

export type BuildIsolationKind = 'local' | 'worker';

export interface ExecuteBuildOptions {
  packageManager: PackageManager;
  files: DeployFile[];
  onLog?: (chunk: string) => void;
  onStatus?: (status: 'INSTALLING' | 'BUILDING' | 'COLLECTING') => void;
  policy?: BuildSecurityPolicy;
  /** `worker` when this process is the isolated build worker. */
  isolation?: BuildIsolationKind;
  installTimeoutMs?: number;
  buildTimeoutMs?: number;
  signal?: AbortSignal;
  workRoot?: string;
}

export type ExecuteBuildResult =
  | { ok: true; files: DeployFile[]; outputDir: string; security: BuildSecurityDisclosure }
  | { ok: false; error: string; security: BuildSecurityDisclosure };

/**
 * Sanitized environment for a build step — our secrets are never included.
 * Phase 9 also SCRUBS user/global npm + git config so an uploaded `.npmrc` /
 * `.netrc` (or one in a real HOME) cannot redirect the registry, inject auth, or
 * re-enable scripts: user/global config are pointed at empty paths in the
 * throwaway HOME, and git is stopped from prompting for credentials.
 */
export function buildEnv(homeDir: string, production: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: homeDir,
    CI: 'true',
    npm_config_cache: path.join(homeDir, '.npm-cache'),
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
    // Scrub user/global npm config — only the project's own .npmrc + our CLI
    // flags apply (and CLI flags win, so --ignore-scripts cannot be overridden).
    npm_config_userconfig: path.join(homeDir, '.npmrc'),
    npm_config_globalconfig: path.join(homeDir, '.npmrc-global'),
    PNPM_HOME: path.join(homeDir, '.pnpm'),
    // Never let a build hang on an interactive git/credential prompt.
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '/bin/true',
  };
  // Install must include devDependencies (build tools live there) → leave
  // NODE_ENV unset. The build step runs as production.
  if (production) env.NODE_ENV = 'production';
  return env;
}

function localDisclosure(policy: BuildSecurityPolicy): BuildSecurityDisclosure {
  return {
    dependencyPolicy: policy.mode,
    installScriptsBlocked: policy.blockInstallScripts,
    containerized: false,
    runner: 'local-hardened',
    secretIsolated: false,
    resourceLimits: policy.resources,
  };
}

interface StepResult {
  code: number | null;
  timedOut: boolean;
  cancelled: boolean;
}

/**
 * Spawn a command with shell:false in its own process group so a timeout (or
 * cancellation) can SIGKILL the whole tree. Rejects only on spawn errors.
 */
function runStep(
  onLog: (chunk: string) => void,
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  limits: BuildResourceLimits,
  signal?: AbortSignal,
): Promise<StepResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      resolve({ code: null, timedOut: false, cancelled: true });
      return;
    }
    onLog(`$ ${cmd} ${args.join(' ')}`);
    const wrapped = resourceWrapper(cmd, args, limits);
    const child = spawn(wrapped.cmd, wrapped.args, {
      cwd,
      env,
      shell: false,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let timedOut = false;
    let cancelled = false;
    let settled = false;

    const killTree = (): void => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      onLog(`\n✖ Step exceeded ${Math.round(timeoutMs / 1000)}s — killed.`);
      killTree();
    }, timeoutMs);

    const onAbort = (): void => {
      cancelled = true;
      onLog('\n✖ Build cancelled — killed.');
      killTree();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (d: Buffer) => onLog(d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => onLog(d.toString('utf8')));

    const finish = (result: StepResult | null, err?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(result as StepResult);
    };

    child.on('error', (err) => finish(null, err));
    child.on('close', (code) => finish({ code, timedOut, cancelled }));
  });
}

function installArgs(pm: PackageManager, hasLockfile: boolean): string[] {
  switch (pm) {
    case 'pnpm':
      return ['install', '--prod=false'];
    case 'yarn':
      return ['install', '--production=false'];
    case 'bun':
      return ['install'];
    default:
      return hasLockfile
        ? ['install', '--include=dev', '--no-audit', '--no-fund']
        : ['install', '--include=dev', '--no-audit', '--no-fund'];
  }
}

function buildArgs(): string[] {
  return ['run', 'build'];
}

/** Write source files, dropping traversal, absolute paths, and ignored/secret files. */
export async function stageSourceFiles(dir: string, files: DeployFile[]): Promise<void> {
  const rootResolved = path.resolve(dir);
  for (const f of files) {
    const rel = f.path.replace(/\\/g, '/');
    if (!rel || path.isAbsolute(rel)) continue;
    if (rel.split('/').some((seg) => seg === '..' || seg === '')) continue;
    if (shouldIgnoreFile(rel)) continue;
    const dest = path.resolve(dir, rel);
    if (dest !== rootResolved && !dest.startsWith(rootResolved + path.sep)) continue;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, f.buffer);
  }
}

async function findOutputDir(baseDir: string): Promise<string | null> {
  for (const name of OUTPUT_DIRS) {
    const candidate = path.join(baseDir, name);
    try {
      const stat = await fsp.stat(candidate);
      if (!stat.isDirectory()) continue;
      await fsp.access(path.join(candidate, 'index.html'));
      return name;
    } catch {
      // not present or no index.html — try the next
    }
  }
  return null;
}

export async function collectOutput(baseDir: string, outDir: string): Promise<DeployFile[]> {
  const root = path.join(baseDir, outDir);
  const out: DeployFile[] = [];
  let totalBytes = 0;
  let count = 0;

  async function walk(dir: string): Promise<void> {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).replace(/\\/g, '/');
      if (shouldIgnoreFile(rel)) continue;
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        count += 1;
        if (count > MAX_OUTPUT_FILES) {
          throw new Error(`Build output has more than ${MAX_OUTPUT_FILES} files.`);
        }
        const buffer = await fsp.readFile(full);
        totalBytes += buffer.length;
        if (totalBytes > MAX_OUTPUT_BYTES) {
          throw new Error('Build output exceeds the 1 GB limit.');
        }
        out.push({ buffer, path: rel, mimeType: getMimeType(rel) });
      }
    }
  }

  await walk(root);
  return out;
}

async function detectPresentAllowlisted(srcDir: string): Promise<string[]> {
  const present: string[] = [];
  for (const name of BUILD_SCRIPT_ALLOWLIST) {
    const pkgJson = path.join(srcDir, 'node_modules', ...name.split('/'), 'package.json');
    if (await exists(pkgJson)) present.push(name);
  }
  return present;
}

async function installedNameMatches(srcDir: string, name: string): Promise<boolean> {
  try {
    const raw = await fsp.readFile(
      path.join(srcDir, 'node_modules', ...name.split('/'), 'package.json'),
      'utf8',
    );
    return (JSON.parse(raw) as { name?: unknown }).name === name;
  } catch {
    return false;
  }
}

async function announceSecurityPolicy(
  onLog: (chunk: string) => void,
  policy: BuildSecurityPolicy,
  srcDir: string,
  isolation: BuildIsolationKind,
): Promise<void> {
  onLog(`\n=== Build security ===`);
  onLog(`Dependency policy: ${policy.mode}.`);
  if (policy.blockInstallScripts) {
    onLog(
      policy.rebuildAllowlisted
        ? 'Dependency install scripts are BLOCKED; afterwards, only registry-sourced packages from a vetted native-tools allowlist are rebuilt (anything redirected to a non-registry source stays blocked).'
        : 'Dependency install scripts are BLOCKED (strict mode).',
    );
  } else {
    onLog('Dependency install scripts WILL RUN (permissive mode); suspicious ones are flagged below.');
  }
  if (isolation === 'worker') {
    onLog(
      'Isolation: remote-worker (containerized: false, secret-isolated: true) — this worker is a separate process and is not given the app database, Pi, or signing secrets. Each build is not its own container.',
    );
  } else {
    onLog(
      'Isolation: local-hardened (containerized: false, secret-isolated: false) — explicit local development runner on the app host. No container/namespace isolation on this host.',
    );
  }

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(await fsp.readFile(path.join(srcDir, 'package.json'), 'utf8'));
  } catch {
    return;
  }
  const scan = scanPackageScripts(parsed);
  if (scan.hooks.length > 0) {
    const verb = policy.blockInstallScripts ? 'are BLOCKED' : 'will run';
    onLog(
      `⚠ This project declares install lifecycle scripts (${scan.hooks.join(', ')}) — they ${verb} under the current policy.`,
    );
  }
  for (const s of scan.suspicious) {
    onLog(`⚠ Flagged in "${s.hook}": ${s.label}.`);
  }
}

async function maybeRebuildAllowlisted(
  onLog: (chunk: string) => void,
  srcDir: string,
  homeDir: string,
  policy: BuildSecurityPolicy,
  packageManager: PackageManager,
  installTimeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (!policy.rebuildAllowlisted) return;
  const detected = await detectPresentAllowlisted(srcDir);
  if (detected.length === 0) return;

  if (packageManager !== 'npm') {
    onLog(
      `\nℹ ${detected.length} allowlisted native package(s) detected, but public-registry provenance can't be verified for ${packageManager} lockfiles yet — their install scripts stay BLOCKED (not rebuilt). Set BUILD_DEPENDENCY_POLICY=permissive if your app needs them.`,
    );
    return;
  }

  let lock: unknown = null;
  try {
    lock = JSON.parse(await fsp.readFile(path.join(srcDir, 'package-lock.json'), 'utf8'));
  } catch {
    onLog(
      `\nℹ No readable package-lock.json after install — registry provenance can't be proven, so allowlisted native packages were NOT rebuilt. Set BUILD_DEPENDENCY_POLICY=permissive if your app needs them.`,
    );
    return;
  }
  const proven = proveRegistryFromNpmLock(lock, detected);

  let userPkg: unknown = null;
  try {
    userPkg = JSON.parse(await fsp.readFile(path.join(srcDir, 'package.json'), 'utf8'));
  } catch {
    /* no/invalid package.json — rely on lockfile provenance + name check */
  }
  const shadowed = new Set(findShadowedAllowlisted(userPkg));

  const present: string[] = [];
  const refused: string[] = [];
  for (const name of detected) {
    if (proven.has(name) && !shadowed.has(name) && (await installedNameMatches(srcDir, name))) {
      present.push(name);
    } else {
      refused.push(name);
    }
  }
  if (refused.length > 0) {
    onLog(
      `\n⚠ Not rebuilt — public-registry provenance unproven, or the name is redirected/mismatched on disk (install scripts stay BLOCKED): ${refused.join(', ')}.`,
    );
  }
  if (present.length === 0) return;

  const args = rebuildArgs(packageManager, present);
  if (!args) {
    onLog(
      `\nℹ ${present.length} allowlisted native package(s) detected, but ${packageManager} has no targeted rebuild — they were not rebuilt. Set BUILD_DEPENDENCY_POLICY=permissive if your app needs them.`,
    );
    return;
  }
  onLog(`\n=== Rebuilding allowlisted native packages (${present.join(', ')}) ===`);
  let step: StepResult;
  try {
    step = await runStep(
      onLog,
      packageManager,
      args,
      srcDir,
      buildEnv(homeDir, false),
      installTimeoutMs,
      policy.resources,
      signal,
    );
  } catch (err) {
    onLog(`ℹ Allowlisted rebuild could not start: ${(err as Error).message}`);
    return;
  }
  if (step.timedOut || step.cancelled || step.code !== 0) {
    onLog('ℹ Allowlisted rebuild did not complete cleanly (continuing).');
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function mkdir0700(dir: string): Promise<void> {
  await fsp.mkdir(dir, { recursive: true });
  await fsp.chmod(dir, 0o700).catch(() => {});
}

export async function executeProjectBuild(opts: ExecuteBuildOptions): Promise<ExecuteBuildResult> {
  const policy = opts.policy ?? getBuildSecurityPolicy();
  const isolation = opts.isolation ?? 'local';
  const security =
    isolation === 'worker' ? getWorkerBuildSecurityDisclosure(policy) : localDisclosure(policy);
  const onLog = (chunk: string): void => {
    if (!chunk) return;
    opts.onLog?.(chunk.endsWith('\n') ? chunk : `${chunk}\n`);
  };
  const installTimeoutMs = opts.installTimeoutMs ?? INSTALL_TIMEOUT_MS;
  const buildTimeoutMs = opts.buildTimeoutMs ?? BUILD_TIMEOUT_MS;
  const id = crypto.randomBytes(9).toString('hex');
  const work = path.join(opts.workRoot ?? os.tmpdir(), `cherri-build-${id}`);
  const src = path.join(work, 'src');
  const home = path.join(work, 'home');

  const fail = (message: string): ExecuteBuildResult => {
    onLog(`\n✖ ${message}`);
    return { ok: false, error: message, security };
  };

  try {
    if (opts.signal?.aborted) return fail('Build cancelled.');
    await mkdir0700(work);
    await mkdir0700(src);
    await mkdir0700(home);
    await stageSourceFiles(src, opts.files);

    const hasLockfile =
      opts.packageManager === 'npm' ? await exists(path.join(src, 'package-lock.json')) : true;

    await announceSecurityPolicy(onLog, policy, src, isolation);

    opts.onStatus?.('INSTALLING');
    onLog(`\n=== Installing dependencies (${opts.packageManager}) ===`);
    let step: StepResult;
    try {
      step = await runStep(
        onLog,
        opts.packageManager,
        augmentInstallArgs(installArgs(opts.packageManager, hasLockfile), policy),
        src,
        buildEnv(home, false),
        installTimeoutMs,
        policy.resources,
        opts.signal,
      );
    } catch (err) {
      return fail(`Could not start ${opts.packageManager}: ${(err as Error).message}`);
    }
    if (step.cancelled) return fail('Build cancelled.');
    if (step.timedOut) return fail('Dependency install timed out.');
    if (step.code !== 0) return fail(`Dependency install failed (exit ${step.code}).`);

    await maybeRebuildAllowlisted(
      onLog,
      src,
      home,
      policy,
      opts.packageManager,
      installTimeoutMs,
      opts.signal,
    );
    if (opts.signal?.aborted) return fail('Build cancelled.');

    opts.onStatus?.('BUILDING');
    onLog(`\n=== Running build ===`);
    try {
      step = await runStep(
        onLog,
        opts.packageManager,
        buildArgs(),
        src,
        buildEnv(home, true),
        buildTimeoutMs,
        policy.resources,
        opts.signal,
      );
    } catch (err) {
      return fail(`Could not start the build: ${(err as Error).message}`);
    }
    if (step.cancelled) return fail('Build cancelled.');
    if (step.timedOut) return fail('Build timed out.');
    if (step.code !== 0) return fail(`Build failed (exit ${step.code}). See the log above.`);

    opts.onStatus?.('COLLECTING');
    const outDir = await findOutputDir(src);
    if (!outDir) {
      return fail(
        'Build finished but produced no recognisable output folder (looked for dist, build, out, _site). Check your build config.',
      );
    }
    onLog(`\n=== Build succeeded — collecting ./${outDir} ===`);

    let outputFiles: DeployFile[];
    try {
      outputFiles = await collectOutput(src, outDir);
    } catch (err) {
      return fail((err as Error).message);
    }
    if (outputFiles.length === 0) return fail(`Build output folder ./${outDir} is empty.`);
    return { ok: true, files: outputFiles, outputDir: outDir, security };
  } catch (err) {
    logger.error('Build execution crashed', { error: err });
    return fail('The build server hit an unexpected error.');
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
