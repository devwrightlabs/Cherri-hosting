/**
 * Build runner selection and dispatch.
 *
 * Proves production never falls back to the in-process runner, a half-configured
 * worker is refused, and a failed remote dispatch does not run the build locally.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { selectBuildRunner } from '../services/buildRunnerConfig';
import { describeRemoteBuilder, getBuildIsolation } from '../services/buildSecurity';
import { buildRunnerMode } from '../utils/integrations';
import {
  __setBuildImplementationsForTests,
  enqueueBuild,
  getBuildJob,
  getBuildLogs,
  type BuildFinalizer,
  type BuildJob,
} from '../services/buildService';
import type { ExecuteBuildResult } from '../services/buildExecutor';
import type { BuildSecurityDisclosure } from '../services/buildSecurity';
import type { DeployFile } from '../utils/deployFiles';

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const prior: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) prior[key] = process.env[key];
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function withEnvAsync<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prior: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) prior[key] = process.env[key];
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const TOKEN = 'dedicated-worker-token-value';
const disclosure = (): BuildSecurityDisclosure => ({
  dependencyPolicy: 'balanced',
  installScriptsBlocked: true,
  containerized: false,
  runner: 'local-hardened',
  secretIsolated: false,
  resourceLimits: { cpuSeconds: 0, maxFileBytes: 0, maxProcesses: 0, addressSpaceBytes: 0 },
});

function files(): DeployFile[] {
  return [{ path: 'package.json', buffer: Buffer.from('{"scripts":{"build":"echo hi"}}'), mimeType: 'application/json' }];
}

const finalizeOk: BuildFinalizer = async (output) => ({
  ok: true,
  stage: {
    stageId: 'stage-1',
    previewPath: '/preview/stage-1/',
    entryPoint: output.files[0]?.path ?? 'index.html',
    projectType: 'static',
    fileCount: output.files.length,
    totalBytes: output.files.reduce((sum, file) => sum + file.buffer.length, 0),
    sdk: { scriptDetected: false, initDetected: false, ready: false },
  },
});

async function waitTerminal(id: string, userId: string): Promise<BuildJob> {
  const start = Date.now();
  while (Date.now() - start < 4000) {
    const job = getBuildJob(id, userId);
    if (job && (job.status === 'DONE' || job.status === 'FAILED')) return job;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error('build job did not finish');
}

test('runner matrix: production refuses local, partial config never falls back', () => {
  const cleared = {
    BUILD_WORKER_URL: undefined,
    BUILD_WORKER_TOKEN: undefined,
    BUILD_RUNNER: undefined,
  };

  const prod = withEnv({ ...cleared, NODE_ENV: 'production' }, () => selectBuildRunner());
  assert.equal(prod.mode, 'refused');
  if (prod.mode === 'refused') assert.match(prod.reason, /production refuses/i);

  const prodLocal = withEnv({ ...cleared, NODE_ENV: 'production', BUILD_RUNNER: 'local' }, () => selectBuildRunner());
  assert.equal(prodLocal.mode, 'refused');
  if (prodLocal.mode === 'refused') assert.match(prodLocal.reason, /disabled in production/i);

  const devUnset = withEnv({ ...cleared, NODE_ENV: 'development' }, () => selectBuildRunner());
  assert.equal(devUnset.mode, 'refused');
  if (devUnset.mode === 'refused') assert.match(devUnset.reason, /BUILD_RUNNER=local/);

  const devLocal = withEnv({ ...cleared, NODE_ENV: 'development', BUILD_RUNNER: 'local' }, () => selectBuildRunner());
  assert.equal(devLocal.mode, 'local');

  const partial = withEnv(
    { ...cleared, NODE_ENV: 'development', BUILD_RUNNER: 'local', BUILD_WORKER_URL: 'http://127.0.0.1:4100' },
    () => selectBuildRunner(),
  );
  assert.equal(partial.mode, 'refused');
  if (partial.mode === 'refused') assert.match(partial.reason, /partly configured/i);

  const embedded = withEnv(
    {
      NODE_ENV: 'production',
      BUILD_RUNNER: undefined,
      BUILD_WORKER_URL: 'http://user:secret-password@127.0.0.1:4100',
      BUILD_WORKER_TOKEN: TOKEN,
    },
    () => selectBuildRunner(),
  );
  assert.equal(embedded.mode, 'refused');
  if (embedded.mode === 'refused') {
    assert.match(embedded.reason, /must not embed credentials/i);
    assert.equal(embedded.reason.includes('secret-password'), false);
  }

  const remote = withEnv(
    {
      NODE_ENV: 'production',
      BUILD_RUNNER: 'local',
      BUILD_WORKER_URL: 'http://build-worker:4100/',
      BUILD_WORKER_TOKEN: TOKEN,
    },
    () => selectBuildRunner(),
  );
  assert.equal(remote.mode, 'remote');
  if (remote.mode === 'remote') {
    assert.equal(remote.baseUrl, 'http://build-worker:4100');
    assert.equal(remote.token, TOKEN);
  }

  assert.equal(
    withEnv({ NODE_ENV: 'production', BUILD_WORKER_URL: 'http://build-worker:4100', BUILD_WORKER_TOKEN: TOKEN, BUILD_RUNNER: undefined }, () =>
      buildRunnerMode(),
    ),
    'remote-worker',
  );
  assert.equal(
    withEnv({ NODE_ENV: 'development', BUILD_RUNNER: 'local', BUILD_WORKER_URL: undefined, BUILD_WORKER_TOKEN: undefined }, () =>
      getBuildIsolation().runner,
    ),
    'local-hardened',
  );
  const described = withEnv(
    { NODE_ENV: 'production', BUILD_WORKER_URL: 'https://builds.internal:4100/worker/', BUILD_WORKER_TOKEN: TOKEN, BUILD_RUNNER: undefined },
    () => describeRemoteBuilder(),
  );
  assert.equal(described.available, true);
  assert.match(described.reason, /https:\/\/builds\.internal:4100/);
  assert.equal(described.reason.includes(TOKEN), false);
});

test('dispatch: production without a worker fails the job and does not build locally', async () => {
  let localCalls = 0;
  let remoteCalls = 0;
  __setBuildImplementationsForTests({
    local: async () => {
      localCalls += 1;
      throw new Error('local must not run');
    },
    remote: async () => {
      remoteCalls += 1;
      throw new Error('remote must not run');
    },
  });
  try {
    const userId = 'user-prod-refused';
    const job = await withEnvAsync(
      { NODE_ENV: 'production', BUILD_RUNNER: 'local', BUILD_WORKER_URL: undefined, BUILD_WORKER_TOKEN: undefined },
      async () => {
        const queued = enqueueBuild({
          userId,
          projectId: 'p',
          projectName: 'P',
          files: files(),
          packageManager: 'npm',
          finalize: finalizeOk,
        });
        return waitTerminal(queued.id, userId);
      },
    );
    assert.equal(job.status, 'FAILED');
    assert.match(job.error ?? '', /disabled in production/i);
    assert.equal(job.stage, undefined);
    assert.equal(localCalls, 0);
    assert.equal(remoteCalls, 0);
    assert.equal(job.security?.runner, 'unavailable');
    assert.equal(job.security?.containerized, false);
  } finally {
    __setBuildImplementationsForTests(null);
  }
});

test('dispatch: explicit local development runs only the local executor', async () => {
  let remoteCalls = 0;
  __setBuildImplementationsForTests({
    remote: async () => {
      remoteCalls += 1;
      throw new Error('remote must not run');
    },
    local: async (): Promise<ExecuteBuildResult> => ({
      ok: true,
      outputDir: 'dist',
      files: [{ path: 'index.html', buffer: Buffer.from('<h1>local</h1>'), mimeType: 'text/html' }],
      security: { ...disclosure(), runner: 'local-hardened', secretIsolated: false },
    }),
  });
  try {
    const userId = 'user-local';
    const job = await withEnvAsync(
      { NODE_ENV: 'development', BUILD_RUNNER: 'local', BUILD_WORKER_URL: undefined, BUILD_WORKER_TOKEN: undefined },
      async () => {
        const queued = enqueueBuild({
          userId,
          projectId: 'p',
          projectName: 'P',
          files: files(),
          packageManager: 'npm',
          finalize: finalizeOk,
        });
        return waitTerminal(queued.id, userId);
      },
    );
    assert.equal(job.status, 'DONE');
    assert.equal(job.stage?.entryPoint, 'index.html');
    assert.equal(remoteCalls, 0);
    assert.match(getBuildLogs(job.id, userId) ?? '', /Ready to preview/);
  } finally {
    __setBuildImplementationsForTests(null);
  }
});

test('dispatch: partial worker config does not fall back to local', async () => {
  let localCalls = 0;
  __setBuildImplementationsForTests({
    local: async () => {
      localCalls += 1;
      throw new Error('local must not run');
    },
  });
  try {
    const userId = 'user-partial';
    const job = await withEnvAsync(
      {
        NODE_ENV: 'development',
        BUILD_RUNNER: 'local',
        BUILD_WORKER_URL: 'http://127.0.0.1:4100',
        BUILD_WORKER_TOKEN: undefined,
      },
      async () => {
        const queued = enqueueBuild({
          userId,
          projectId: 'p',
          projectName: 'P',
          files: files(),
          packageManager: 'npm',
          finalize: finalizeOk,
        });
        return waitTerminal(queued.id, userId);
      },
    );
    assert.equal(job.status, 'FAILED');
    assert.match(job.error ?? '', /partly configured/i);
    assert.equal(localCalls, 0);
  } finally {
    __setBuildImplementationsForTests(null);
  }
});

test('dispatch: remote failure stays remote and still finalizes on success', async () => {
  let localCalls = 0;
  __setBuildImplementationsForTests({
    local: async () => {
      localCalls += 1;
      throw new Error('local must not run');
    },
    remote: async () => ({ ok: false, error: 'Dependency install failed (exit 1).' }),
  });
  try {
    const userId = 'user-remote-fail';
    const failed = await withEnvAsync(
      {
        NODE_ENV: 'production',
        BUILD_RUNNER: 'local',
        BUILD_WORKER_URL: 'http://build-worker:4100',
        BUILD_WORKER_TOKEN: TOKEN,
      },
      async () => {
        const queued = enqueueBuild({
          userId,
          projectId: 'p',
          projectName: 'P',
          files: files(),
          packageManager: 'npm',
          finalize: async () => {
            throw new Error('finalize must not run');
          },
        });
        return waitTerminal(queued.id, userId);
      },
    );
    assert.equal(failed.status, 'FAILED');
    assert.equal(failed.error, 'Dependency install failed (exit 1).');
    assert.match(getBuildLogs(failed.id, userId) ?? '', /not run on the app server/);
    assert.equal(localCalls, 0);
    assert.equal(getBuildLogs(failed.id, userId)?.includes(TOKEN), false);
  } finally {
    __setBuildImplementationsForTests(null);
  }

  __setBuildImplementationsForTests({
    local: async () => {
      localCalls += 1;
      throw new Error('local must not run');
    },
    remote: async (opts) => {
      opts.onLog?.('worker log line\n');
      opts.onStatus?.('BUILDING');
      opts.onSecurity?.({ ...disclosure(), runner: 'remote-worker', secretIsolated: true });
      return {
        ok: true,
        outputDir: 'dist',
        files: [{ path: 'index.html', buffer: Buffer.from('<h1>remote</h1>'), mimeType: 'text/html' }],
      };
    },
  });
  try {
    const userId = 'user-remote-ok';
    const done = await withEnvAsync(
      {
        NODE_ENV: 'production',
        BUILD_WORKER_URL: 'http://build-worker:4100',
        BUILD_WORKER_TOKEN: TOKEN,
        BUILD_RUNNER: undefined,
      },
      async () => {
        const queued = enqueueBuild({
          userId,
          projectId: 'p',
          projectName: 'P',
          files: files(),
          packageManager: 'npm',
          finalize: finalizeOk,
        });
        return waitTerminal(queued.id, userId);
      },
    );
    assert.equal(done.status, 'DONE');
    assert.equal(done.security?.runner, 'remote-worker');
    assert.equal(done.security?.secretIsolated, true);
    assert.equal(done.security?.containerized, false);
    assert.match(getBuildLogs(done.id, userId) ?? '', /worker log line/);
    assert.equal(localCalls, 0);
  } finally {
    __setBuildImplementationsForTests(null);
  }
});
