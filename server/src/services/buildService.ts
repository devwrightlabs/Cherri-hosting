/**
 * Build service (Feature A — server-side build pipeline)
 *
 * Queues a project build and hands the built output to a route-supplied
 * finalizer that turns it into a normal stage (so the existing preview + atomic
 * pin path is reused unchanged). We NEVER fake build success.
 *
 * Where the build actually runs:
 *   - Remote worker (BUILD_WORKER_URL + BUILD_WORKER_TOKEN): the app sends
 *     source to a separate process that is not given app secrets, then polls
 *     logs and downloads the artifact. Transport and worker failures do NOT
 *     fall back to running the build here.
 *   - Explicit local development (BUILD_RUNNER=local, not production): the
 *     hardened in-process executor runs with a sanitized child environment.
 *   - Anything else, including production with no worker: the build is refused.
 */

import crypto from 'crypto';
import { DeployFile } from '../utils/deployFiles';
import { logger } from '../utils/logger';
import {
  getBuildSecurityDisclosure,
  type BuildSecurityDisclosure,
} from './buildSecurity';
import { executeProjectBuild, type ExecuteBuildOptions, type ExecuteBuildResult } from './buildExecutor';
import { selectBuildRunner } from './buildRunnerConfig';
import { runRemoteBuild, type RunRemoteBuildOptions, type RunRemoteBuildResult } from './remoteBuildClient';
import type { BuildStatus, PackageManager } from './buildTypes';

export type { BuildStatus, PackageManager } from './buildTypes';
export { buildEnv } from './buildExecutor';

/** What the builder hands back to the finalizer on a successful build. */
export interface BuildOutput {
  /** Built output files, paths relative to the detected output dir root. */
  files: DeployFile[];
  /** Which output dir matched (e.g. 'dist'). */
  outputDir: string;
  packageManager: PackageManager;
}

/** Finalizer result the route stores on the job for the client to poll. */
export interface BuildStageInfo {
  stageId: string;
  previewPath: string;
  entryPoint: string;
  projectType: string;
  fileCount: number;
  totalBytes: number;
  sdk: { scriptDetected: boolean; initDetected: boolean; ready: boolean };
}

/**
 * Route-supplied callback. Runs after a successful build to apply the storage
 * quota check and create the stage. Kept in the route layer so prisma + the
 * staging store stay there; the builder itself never touches the DB.
 */
export type BuildFinalizer = (
  output: BuildOutput,
) => Promise<{ ok: true; stage: BuildStageInfo } | { ok: false; error: string }>;

export interface BuildJob {
  id: string;
  userId: string;
  projectId: string;
  projectName: string;
  packageManager: PackageManager;
  status: BuildStatus;
  error?: string;
  stage?: BuildStageInfo;
  /** The build-security posture actually applied to this build. */
  security?: BuildSecurityDisclosure;
  createdAt: number;
  updatedAt: number;
}

interface InternalJob extends BuildJob {
  files: DeployFile[];
  finalize: BuildFinalizer;
  logLines: string[];
}

const MAX_LOG_LINES = 4000;
const JOB_TTL_MS = 30 * 60 * 1000;

const jobs = new Map<string, InternalJob>();

function publicJob(j: InternalJob): BuildJob {
  return {
    id: j.id,
    userId: j.userId,
    projectId: j.projectId,
    projectName: j.projectName,
    packageManager: j.packageManager,
    status: j.status,
    error: j.error,
    stage: j.stage,
    security: j.security,
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
  };
}

export function getBuildJob(id: string, userId: string): BuildJob | null {
  const j = jobs.get(id);
  if (!j || j.userId !== userId) return null;
  return publicJob(j);
}

export function getBuildLogs(id: string, userId: string): string | null {
  const j = jobs.get(id);
  if (!j || j.userId !== userId) return null;
  return j.logLines.join('\n');
}

/**
 * Most recent finished (or failed) build logs for a project, used to persist
 * real compiler output onto the deployment that is about to be pinned.
 */
export function getLatestBuildLogsForProject(
  userId: string,
  projectId: string,
): { jobId: string; status: BuildStatus; logs: string; error?: string } | null {
  let latest: InternalJob | null = null;
  for (const j of jobs.values()) {
    if (j.userId !== userId || j.projectId !== projectId) continue;
    if (!latest || j.updatedAt > latest.updatedAt) latest = j;
  }
  if (!latest) return null;
  return {
    jobId: latest.id,
    status: latest.status,
    logs: latest.logLines.join('\n'),
    error: latest.error,
  };
}

/** True if the user already has a build that is queued or running. */
export function hasActiveBuild(userId: string): boolean {
  for (const j of jobs.values()) {
    if (
      j.userId === userId &&
      (j.status === 'QUEUED' ||
        j.status === 'INSTALLING' ||
        j.status === 'BUILDING' ||
        j.status === 'COLLECTING')
    ) {
      return true;
    }
  }
  return false;
}

/** Detect the package manager from a lockfile in the upload (root-level). */
export function detectPackageManager(files: DeployFile[]): PackageManager {
  const has = (name: string) => files.some((f) => f.path === name);
  if (has('pnpm-lock.yaml')) return 'pnpm';
  if (has('yarn.lock')) return 'yarn';
  if (has('bun.lockb') || has('bun.lock')) return 'bun';
  return 'npm';
}

/**
 * Read the build script name from a root package.json in the upload. Returns
 * null when there is no package.json or no `scripts.build` — the caller halts
 * honestly rather than guessing a command.
 */
