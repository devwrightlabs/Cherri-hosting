/**
 * Isolated build worker: HMAC boundary, secret isolation, and production
 * fail-closed behavior. The executor in the HTTP tests is fake so we never
 * run npm. A child-process test boots the real entrypoint with a clean
 * environment and again with a forbidden secret to prove it exits.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';
import type { AddressInfo } from 'net';
import path from 'path';
import express from 'express';
import { crc32 } from 'zlib';
import AdmZip from 'adm-zip';

import { buildEnv, enqueueBuild, getBuildJob, getBuildLogs, type BuildRunSession } from '../services/buildService';
import {
  assertWorkerBootSafe,
  describeRemoteBuilder,
  findForbiddenWorkerEnv,
  resolveBuildDrop,
  resolveBuildExecution,
} from '../services/buildWorkerConfig';
import {
  bodySha256,
  canonicalString,
  signCanonical,
  signedHeaders,
  verifySignedRequest,
} from '../services/buildWorkerAuth';
import { createBuildWorkerApp } from '../services/buildWorkerApp';
import { runRemoteBuild } from '../services/remoteBuildClient';
import { getBuildIsolation, getBuildSecurityDisclosure } from '../services/buildSecurity';

const SECRET = '0123456789abcdef'.repeat(4);

/** Stored zip that keeps entry names exactly, including `../` (AdmZip rewrites those on addFile). */
function storedZip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(20, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc32(file.data), 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    parts.push(local, file.data);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc32(file.data), 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length + file.data.length;
  }
  const centralDir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralDir, end]);
}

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

async function withEnvAsync<T>(
  vars: Record<string, string | undefined>,
  fn: () => Promise<T>,
): Promise<T> {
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

function listen(app: express.Express): Promise<{ url: string; close: () => Promise<void> }> {
  const server = app.listen(0, '127.0.0.1');
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
  });
}

