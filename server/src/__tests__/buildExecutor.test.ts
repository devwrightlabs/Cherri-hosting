/**
 * The build executor is what actually runs on the worker (and, when explicitly
 * enabled, in local development). These tests use a fake `npm` on PATH so they
 * never touch the network, and they prove the child cannot see app secrets.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { executeProjectBuild, stageSourceFiles } from '../services/buildExecutor';
import type { DeployFile } from '../utils/deployFiles';

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prior: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) prior[key] = process.env[key];
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return fn().finally(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function writeFakeNpm(script: string): string {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-fake-npm-'));
  fs.writeFileSync(path.join(bin, 'npm'), script, { mode: 0o755 });
  return bin;
}

const SECRET_DB = 'postgres://cherri:super-secret-db@localhost:5432/cherri';
const SECRET_TOKEN = 'worker-token-should-not-reach-the-build';
const SECRET_PI = 'pi-api-key-should-not-reach-the-build';
const SECRET_JWT = 'jwt-signing-secret-should-not-reach-the-build';

const SUCCESS_NPM = `#!/bin/sh
printf 'ENV_DATABASE_URL=%s\\n' "$DATABASE_URL"
printf 'ENV_TOKEN=%s\\n' "$BUILD_WORKER_TOKEN"
printf 'ENV_PI=%s\\n' "$PI_API_KEY"
printf 'ENV_JWT=%s\\n' "$JWT_SECRET"
printf 'ENV_NODE_ENV=%s\\n' "$NODE_ENV"
if [ "$1" = "install" ]; then
  exit 0
fi
if [ "$1" = "run" ]; then
  mkdir -p dist
  printf '<!doctype html><title>built</title>' > dist/index.html
  exit 0
fi
echo "unexpected: $*" >&2
exit 3
`;

test('stageSourceFiles drops traversal, absolute paths, and secret files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-stage-'));
  const parent = path.dirname(dir);
  const outside = path.join(parent, 'outside.txt');
  fs.rmSync(outside, { force: true });
  try {
    await stageSourceFiles(dir, [
      { path: '../outside.txt', buffer: Buffer.from('nope'), mimeType: 'text/plain' },
      { path: '.env', buffer: Buffer.from('SECRET=1'), mimeType: 'text/plain' },
      { path: 'node_modules/evil/index.js', buffer: Buffer.from('x'), mimeType: 'text/javascript' },
      { path: '/etc/passwd', buffer: Buffer.from('nope'), mimeType: 'text/plain' },
      { path: 'src/app.js', buffer: Buffer.from('ok'), mimeType: 'text/javascript' },
    ]);
    assert.equal(fs.readFileSync(path.join(dir, 'src/app.js'), 'utf8'), 'ok');
    assert.equal(fs.existsSync(path.join(dir, '.env')), false);
    assert.equal(fs.existsSync(path.join(dir, 'node_modules/evil/index.js')), false);
    assert.equal(fs.existsSync(outside), false);
    assert.equal(fs.existsSync(path.join(dir, 'etc/passwd')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { force: true });
  }
});

test('executor build succeeds offline and the child environment has no app secrets', async () => {
  const bin = writeFakeNpm(SUCCESS_NPM);
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-work-'));
  const logs: string[] = [];
  try {
    const result = await withEnv(
      {
        PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
        DATABASE_URL: SECRET_DB,
        BUILD_WORKER_TOKEN: SECRET_TOKEN,
        PI_API_KEY: SECRET_PI,
        JWT_SECRET: SECRET_JWT,
        BUILD_DEPENDENCY_POLICY: 'strict',
      },
      () =>
        executeProjectBuild({
          packageManager: 'npm',
          isolation: 'worker',
          workRoot,
          files: [
            {
              path: 'package.json',
              buffer: Buffer.from(JSON.stringify({ name: 'fixture', scripts: { build: 'true' } })),
              mimeType: 'application/json',
            },
          ],
          onLog: (chunk) => logs.push(chunk),
        }),
    );
    const text = logs.join('');
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.outputDir, 'dist');
      assert.equal(result.files[0]?.path, 'index.html');
      assert.match(result.files[0]?.buffer.toString('utf8') ?? '', /built/);
      assert.equal(result.security.runner, 'remote-worker');
      assert.equal(result.security.secretIsolated, true);
      assert.equal(result.security.containerized, false);
      assert.equal(result.security.dependencyPolicy, 'strict');
    }
    assert.equal(text.includes(SECRET_DB), false);
    assert.equal(text.includes(SECRET_TOKEN), false);
    assert.equal(text.includes(SECRET_PI), false);
    assert.equal(text.includes(SECRET_JWT), false);
    assert.match(text, /ENV_DATABASE_URL=\n/);
    assert.match(text, /ENV_TOKEN=\n/);
    assert.match(text, /secret-isolated: true/);
    assert.equal(fs.readdirSync(workRoot).length, 0);
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('executor reports install failure and does not run the build script', async () => {
  const bin = writeFakeNpm(`#!/bin/sh
if [ "$1" = "install" ]; then
  echo "install blew up" >&2
  exit 2
fi
echo "BUILD SCRIPT RAN" 
mkdir -p dist
echo '<h1>nope</h1>' > dist/index.html
exit 0
`);
  const logs: string[] = [];
  try {
    const result = await withEnv(
      { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`, BUILD_DEPENDENCY_POLICY: 'strict' },
      () =>
        executeProjectBuild({
          packageManager: 'npm',
          files: [{ path: 'package.json', buffer: Buffer.from('{"name":"x"}'), mimeType: 'application/json' }],
          onLog: (chunk) => logs.push(chunk),
        }),
    );
    const text = logs.join('');
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /install failed \(exit 2\)/);
    assert.match(text, /install blew up/);
    assert.equal(text.includes('=== Running build ==='), false);
    assert.equal(text.includes('BUILD SCRIPT RAN'), false);
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

test('executor kills a hung install on timeout and on cancel', { timeout: 20_000 }, async () => {
  const bin = writeFakeNpm(`#!/bin/sh
sleep 30
exit 0
`);
  try {
    const timed = await withEnv(
      { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` },
      () =>
        executeProjectBuild({
          packageManager: 'npm',
          installTimeoutMs: 400,
          buildTimeoutMs: 400,
          files: [{ path: 'package.json', buffer: Buffer.from('{}'), mimeType: 'application/json' }],
        }),
    );
    assert.equal(timed.ok, false);
    if (!timed.ok) assert.match(timed.error, /timed out/i);

    const ac = new AbortController();
    const pending = withEnv({ PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` }, () =>
      executeProjectBuild({
        packageManager: 'npm',
        installTimeoutMs: 30_000,
        signal: ac.signal,
        files: [{ path: 'package.json', buffer: Buffer.from('{}'), mimeType: 'application/json' }],
      }),
    );
    setTimeout(() => ac.abort(), 150);
    const cancelled = await pending;
    assert.equal(cancelled.ok, false);
    if (!cancelled.ok) assert.match(cancelled.error, /cancelled/i);
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
});