export function readBuildScript(files: DeployFile[]): string | null {
  const pkg = files.find((f) => f.path === 'package.json');
  if (!pkg) return null;
  try {
    const json = JSON.parse(pkg.buffer.toString('utf8')) as {
      scripts?: Record<string, string>;
    };
    return json.scripts?.build ? 'build' : null;
  } catch {
    return null;
  }
}

type LocalBuildImpl = (opts: ExecuteBuildOptions) => Promise<ExecuteBuildResult>;
type RemoteBuildImpl = (opts: RunRemoteBuildOptions) => Promise<RunRemoteBuildResult>;

let localBuildImpl: LocalBuildImpl = executeProjectBuild;
let remoteBuildImpl: RemoteBuildImpl = runRemoteBuild;

/** Test seam. Pass null to restore the real local executor and remote client. */
export function __setBuildImplementationsForTests(
  next: { local?: LocalBuildImpl; remote?: RemoteBuildImpl } | null,
): void {
  localBuildImpl = next?.local ?? executeProjectBuild;
  remoteBuildImpl = next?.remote ?? runRemoteBuild;
}

const queue: string[] = [];
let running = false;

export function enqueueBuild(opts: {
  userId: string;
  projectId: string;
  projectName: string;
  files: DeployFile[];
  packageManager: PackageManager;
  finalize: BuildFinalizer;
}): BuildJob {
  const id = crypto.randomBytes(18).toString('hex');
  const now = Date.now();
  const job: InternalJob = {
    id,
    userId: opts.userId,
    projectId: opts.projectId,
    projectName: opts.projectName,
    packageManager: opts.packageManager,
    status: 'QUEUED',
    createdAt: now,
    updatedAt: now,
    files: opts.files,
    finalize: opts.finalize,
    logLines: [],
  };
  jobs.set(id, job);
  queue.push(id);
  void pump();
  return publicJob(job);
}

function appendLog(job: InternalJob, chunk: string): void {
  const lines = chunk.split(/\r?\n/);
  for (const line of lines) {
    job.logLines.push(line);
  }
  if (job.logLines.length > MAX_LOG_LINES) {
    job.logLines.splice(0, job.logLines.length - MAX_LOG_LINES);
  }
  job.updatedAt = Date.now();
}

function setStatus(job: InternalJob, status: BuildStatus): void {
  job.status = status;
  job.updatedAt = Date.now();
}

function fail(job: InternalJob, message: string, log = true): void {
  job.error = message;
  setStatus(job, 'FAILED');
  if (log) appendLog(job, `\n✖ ${message}`);
}

async function pump(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const id = queue.shift()!;
      const job = jobs.get(id);
      if (!job) continue;
      await runJob(job);
    }
  } finally {
    running = false;
  }
}

async function runJob(job: InternalJob): Promise<void> {
  const selection = selectBuildRunner();
  job.security = getBuildSecurityDisclosure();
  try {
    if (selection.mode === 'refused') {
      fail(job, selection.reason);
      return;
    }
    if (selection.mode === 'local') {
      await runJobLocal(job);
      return;
    }
    await runJobRemote(job, selection.baseUrl, selection.token);
  } catch (err) {
    logger.error('Build job crashed', { jobId: job.id, error: (err as Error).message });
    if (job.status !== 'FAILED' && job.status !== 'DONE') {
      fail(job, 'The build server hit an unexpected error.');
    }
  } finally {
    job.files = [];
  }
}

async function runJobLocal(job: InternalJob): Promise<void> {
  const result = await localBuildImpl({
    packageManager: job.packageManager,
    files: job.files,
    isolation: 'local',
    onLog: (chunk) => appendLog(job, chunk),
    onStatus: (status) => setStatus(job, status),
  });
  job.security = result.security;
  if (!result.ok) {
    fail(job, result.error, false);
    return;
  }
  await finishWithOutput(job, result.files, result.outputDir);
}

async function runJobRemote(job: InternalJob, baseUrl: string, token: string): Promise<void> {
  appendLog(job, '\n=== Dispatching to isolated build worker ===');
  appendLog(job, 'App secrets stay on this server. This build is not executed in-process.');
  const result = await remoteBuildImpl({
    baseUrl,
    token,
    packageManager: job.packageManager,
    files: job.files,
    onLog: (chunk) => appendLog(job, chunk),
    onStatus: (status) => {
      if (status === 'INSTALLING' || status === 'BUILDING' || status === 'COLLECTING') {
        setStatus(job, status);
      }
    },
    onSecurity: (security) => {
      job.security = security;
    },
  });
  if (!result.ok) {
    const already = job.logLines.join('\n').includes(result.error);
    if (!result.error.includes('not run on the app server')) {
      appendLog(job, '\nThis build was not run on the app server.');
    }
    fail(job, result.error, !already);
    return;
  }
  await finishWithOutput(job, result.files, result.outputDir);
}

async function finishWithOutput(job: InternalJob, files: DeployFile[], outputDir: string): Promise<void> {
  setStatus(job, 'COLLECTING');
  const finalized = await job.finalize({
    files,
    outputDir,
    packageManager: job.packageManager,
  });
  if (!finalized.ok) {
    fail(job, finalized.error);
    return;
  }
  job.stage = finalized.stage;
  setStatus(job, 'DONE');
  appendLog(job, '\n✓ Ready to preview and deploy.');
}

const sweep = setInterval(() => {
  const now = Date.now();
  for (const [id, j] of jobs) {
    const done = j.status === 'DONE' || j.status === 'FAILED';
    if (done && now - j.updatedAt > JOB_TTL_MS) jobs.delete(id);
  }
}, 5 * 60 * 1000);
sweep.unref?.();
