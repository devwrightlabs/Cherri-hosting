/**
 * Multi-tenant R2 isolation tests.
 *
 * Invariants:
 *   - Project A and Project B deploy to distinct prefixes and both stay served.
 *   - Deploying A2 updates only A's active pointer; B is untouched; A1 remains for rollback.
 *   - Path traversal / cross-tenant prefix escapes are blocked.
 *   - Paid tenant D1 databases are isolated per project.
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CloudflareHostingProvider } from '../services/hosting/cloudflareHostingProvider';
import { HybridHostingService } from '../services/hosting/hybridHostingService';
import { PinataIpfsProvider } from '../services/hosting/pinataIpfsProvider';
import { InMemoryVersionStore } from '../services/hosting/versionStore';
import { LocalR2ObjectStore, readActivePointer } from '../services/hosting/r2ObjectStore';
import { serveEdgeRequest } from '../services/hosting/edgeRouter';
import { objectKey } from '../services/hosting/r2Keys';
import {
  __resetTenantD1Memory,
  getTenantD1,
  provisionTenantD1,
} from '../services/hosting/tenantD1';
import type { DeployBundle } from '../services/hosting/types';

const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
  'HOSTED_SITES_DIR',
  'PUBLIC_APP_URL',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'R2_BUCKET',
  'PINATA_JWT',
] as const;

let hostedDir: string;
let store: LocalR2ObjectStore;

function bundle(projectId: string, label: string, extra: DeployBundle['files'] = []): DeployBundle {
  return {
    projectId,
    projectName: projectId,
    slug: projectId,
    files: [
      {
        path: 'index.html',
        mimeType: 'text/html',
        buffer: Buffer.from(`<html><body>${label}</body></html>`),
      },
      {
        path: 'assets/app.js',
        mimeType: 'application/javascript',
        buffer: Buffer.from(`console.log(${JSON.stringify(label)})`),
      },
      {
        path: 'validation-key.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(`key-${label}`),
      },
      ...extra,
    ],
  };
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
  hostedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-mt-'));
  process.env.HOSTED_SITES_DIR = hostedDir;
  process.env.PUBLIC_APP_URL = 'http://localhost:4000';
  store = new LocalR2ObjectStore();
  __resetTenantD1Memory();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  fs.rmSync(hostedDir, { recursive: true, force: true });
  __resetTenantD1Memory();
});

test('Project A and Project B deploy to distinct R2 prefixes and both stay independently served', async () => {
  const provider = new CloudflareHostingProvider({ objectStore: store });

  const a = await provider.deploy(bundle('projectA', 'deploy-a1'), {
    versionNumber: 1,
    deployId: 'deploy-a1',
  });
  const b = await provider.deploy(bundle('projectB', 'deploy-b1'), {
    versionNumber: 1,
    deployId: 'deploy-b1',
  });

  assert.equal(a.r2Prefix, 'projects/projectA/deploy-a1');
  assert.equal(b.r2Prefix, 'projects/projectB/deploy-b1');

  const aIndex = await store.get(objectKey('projectA', 'deploy-a1', 'index.html'));
  const bIndex = await store.get(objectKey('projectB', 'deploy-b1', 'index.html'));
  assert.match(aIndex!.body.toString('utf8'), /deploy-a1/);
  assert.match(bIndex!.body.toString('utf8'), /deploy-b1/);
  assert.equal(await store.exists('projects/projectA/deploy-a1/validation-key.txt'), true);
  assert.equal(await store.exists('projects/projectA/deploy-a1/_headers'), true);

  const servedA = await serveEdgeRequest(
    { hostname: 'localhost', pathname: '/hosted/projectA/index.html' },
    store,
  );
  const servedB = await serveEdgeRequest(
    { hostname: 'localhost', pathname: '/hosted/projectB/index.html' },
    store,
  );
  assert.equal(servedA.status, 200);
  assert.equal(servedB.status, 200);
  assert.match(servedA.body.toString('utf8'), /deploy-a1/);
  assert.match(servedB.body.toString('utf8'), /deploy-b1/);
  assert.equal(servedA.headers['x-frame-options'], undefined);
  assert.match(servedA.headers['content-security-policy'], /sdk\.minepi\.com/);
});

test('deploying A2 updates only Project A pointer; B stays live; A1 remains for rollback', async () => {
  const versions = new InMemoryVersionStore();
  const service = new HybridHostingService({
    cloudflare: new CloudflareHostingProvider({ objectStore: store }),
    pinata: new PinataIpfsProvider({
      pinDirectory: async () => ({ cid: 'unused', size: 0 }),
    }),
    versions,
  });

  await service.deploy(bundle('projectA', 'deploy-a1'), {
    ipfsAddon: false,
    deployId: 'deploy-a1',
  });
  await service.deploy(bundle('projectB', 'deploy-b1'), {
    ipfsAddon: false,
    deployId: 'deploy-b1',
  });
  await service.deploy(bundle('projectA', 'deploy-a2'), {
    ipfsAddon: false,
    deployId: 'deploy-a2',
  });

  const pointerA = await readActivePointer(store, 'projectA');
  const pointerB = await readActivePointer(store, 'projectB');
  assert.equal(pointerA?.deployId, 'deploy-a2');
  assert.equal(pointerB?.deployId, 'deploy-b1');

  const liveA = await serveEdgeRequest(
    { hostname: 'projectA.cherri.app', pathname: '/' },
    store,
  );
  const liveB = await serveEdgeRequest(
    { hostname: 'localhost', pathname: '/hosted/projectB/' },
    store,
  );
  assert.match(liveA.body.toString('utf8'), /deploy-a2/);
  assert.match(liveB.body.toString('utf8'), /deploy-b1/);

  assert.equal(await store.exists(objectKey('projectA', 'deploy-a1', 'index.html')), true);

  await service.rollback('projectA', 1);
  const rolled = await readActivePointer(store, 'projectA');
  assert.equal(rolled?.deployId, 'deploy-a1');
  const afterRollbackA = await serveEdgeRequest(
    { hostname: 'localhost', pathname: '/hosted/projectA/index.html' },
    store,
  );
  const stillB = await serveEdgeRequest(
    { hostname: 'localhost', pathname: '/hosted/projectB/index.html' },
    store,
  );
  assert.match(afterRollbackA.body.toString('utf8'), /deploy-a1/);
  assert.match(stillB.body.toString('utf8'), /deploy-b1/);
});

test('path traversal and cross-tenant prefix escape attempts are blocked', async () => {
  const provider = new CloudflareHostingProvider({ objectStore: store });
  await provider.deploy(bundle('projectA', 'secret-a'), {
    versionNumber: 1,
    deployId: 'deploy-a1',
  });
  await provider.deploy(bundle('projectB', 'secret-b'), {
    versionNumber: 1,
    deployId: 'deploy-b1',
  });

  const escaped = await serveEdgeRequest(
    { hostname: 'localhost', pathname: '/hosted/projectA/../projectB/deploy-b1/index.html' },
    store,
  );
  assert.equal(escaped.status, 400);
  assert.doesNotMatch(escaped.body.toString('utf8'), /secret-b/);

  const encoded = await serveEdgeRequest(
    {
      hostname: 'localhost',
      pathname: '/hosted/projectA/%2e%2e/projectB/deploy-b1/index.html',
    },
    store,
  );
  assert.equal(encoded.status, 400);

  await assert.rejects(
    () =>
      provider.deploy(
        {
          projectId: 'projectA',
          projectName: 'A',
          files: [
            {
              path: '../projectB/deploy-b1/index.html',
              mimeType: 'text/html',
              buffer: Buffer.from('pwn'),
            },
          ],
        },
        { versionNumber: 2, deployId: 'deploy-a2' },
      ),
    /traversal|unsafe/i,
  );
});

test('paid full-stack tenant D1 provisioning is isolated per project', async () => {
  const a = await provisionTenantD1('projectA');
  const b = await provisionTenantD1('projectB');

  assert.equal(a.databaseName, 'cherri-tenant-projectA');
  assert.equal(b.databaseName, 'cherri-tenant-projectB');
  assert.notEqual(a.databaseName, b.databaseName);
  assert.equal(a.status, 'STUBBED');
  assert.equal(b.status, 'STUBBED');
  assert.equal(a.databaseId, null);
  assert.equal(getTenantD1('projectA')?.databaseName, a.databaseName);
  assert.equal(getTenantD1('projectB')?.databaseName, b.databaseName);

  const again = await provisionTenantD1('projectA');
  assert.equal(again.databaseName, a.databaseName);
});