async function waitForJob(id: string, userId: string) {
  const start = Date.now();
  for (;;) {
    const job = getBuildJob(id, userId);
    if (job && (job.status === 'DONE' || job.status === 'FAILED')) return job;
    if (Date.now() - start > 8000) throw new Error(`job ${id} did not finish`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const stage = {
  stageId: 'stage-1',
  previewPath: '/preview/stage-1/',
  entryPoint: 'index.html',
  projectType: 'static',
  fileCount: 1,
  totalBytes: 5,
  sdk: { scriptDetected: false, initDetected: false, ready: false },
};

test.describe('isolated build worker', { concurrency: false }, () => {
  test('describeRemoteBuilder stays unavailable until URL and secret are both valid', () => {
    const secretEnv = { BUILD_WORKER_SECRET: SECRET };
    assert.equal(withEnv({ BUILD_WORKER_URL: undefined, BUILD_WORKER_SECRET: undefined }, () =>
      describeRemoteBuilder().available), false);
    assert.equal(withEnv({ BUILD_WORKER_URL: 'http://builder:4100', BUILD_WORKER_SECRET: 'too-short' }, () =>
      describeRemoteBuilder().available), false);
    assert.equal(withEnv({ BUILD_WORKER_URL: 'http://user:pw@builder:4100', BUILD_WORKER_SECRET: SECRET }, () =>
      describeRemoteBuilder().available), false);
    assert.equal(withEnv({ BUILD_WORKER_URL: 'ftp://builder:4100', BUILD_WORKER_SECRET: SECRET }, () =>
      describeRemoteBuilder().available), false);
    const ok = withEnv({ ...secretEnv, BUILD_WORKER_URL: 'http://cherri-build-worker.railway.internal:4100' }, () =>
      describeRemoteBuilder());
    assert.equal(ok.available, true);
    assert.equal(ok.host, 'cherri-build-worker.railway.internal:4100');
    assert.equal(JSON.stringify(ok).includes(SECRET), false);
  });

  test('production refuses in-process builds unless the local-dev override is set', () => {
    const refused = withEnv(
      {
        NODE_ENV: 'production',
        BUILD_WORKER_URL: undefined,
        BUILD_WORKER_SECRET: undefined,
        ALLOW_INPROCESS_BUILDS: undefined,
      },
      () => resolveBuildExecution(),
    );
    assert.equal(refused.mode, 'refused');
    if (refused.mode === 'refused') assert.match(refused.reason, /will not run untrusted builds/i);

    const breakGlass = withEnv(
      {
        NODE_ENV: 'production',
        BUILD_WORKER_URL: undefined,
        BUILD_WORKER_SECRET: undefined,
        ALLOW_INPROCESS_BUILDS: 'true',
      },
      () => resolveBuildExecution(),
    );
    assert.equal(breakGlass.mode, 'local');

    const dev = withEnv(
      {
        NODE_ENV: 'development',
        BUILD_WORKER_URL: undefined,
        BUILD_WORKER_SECRET: undefined,
        ALLOW_INPROCESS_BUILDS: undefined,
      },
      () => resolveBuildExecution(),
    );
    assert.equal(dev.mode, 'local');

    const remote = withEnv(
      {
        NODE_ENV: 'production',
        BUILD_WORKER_URL: 'http://builder.internal:4100',
        BUILD_WORKER_SECRET: SECRET,
        ALLOW_INPROCESS_BUILDS: 'true',
        DATABASE_URL: 'postgres://cherri-master',
      },
      () => resolveBuildExecution(),
    );
    assert.equal(remote.mode, 'remote');
    if (remote.mode === 'remote') {
      assert.equal(remote.baseUrl, 'http://builder.internal:4100');
      assert.equal(remote.secret, SECRET);
      assert.equal(JSON.stringify({ host: remote.host, baseUrl: remote.baseUrl }).includes('cherri-master'), false);
    }
  });

  test('worker boot names forbidden secrets and never echoes their values', () => {
    const marker = 'postgres://super-secret-marker';
    const found = findForbiddenWorkerEnv({
      DATABASE_URL: marker,
      PINATA_JWT: 'pinata-secret',
      PI_API_KEY_MAINNET: 'pi-secret',
      CLOUDFLARE_API_TOKEN: 'cf-secret',
      R2_SECRET_ACCESS_KEY: 'r2-secret',
      ENV_ENCRYPTION_KEY: 'env-secret',
      PI_PROXY_ENCRYPTION_KEY: 'proxy-secret',
      BUILD_WORKER_SECRET: SECRET,
      PATH: '/usr/bin',
      RAILWAY_PROJECT_ID: 'not-a-cherri-secret',
    });
    assert.deepEqual(
      found,
      [
        'CLOUDFLARE_API_TOKEN',
        'DATABASE_URL',
        'ENV_ENCRYPTION_KEY',
        'PI_API_KEY_MAINNET',
        'PI_PROXY_ENCRYPTION_KEY',
        'PINATA_JWT',
        'R2_SECRET_ACCESS_KEY',
      ].sort(),
    );

    assert.throws(
      () => assertWorkerBootSafe({ DATABASE_URL: marker, BUILD_WORKER_SECRET: SECRET }, 1000),
      (err: unknown) => {
        const message = (err as Error).message;
        assert.match(message, /DATABASE_URL/);
        assert.equal(message.includes(marker), false);
        assert.equal(message.includes('pinata'), false);
        return true;
      },
    );

    assert.throws(
      () => assertWorkerBootSafe({ BUILD_WORKER_SECRET: 'replace-me' }, 1000),
      /64 hex characters/,
    );
    assert.throws(
      () => assertWorkerBootSafe({ BUILD_WORKER_SECRET: SECRET }, 0),
      /BUILD_WORKER_RUN_UID/,
    );
    assert.doesNotThrow(() =>
      assertWorkerBootSafe({ BUILD_WORKER_SECRET: SECRET, BUILD_WORKER_RUN_UID: '10001' }, 0),
    );
    assert.doesNotThrow(() => assertWorkerBootSafe({ BUILD_WORKER_SECRET: SECRET }, 1000));
    assert.deepEqual(
      resolveBuildDrop({ BUILD_WORKER_RUN_UID: '10001', BUILD_WORKER_RUN_GID: '10002' }, 0),
      { uid: 10001, gid: 10002 },
    );
    assert.equal(resolveBuildDrop({ BUILD_WORKER_RUN_UID: '10001' }, 1000), null);
  });

  test('worker self-report is remote only when CHERRI_BUILD_WORKER=1', () => {
    withEnv({ CHERRI_BUILD_WORKER: '1' }, () => {
      const iso = getBuildIsolation();
      assert.equal(iso.runner, 'remote-worker');
      assert.equal(iso.containerized, true);
      assert.match(iso.limitations[0], /shared by builds/);
      assert.equal(getBuildSecurityDisclosure().runner, 'remote-worker');
    });
    withEnv({ CHERRI_BUILD_WORKER: undefined }, () => {
      assert.equal(getBuildIsolation().runner, 'local-hardened');
      assert.equal(getBuildIsolation().containerized, false);
    });
  });

  test('HMAC rejects missing, stale, tampered, and cross-signed requests', () => {
    const body = Buffer.from('zip-bytes');
    const now = 1_700_000_000_000;
    const pathName = '/v1/jobs/abc123abc123abc123abc123abc123abc123';
    const headers = signedHeaders({
      secret: SECRET,
      method: 'POST',
      path: pathName,
      packageManager: 'npm',
      body,
      now,
    });
    const ok = verifySignedRequest({
      secret: SECRET,
      timestamp: headers['x-cherri-timestamp'],
      signature: headers['x-cherri-signature'],
      method: 'POST',
      path: pathName,
      packageManager: 'npm',
      body,
      now,
    });
    assert.equal(ok.ok, true);

    assert.equal(
      verifySignedRequest({
        secret: 'fedcba9876543210'.repeat(4),
        timestamp: headers['x-cherri-timestamp'],
        signature: headers['x-cherri-signature'],
        method: 'POST',
        path: pathName,
        packageManager: 'npm',
        body,
        now,
      }).ok,
      false,
    );
    assert.equal(
      verifySignedRequest({
        secret: SECRET,
        timestamp: headers['x-cherri-timestamp'],
        signature: headers['x-cherri-signature'],
        method: 'POST',
        path: pathName,
        packageManager: 'npm',
        body: Buffer.from('tampered'),
        now,
      }).ok,
      false,
    );
    const stale = verifySignedRequest({
      secret: SECRET,
      timestamp: headers['x-cherri-timestamp'],
      signature: headers['x-cherri-signature'],
      method: 'POST',
      path: pathName,
      packageManager: 'npm',
      body,
      now: now + 10 * 60 * 1000,
    });
    assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.failure, 'stale');

    const getSig = signCanonical(
      SECRET,
      canonicalString({
        timestamp: String(now),
        method: 'GET',
        path: pathName,
        packageManager: '',
        bodyHash: bodySha256(Buffer.alloc(0)),
      }),
    );
    const replayedAsPost = verifySignedRequest({
      secret: SECRET,
      timestamp: String(now),
      signature: getSig,
      method: 'POST',
      path: pathName,
      packageManager: 'npm',
      body,
      now,
    });
    assert.equal(replayedAsPost.ok, false);
  });

  test('HTTP boundary rejects bad signatures and unsafe archive paths before the executor', async () => {
    let calls = 0;
    const seen: string[][] = [];
    const app = createBuildWorkerApp({
      secret: SECRET,
      executor: async (session: BuildRunSession) => {
        calls += 1;
        seen.push(session.files.map((f) => f.path));
        const child = buildEnv('/tmp/build-home', true);
        assert.equal(child.DATABASE_URL, undefined);
        assert.equal(child.BUILD_WORKER_SECRET, undefined);
        assert.equal(child.PINATA_JWT, undefined);
        assert.equal(child.PI_API_KEY, undefined);
        session.security = {
          dependencyPolicy: 'balanced',
          installScriptsBlocked: true,
          containerized: false,
          runner: 'local-hardened',
          resourceLimits: { cpuSeconds: 1, maxFileBytes: 1, maxProcesses: 0, addressSpaceBytes: 0 },
        };
        return {
          files: [{ path: 'index.html', buffer: Buffer.from('<html>ok</html>'), mimeType: 'text/html' }],
          outputDir: 'dist',
          packageManager: session.packageManager,
        };
      },
    });
    const server = await listen(app);
    try {
      const jobId = 'ab'.repeat(16);
      const body = storedZip([
        { name: '.env', data: Buffer.from('DATABASE_URL=postgres://from-zip') },
        { name: '../evil.txt', data: Buffer.from('nope') },
        { name: 'package.json', data: Buffer.from('{"name":"demo"}') },
      ]);
      const url = new URL(`${server.url}/v1/jobs/${jobId}`);
      const headers = signedHeaders({
        secret: SECRET,
        method: 'POST',
        path: url.pathname,
        packageManager: 'npm',
        body,
      });
      headers['content-type'] = 'application/zip';

      const unsigned = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/zip' } });
      assert.equal(unsigned.status, 401);
      assert.equal(calls, 0);

      const tampered = Buffer.from(body);
      tampered[tampered.length - 1] ^= 0xff;
      const bad = await fetch(url, { method: 'POST', body: tampered, headers });
      assert.equal(bad.status, 401);
      assert.equal(calls, 0);

      const staleHeaders = signedHeaders({
        secret: SECRET,
        method: 'POST',
        path: url.pathname,
        packageManager: 'npm',
        body,
        now: Date.now() - 10 * 60 * 1000,
      });
      staleHeaders['content-type'] = 'application/zip';
      const stale = await fetch(url, { method: 'POST', body, headers: staleHeaders });
      assert.equal(stale.status, 401);
      const staleBody = (await stale.json()) as { failure?: string };
      assert.equal(staleBody.failure, 'stale');
      assert.equal(calls, 0);

      // Signed archive still contains .env and a traversal entry. The worker
      // must drop both before the executor runs.
      const accepted = await fetch(url, { method: 'POST', body, headers });
      assert.equal(accepted.status, 202);

      await withEnvAsync(
        {
          DATABASE_URL: 'postgres://cherri-master:secret@db/cherri',
          PINATA_JWT: 'pinata-secret',
          PI_API_KEY: 'pi-secret',
          BUILD_WORKER_SECRET: SECRET,
        },
        async () => {
          const result = await runRemoteBuild({
            baseUrl: server.url,
            secret: SECRET,
            jobId,
            packageManager: 'npm',
            files: [
              { path: 'package.json', buffer: Buffer.from('{"name":"demo"}'), mimeType: 'application/json' },
              { path: '.env', buffer: Buffer.from('DATABASE_URL=postgres://from-upload'), mimeType: 'text/plain' },
            ],
            pollIntervalMs: 15,
            deadlineMs: 5000,
          });
          assert.equal(result.ok, true);
          if (result.ok) {
            assert.equal(result.output.files[0].path, 'index.html');
            assert.equal(result.output.files[0].buffer.toString(), '<html>ok</html>');
            assert.equal(result.security?.runner, 'local-hardened');
          }
        },
      );
      assert.equal(calls, 1);
      assert.deepEqual(seen[0], ['package.json']);
    } finally {
      await server.close();
    }
  });

  test('a second job is rejected while one is running, and retries do not rebuild', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const app = createBuildWorkerApp({
      secret: SECRET,
      executor: async (session) => {
        calls += 1;
        await gate;
        return {
          files: [{ path: 'index.html', buffer: Buffer.from('x'), mimeType: 'text/html' }],
          outputDir: 'dist',
          packageManager: session.packageManager,
        };
      },
    });
    const server = await listen(app);
    try {
      const first = 'cd'.repeat(16);
      const second = 'ef'.repeat(16);
      const body = new AdmZip();
      body.addFile('package.json', Buffer.from('{}'));
      const bytes = body.toBuffer();
      const post = async (jobId: string) => {
        const url = new URL(`${server.url}/v1/jobs/${jobId}`);
        const headers = signedHeaders({
          secret: SECRET,
          method: 'POST',
          path: url.pathname,
          packageManager: 'npm',
          body: bytes,
        });
        headers['content-type'] = 'application/zip';
        return fetch(url, { method: 'POST', body: bytes, headers });
      };
      const accepted = await post(first);
      assert.equal(accepted.status, 202);
      const busy = await post(second);
      assert.equal(busy.status, 429);
      const retry = await post(first);
      assert.equal(retry.status, 200);
      assert.equal(calls, 1);
      release();
      const done = await runRemoteBuild({
        baseUrl: server.url,
        secret: SECRET,
        jobId: first,
        packageManager: 'npm',
        files: [{ path: 'package.json', buffer: Buffer.from('{}'), mimeType: 'application/json' }],
        pollIntervalMs: 15,
        deadlineMs: 5000,
      });
      assert.equal(done.ok, true);
      assert.equal(calls, 1);
    } finally {
      release();
      await server.close();
    }
  });

  test('production enqueue fails closed and does not finalize', async () => {
    await withEnvAsync(
      {
        NODE_ENV: 'production',
        BUILD_WORKER_URL: undefined,
        BUILD_WORKER_SECRET: undefined,
        ALLOW_INPROCESS_BUILDS: undefined,
      },
      async () => {
        let finalized = false;
        const job = enqueueBuild({
          userId: 'user-closed',
          projectId: 'project-closed',
          projectName: 'Closed',
          packageManager: 'npm',
          files: [{ path: 'package.json', buffer: Buffer.from('{}'), mimeType: 'application/json' }],
          finalize: async () => {
            finalized = true;
            return { ok: false, error: 'should not run' };
          },
        });
        const done = await waitForJob(job.id, 'user-closed');
        assert.equal(done.status, 'FAILED');
        assert.match(done.error ?? '', /will not run untrusted builds/i);
        assert.equal(finalized, false);
        assert.equal(done.security?.containerized, false);
        assert.equal(done.security?.runner, 'local-hardened');
      },
    );
  });

  test('API dispatches to the worker and records remote isolation even if the worker self-report is local', async () => {
    const app = createBuildWorkerApp({
      secret: SECRET,
      executor: async (session) => {
        const child = buildEnv(session.id, true);
        assert.equal(child.DATABASE_URL, undefined);
        assert.equal(child.JWT_SECRET, undefined);
        assert.equal(child.BUILD_WORKER_SECRET, undefined);
        session.security = {
          dependencyPolicy: 'balanced',
          installScriptsBlocked: true,
          containerized: false,
          runner: 'local-hardened',
          resourceLimits: { cpuSeconds: 3, maxFileBytes: 4, maxProcesses: 0, addressSpaceBytes: 0 },
        };
        return {
          files: [{ path: 'index.html', buffer: Buffer.from('<html>ok</html>'), mimeType: 'text/html' }],
          outputDir: 'dist',
          packageManager: 'npm',
        };
      },
    });
    const server = await listen(app);
    try {
      await withEnvAsync(
        {
          NODE_ENV: 'production',
          BUILD_WORKER_URL: server.url,
          BUILD_WORKER_SECRET: SECRET,
          ALLOW_INPROCESS_BUILDS: 'true',
          DATABASE_URL: 'postgres://cherri-master:secret@db/cherri',
          JWT_SECRET: 'jwt-secret',
          PINATA_JWT: 'pinata-secret',
          PI_API_KEY: 'pi-secret',
        },
        async () => {
          let gotPath = '';
          const job = enqueueBuild({
            userId: 'user-remote',
            projectId: 'project-remote',
            projectName: 'Remote',
            packageManager: 'npm',
            files: [
              { path: 'package.json', buffer: Buffer.from('{"name":"demo"}'), mimeType: 'application/json' },
              { path: '.env', buffer: Buffer.from('DATABASE_URL=postgres://upload'), mimeType: 'text/plain' },
            ],
            finalize: async (output) => {
              gotPath = output.files[0]?.path ?? '';
              return { ok: true, stage };
            },
          });
          const done = await waitForJob(job.id, 'user-remote');
          assert.equal(done.status, 'DONE');
          assert.equal(gotPath, 'index.html');
          assert.equal(done.security?.runner, 'remote-worker');
          assert.equal(done.security?.containerized, true);
          const logs = getBuildLogs(job.id, 'user-remote');
          assert.match(logs ?? '', /isolated build worker/);
          assert.equal((logs ?? '').includes('postgres://cherri-master'), false);
          assert.equal((logs ?? '').includes(SECRET), false);
        },
      );
    } finally {
      await server.close();
    }
  });

  test('real worker process boots without API secrets and exits when one is present', async () => {
    const script = path.join(__dirname, '../buildWorker.ts');
    const cwd = path.join(__dirname, '../..');
    const baseEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME ?? '/tmp',
      TMPDIR: process.env.TMPDIR ?? '/tmp',
      PORT: '0',
      NODE_ENV: 'production',
      CHERRI_BUILD_WORKER: '1',
      BUILD_WORKER_SECRET: SECRET,
    };

    const marker = 'postgres://super-secret-marker';
    const dirty = spawn(process.execPath, ['--import', 'tsx', script], {
      cwd,
      env: { ...baseEnv, DATABASE_URL: marker, PINATA_JWT: 'pinata-secret-value' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let dirtyText = '';
    dirty.stdout?.on('data', (buf: Buffer) => {
      dirtyText += buf.toString();
    });
    dirty.stderr?.on('data', (buf: Buffer) => {
      dirtyText += buf.toString();
    });
    const dirtyCode = await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => {
        dirty.kill('SIGKILL');
        resolve(null);
      }, 20_000);
      dirty.once('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    assert.notEqual(dirtyCode, 0);
    assert.match(dirtyText, /DATABASE_URL/);
    assert.equal(dirtyText.includes(marker), false);
    assert.equal(dirtyText.includes('pinata-secret-value'), false);

    const clean = spawn(process.execPath, ['--import', 'tsx', script], {
      cwd,
      env: baseEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let cleanText = '';
    clean.stdout?.on('data', (buf: Buffer) => {
      cleanText += buf.toString();
    });
    clean.stderr?.on('data', (buf: Buffer) => {
      cleanText += buf.toString();
    });
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        clean.kill('SIGKILL');
        reject(new Error(`worker did not listen\n${cleanText}`));
      }, 20_000);
      const scan = () => {
        const match = cleanText.match(/cherri-build-worker listening port=(\d+)/);
        if (!match) return;
        clearTimeout(timer);
        resolve(Number(match[1]));
      };
      clean.stdout?.on('data', scan);
      clean.stderr?.on('data', scan);
      clean.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`worker exited ${code}\n${cleanText}`));
      });
    });
    try {
      const health = await fetch(`http://127.0.0.1:${port}/health`);
      assert.equal(health.status, 200);
      const body = (await health.json()) as { role?: string };
      assert.equal(body.role, 'build-worker');
      const denied = await fetch(`http://127.0.0.1:${port}/v1/jobs/${'ab'.repeat(16)}`, {
        method: 'POST',
        body: Buffer.from('nope'),
      });
      assert.equal(denied.status, 401);
    } finally {
      if (clean.exitCode === null) {
        clean.kill('SIGTERM');
        await new Promise((resolve) => clean.once('exit', resolve));
      }
    }
  });
});
