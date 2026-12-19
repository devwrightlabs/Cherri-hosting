/**
 * Isolated build worker: auth, lifecycle, artifact handling, timeouts, and
 * secret isolation. The worker is started in-process on 127.0.0.1 with a
 * dedicated token — the main app's secrets are never part of its config.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import http from 'http';
import path from 'path';
import AdmZip from 'adm-zip';

import { buildAuthHeaders } from '../worker/auth';
import { assertWorkerEnvironment, findPresentAppSecrets } from '../worker/isolation';
import { createBuildWorkerApp, type WorkerExecutor } from '../worker/server';
import { getWorkerBuildSecurityDisclosure } from '../services/buildSecurity';
import {
  createRemoteBuildClient,
  encodeBuildFiles,
  RemoteBuildError,
  runRemoteBuild,
  signaturePath,
  unzipBuildOutput,
} from '../services/remoteBuildClient';
import {
  __setBuildImplementationsForTests,
  enqueueBuild,
  getBuildJob,
  getBuildLogs,
} from '../services/buildService';
import type { DeployFile } from '../utils/deployFiles';

const TOKEN = 'test-worker-token-0123456789abcdef';
const OTHER = 'another-worker-token-0123456789';

function instantExecutor(): WorkerExecutor {
  return async (input) => {
    input.onStatus('INSTALLING');
    input.onLog('installing deps\n');
    input.onStatus('BUILDING');
    input.onLog('building site\n');
    input.onStatus('COLLECTING');
    return {
      ok: true,
      outputDir: 'dist',
      files: [{ path: 'index.html', buffer: Buffer.from('<h1>remote</h1>'), mimeType: 'text/html' }],
      security: getWorkerBuildSecurityDisclosure(),
    };
  };
}

async function withWorker(
  opts: { executor?: WorkerExecutor; now?: () => number; maxBodyBytes?: number; token?: string },
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const worker = createBuildWorkerApp({
    token: opts.token ?? TOKEN,
    executor: opts.executor ?? instantExecutor(),
    now: opts.now,
    maxBodyBytes: opts.maxBodyBytes,
  });
  const server = http.createServer(worker.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    worker.stop();
    server.closeAllConnections?.();
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

async function raw(
  baseUrl: string,
  method: string,
  urlPath: string,
  body: Buffer,
  token: string,
  now = Date.now(),
  nonce?: string,
): Promise<{ status: number; text: string }> {
  const headers = buildAuthHeaders({
    token,
    method,
    path: signaturePath(baseUrl, urlPath),
    body,
    now,
    nonce,
  });
  if (body.length > 0) headers['content-type'] = 'application/json';
  const response = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body.length > 0 ? body : undefined,
  });
  return { status: response.status, text: await response.text() };
}

function submitBody(id: string): Buffer {
  return Buffer.from(
    JSON.stringify({
      id,
      packageManager: 'npm',
      files: [{ path: 'package.json', contentBase64: Buffer.from('{"name":"x"}').toString('base64') }],
    }),
  );
}

test('worker refuses to start when app secrets are present and never echoes values', () => {
  const secretDb = 'postgres://cherri:super-secret-db@localhost/cherri';
  const secretPi = 'pi-live-key-do-not-log';
  const found = findPresentAppSecrets({
    DATABASE_URL: secretDb,
    PI_API_KEY: secretPi,
    CLOUDFLARE_API_TOKEN: 'cf-token-do-not-log',
    R2_SECRET_ACCESS_KEY: 'r2-secret-do-not-log',
    ENV_ENCRYPTION_KEY: 'env-encryption-key-do-not-log',
    PI_PROXY_ENCRYPTION_KEY: 'pi-proxy-key-do-not-log',
    CHERRI_PROVIDER_API_KEY: 'provider-key-do-not-log',
    PINET_NATIVE_DNS_API_KEY: 'pinet-dns-key-do-not-log',
    PINATA_JWT: ' ',
    BUILD_WORKER_TOKEN: TOKEN,
    PATH: '/usr/bin',
  });
  assert.deepEqual(found, [
    'DATABASE_URL',
    'PI_API_KEY',
    'ENV_ENCRYPTION_KEY',
    'PI_PROXY_ENCRYPTION_KEY',
    'CHERRI_PROVIDER_API_KEY',
    'PINET_NATIVE_DNS_API_KEY',
    'CLOUDFLARE_API_TOKEN',
    'R2_SECRET_ACCESS_KEY',
  ]);

  assert.throws(
    () =>
      assertWorkerEnvironment({
        BUILD_WORKER_TOKEN: TOKEN,
        DATABASE_URL: secretDb,
        JWT_SECRET: 'signing-secret',
        PORT: '4100',
      }),
    (err: unknown) => {
      const message = (err as Error).message;
      assert.match(message, /DATABASE_URL/);
      assert.match(message, /JWT_SECRET/);
      assert.equal(message.includes(secretDb), false);
      assert.equal(message.includes('signing-secret'), false);
      return true;
    },
  );

  assert.throws(() => assertWorkerEnvironment({ BUILD_WORKER_TOKEN: 'short' }), /at least 16/);
  const ok = assertWorkerEnvironment({ BUILD_WORKER_TOKEN: TOKEN, PORT: '4101', DATABASE_URL: '   ' });
  assert.equal(ok.port, 4101);
  assert.equal(ok.token, TOKEN);
});

test('worker sources do not import the app secret stack', () => {
  const dir = path.join(__dirname, '../worker');
  const source = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => fs.readFileSync(path.join(dir, name), 'utf8'))
    .join('\n');
  for (const banned of ['prisma', 'dotenv', '../services/ipfs', '../services/railway', 'piAuth', '../routes/', '../services/buildService']) {
    assert.equal(source.includes(banned), false, banned);
  }
});

test('dispatch payload and health output do not carry app secrets', async () => {
  const secret = 'postgres://leak-me-not';
  const prior = process.env.DATABASE_URL;
  process.env.DATABASE_URL = secret;
  try {
    const encoded = encodeBuildFiles([
      { path: 'index.html', buffer: Buffer.from('<h1>hi</h1>'), mimeType: 'text/html' },
    ]);
    assert.equal(JSON.stringify(encoded).includes(secret), false);
    assert.equal(encoded[0]?.contentBase64, Buffer.from('<h1>hi</h1>').toString('base64'));
  } finally {
    if (prior === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prior;
  }

  // adm-zip rewrites `../` on addFile, so plant the traversal name after the entry exists.
  const zip = new AdmZip();
  zip.addFile('evil.txt', Buffer.from('pwned'));
  zip.getEntries()[0].entryName = '../evil.txt';
  zip.addFile('nested.txt', Buffer.from('also-pwned'));
  zip.getEntries()[1].entryName = 'dist/../../etc/passwd';
  zip.addFile('index.html', Buffer.from('<h1>ok</h1>'));
  const files = unzipBuildOutput(zip.toBuffer());
  assert.deepEqual(files.map((file) => file.path), ['index.html']);
  assert.equal(files.some((file) => file.buffer.toString('utf8').includes('pwned')), false);
  assert.throws(() => unzipBuildOutput(Buffer.from('not a zip')), RemoteBuildError);
});

test('worker auth rejects missing, wrong, tampered, replayed, and stale requests', async () => {
  const fixedNow = 1_700_000_000_000;
  await withWorker({ now: () => fixedNow }, async (baseUrl) => {
    const health = await fetch(`${baseUrl}/health`);
    const healthText = await health.text();
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(healthText), { ok: true, role: 'build-worker' });
    assert.equal(healthText.includes(TOKEN), false);

    const open = await fetch(`${baseUrl}/v1/builds/${'ab'.repeat(16)}`);
    const openText = await open.text();
    assert.equal(open.status, 401);
    assert.equal(openText.includes(TOKEN), false);

    const id = 'a'.repeat(32);
    const body = submitBody(id);
    const wrong = await raw(baseUrl, 'POST', '/v1/builds', body, OTHER, fixedNow);
    assert.equal(wrong.status, 401);
    assert.equal(wrong.text.includes(TOKEN), false);
    assert.equal(wrong.text.includes(OTHER), false);

    const tampered = buildAuthHeaders({
      token: TOKEN,
      method: 'POST',
      path: signaturePath(baseUrl, '/v1/builds'),
      body,
      now: fixedNow,
    });
    const tamperedRes = await fetch(`${baseUrl}/v1/builds`, {
      method: 'POST',
      headers: { ...tampered, 'content-type': 'application/json' },
      body: Buffer.from(body.toString('utf8').replace('npm', 'yarn')),
    });
    assert.equal(tamperedRes.status, 401);

    const stale = await raw(baseUrl, 'POST', '/v1/builds', body, TOKEN, fixedNow - 10 * 60 * 1000);
    assert.equal(stale.status, 401);

    const nonce = 'nonce-replay-0001';
    const first = await raw(baseUrl, 'POST', '/v1/builds', body, TOKEN, fixedNow, nonce);
    assert.equal(first.status, 202);
    assert.equal(first.text.includes(TOKEN), false);
    const replay = await raw(baseUrl, 'POST', '/v1/builds', body, TOKEN, fixedNow, nonce);
    assert.equal(replay.status, 401);

    const secondId = 'b'.repeat(32);
    const again = await raw(baseUrl, 'POST', '/v1/builds', submitBody(id), TOKEN, fixedNow);
    assert.equal(again.status, 409);
    const created = await raw(baseUrl, 'POST', '/v1/builds', submitBody(secondId), TOKEN, fixedNow);
    assert.equal(created.status, 202);

    const signedLogs = buildAuthHeaders({
      token: TOKEN,
      method: 'GET',
      path: signaturePath(baseUrl, `/v1/builds/${id}/logs?offset=0`),
      body: Buffer.alloc(0),
      now: fixedNow,
    });
    const moved = await fetch(`${baseUrl}/v1/builds/${id}/logs?offset=1`, { headers: signedLogs });
    assert.equal(moved.status, 401);
  });
});

test('remote client runs a build lifecycle and surfaces worker failures', async () => {
  await withWorker({ executor: instantExecutor() }, async (baseUrl) => {
    const logs: string[] = [];
    let sawSecurity = false;
    const result = await runRemoteBuild({
      baseUrl,
      token: TOKEN,
      packageManager: 'npm',
      files: [{ path: 'package.json', buffer: Buffer.from('{"name":"x"}'), mimeType: 'application/json' }],
      pollIntervalMs: 20,
      requestTimeoutMs: 2000,
      overallTimeoutMs: 5000,
      onLog: (chunk) => logs.push(chunk),
      onSecurity: (security) => {
        sawSecurity = security.secretIsolated === true && security.containerized === false && security.runner === 'remote-worker';
      },
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.outputDir, 'dist');
      assert.equal(result.files[0]?.buffer.toString('utf8'), '<h1>remote</h1>');
    }
    const text = logs.join('');
    assert.match(text, /installing deps/);
    assert.match(text, /building site/);
    assert.equal(sawSecurity, true);
    assert.equal(text.includes(TOKEN), false);
  });

  await withWorker(
    {
      executor: async () => ({ ok: false, error: 'Build failed (exit 1). See the log above.' }),
    },
    async (baseUrl) => {
      const result = await runRemoteBuild({
        baseUrl,
        token: TOKEN,
        packageManager: 'npm',
        files: [{ path: 'package.json', buffer: Buffer.from('{}'), mimeType: 'application/json' }],
        pollIntervalMs: 20,
        requestTimeoutMs: 2000,
        overallTimeoutMs: 5000,
      });
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.match(result.error, /Build failed \(exit 1\)/);
        assert.equal(result.error.includes(TOKEN), false);
      }
    },
  );
});

test('client times out a stuck worker and does not include the token', { timeout: 15_000 }, async () => {
  await withWorker(
    {
      executor: (input) =>
        new Promise((resolve) => {
          input.onStatus('INSTALLING');
          input.onLog('still installing\n');
          const timer = setTimeout(() => resolve({ ok: false, error: 'should have been cancelled' }), 30_000);
          input.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve({ ok: false, error: 'Build cancelled.' });
          });
        }),
    },
    async (baseUrl) => {
      const result = await runRemoteBuild({
        baseUrl,
        token: TOKEN,
        packageManager: 'npm',
        files: [{ path: 'package.json', buffer: Buffer.from('{}'), mimeType: 'application/json' }],
        pollIntervalMs: 30,
        requestTimeoutMs: 2000,
        overallTimeoutMs: 500,
      });
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.match(result.error, /timed out/i);
        assert.match(result.error, /not run on the app server/);
        assert.equal(result.error.includes(TOKEN), false);
      }
    },
  );
});

test('unreachable worker and oversized body fail closed', async () => {
  const client = createRemoteBuildClient({
    baseUrl: 'http://127.0.0.1:1',
    token: TOKEN,
    requestTimeoutMs: 500,
  });
  await assert.rejects(
    () => client.getStatus('c'.repeat(32)),
    (err: unknown) => {
      assert.ok(err instanceof RemoteBuildError);
      assert.equal(err.kind === 'unreachable' || err.kind === 'timeout', true);
      assert.match(err.message, /not run on the app server/);
      assert.equal(err.message.includes(TOKEN), false);
      return true;
    },
  );

  await withWorker({ maxBodyBytes: 80 }, async (baseUrl) => {
    const huge = Buffer.from(`{"id":"${'d'.repeat(32)}","packageManager":"npm","files":[{"path":"a.txt","contentBase64":"${'A'.repeat(400)}"}]}`);
    const response = await fetch(`${baseUrl}/v1/builds`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: huge,
    });
    const text = await response.text();
    assert.equal(response.status, 413);
    assert.match(text, /body limit/);
    assert.equal(text.includes(TOKEN), false);

    const bad = await fetch(`${baseUrl}/v1/builds`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(bad.status, 400);
  });
});

test('app dispatch uses the live worker and ignores BUILD_RUNNER=local in production', async () => {
  let localCalls = 0;
  __setBuildImplementationsForTests({
    local: async () => {
      localCalls += 1;
      throw new Error('local must not run');
    },
  });
  const prior: Record<string, string | undefined> = {
    NODE_ENV: process.env.NODE_ENV,
    BUILD_RUNNER: process.env.BUILD_RUNNER,
    BUILD_WORKER_URL: process.env.BUILD_WORKER_URL,
    BUILD_WORKER_TOKEN: process.env.BUILD_WORKER_TOKEN,
  };
  try {
    await withWorker({ executor: instantExecutor() }, async (baseUrl) => {
      process.env.NODE_ENV = 'production';
      process.env.BUILD_RUNNER = 'local';
      process.env.BUILD_WORKER_URL = baseUrl;
      process.env.BUILD_WORKER_TOKEN = TOKEN;
      const userId = 'user-live-worker';
      const queued = enqueueBuild({
        userId,
        projectId: 'p',
        projectName: 'P',
        files: [{ path: 'package.json', buffer: Buffer.from('{"name":"x"}'), mimeType: 'application/json' }],
        packageManager: 'npm',
        finalize: async (output: { files: DeployFile[] }) => ({
          ok: true as const,
          stage: {
            stageId: 'stage-live',
            previewPath: '/preview/stage-live/',
            entryPoint: output.files[0]?.path ?? 'index.html',
            projectType: 'static',
            fileCount: output.files.length,
            totalBytes: output.files[0]?.buffer.length ?? 0,
            sdk: { scriptDetected: false, initDetected: false, ready: false },
          },
        }),
      });
      const start = Date.now();
      let job = getBuildJob(queued.id, userId);
      while (Date.now() - start < 5000 && job && job.status !== 'DONE' && job.status !== 'FAILED') {
        await new Promise((resolve) => setTimeout(resolve, 20));
        job = getBuildJob(queued.id, userId);
      }
      assert.equal(job?.status, 'DONE');
      assert.equal(job?.stage?.entryPoint, 'index.html');
      assert.equal(job?.security?.secretIsolated, true);
      assert.equal(job?.security?.containerized, false);
      assert.equal(localCalls, 0);
      const logs = getBuildLogs(queued.id, userId) ?? '';
      assert.match(logs, /not executed in-process/);
      assert.match(logs, /building site/);
      assert.equal(logs.includes(TOKEN), false);
    });
  } finally {
    __setBuildImplementationsForTests(null);
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
