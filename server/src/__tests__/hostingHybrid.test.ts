/**
 * Cloudflare-first hybrid hosting tests.
 *
 * Invariants:
 *   - Default Cloudflare hosting works with ZERO Pinata env vars.
 *   - Pinata IPFS is an optional add-on: off by default; invoked only when
 *     enabled AND configured; toggling it without keys returns an actionable
 *     message and never fails the Cloudflare deploy.
 *   - Deployments are versioned; rollback restores a prior version as current.
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isPinataConfigured, isCloudflareConfigured, integrationStatus } from '../utils/integrations';
import { CloudflareHostingProvider } from '../services/hosting/cloudflareHostingProvider';
import { PinataIpfsProvider } from '../services/hosting/pinataIpfsProvider';
import {
  HybridHostingService,
  PINATA_ADDON_UNCONFIGURED_MESSAGE,
} from '../services/hosting/hybridHostingService';
import { InMemoryVersionStore } from '../services/hosting/versionStore';
import type { DeployBundle, PinataPinFn } from '../services/hosting/types';

const PINATA_KEYS = ['PINATA_JWT', 'PINATA_API_KEY', 'PINATA_API_SECRET'] as const;
const CF_KEYS = [
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_PAGES_PROJECT',
  'R2_BUCKET',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
] as const;

const savedEnv: Record<string, string | undefined> = {};

function snapshotEnv(keys: readonly string[]): void {
  for (const key of keys) savedEnv[key] = process.env[key];
}

function restoreEnv(keys: readonly string[]): void {
  for (const key of keys) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

function clearKeys(keys: readonly string[]): void {
  for (const key of keys) delete process.env[key];
}

function sampleBundle(label: string): DeployBundle {
  return {
    projectId: 'proj_test',
    projectName: 'Cherry Site',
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
    ],
  };
}

let hostedDir: string;

beforeEach(() => {
  snapshotEnv([...PINATA_KEYS, ...CF_KEYS, 'HOSTED_SITES_DIR', 'PUBLIC_APP_URL']);
  clearKeys(PINATA_KEYS);
  clearKeys(CF_KEYS);
  hostedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-hosted-'));
  process.env.HOSTED_SITES_DIR = hostedDir;
  process.env.PUBLIC_APP_URL = 'http://localhost:4000';
});

afterEach(() => {
  restoreEnv([...PINATA_KEYS, ...CF_KEYS, 'HOSTED_SITES_DIR', 'PUBLIC_APP_URL']);
  fs.rmSync(hostedDir, { recursive: true, force: true });
});

test('boot helpers: Pinata is optional; Cloudflare local hosting is available without credentials', () => {
  assert.equal(isPinataConfigured(), false);
  assert.equal(isCloudflareConfigured(), false);
  const status = integrationStatus();
  assert.equal(status.pinata, false);
  assert.equal(status.cloudflare, false);
  assert.equal(status.defaultHostingEngine, 'cloudflare');
});

test('default Cloudflare hosting provider deploys end-to-end with no Pinata env vars', async () => {
  assert.equal(process.env.PINATA_JWT, undefined);
  assert.equal(isPinataConfigured(), false);

  const provider = new CloudflareHostingProvider();
  const result = await provider.deploy(sampleBundle('v1'), { versionNumber: 1 });

  assert.equal(result.hostingTarget, 'CLOUDFLARE');
  assert.equal(result.versionNumber, 1);
  assert.match(result.previewUrl, /\/hosted\/proj_test\/v1\/index\.html$/);
  assert.ok(result.cloudflareDeploymentId.length > 0);

  const written = fs.readFileSync(
    path.join(hostedDir, 'proj_test', 'v1', 'index.html'),
    'utf8',
  );
  assert.match(written, /v1/);
});

test('Cloudflare R2 hosting is used when R2 credentials are configured', async () => {
  process.env.CLOUDFLARE_ACCOUNT_ID = 'acct_123';
  process.env.CLOUDFLARE_API_TOKEN = 'token_abc';
  process.env.R2_BUCKET = 'cherri-site-bundles';
  assert.equal(isCloudflareConfigured(), true);

  const puts: string[] = [];
  const provider = new CloudflareHostingProvider({
    objectStore: {
      async put(key: string) {
        puts.push(key);
      },
      async get() {
        return null;
      },
      async exists() {
        return false;
      },
      async delete() {},
    },
  });

  const result = await provider.deploy(sampleBundle('live'), {
    versionNumber: 1,
    deployId: 'deploy-live-1',
  });
  assert.ok(puts.some((key) => key.startsWith('projects/proj_test/deploy-live-1/')));
  assert.ok(puts.includes('projects/proj_test/active.json'));
  assert.equal(result.cloudflareDeploymentId, 'deploy-live-1');
  assert.equal(result.mode, 'cloudflare-r2');
  assert.match(result.r2Prefix, /^projects\/proj_test\/deploy-live-1$/);
});

test('Pinata IPFS add-on is off by default and does not invoke Pinata', async () => {
  let pinCalls = 0;
  const pinata: PinataPinFn = async () => {
    pinCalls += 1;
    return { cid: 'bafyfake', size: 12 };
  };

  const service = new HybridHostingService({
    cloudflare: new CloudflareHostingProvider(),
    pinata: new PinataIpfsProvider({ pinDirectory: pinata }),
    versions: new InMemoryVersionStore(),
  });

  const result = await service.deploy(sampleBundle('default'), { ipfsAddon: false });
  assert.equal(pinCalls, 0);
  assert.equal(result.ipfsPinned, false);
  assert.equal(result.hostingTarget, 'CLOUDFLARE');
  assert.equal(result.ipfsAddonMessage, null);
  assert.match(result.previewUrl, /\/hosted\//);
});

test('Pinata IPFS add-on invokes Pinata when enabled and configured', async () => {
  process.env.PINATA_JWT = 'test-jwt';
  assert.equal(isPinataConfigured(), true);

  let pinCalls = 0;
  const pinata: PinataPinFn = async (files, name) => {
    pinCalls += 1;
    assert.equal(name, 'Cherry Site');
    assert.equal(files.length, 2);
    return { cid: 'bafybeigdyrzt5examplecidvalue0001', size: 64 };
  };

  const service = new HybridHostingService({
    cloudflare: new CloudflareHostingProvider(),
    pinata: new PinataIpfsProvider({ pinDirectory: pinata }),
    versions: new InMemoryVersionStore(),
  });

  const result = await service.deploy(sampleBundle('hybrid'), { ipfsAddon: true });
  assert.equal(pinCalls, 1);
  assert.equal(result.ipfsPinned, true);
  assert.equal(result.hostingTarget, 'CLOUDFLARE_IPFS');
  assert.equal(result.cid, 'bafybeigdyrzt5examplecidvalue0001');
  assert.match(result.previewUrl, /\/hosted\//);
});

test('toggling Pinata without keys still deploys to Cloudflare and returns an actionable message', async () => {
  assert.equal(isPinataConfigured(), false);

  let pinCalls = 0;
  const pinata: PinataPinFn = async () => {
    pinCalls += 1;
    throw new Error('should not be called');
  };

  const service = new HybridHostingService({
    cloudflare: new CloudflareHostingProvider(),
    pinata: new PinataIpfsProvider({ pinDirectory: pinata }),
    versions: new InMemoryVersionStore(),
  });

  const result = await service.deploy(sampleBundle('no-keys'), { ipfsAddon: true });
  assert.equal(pinCalls, 0);
  assert.equal(result.ipfsPinned, false);
  assert.equal(result.hostingTarget, 'CLOUDFLARE');
  assert.equal(result.ipfsAddonMessage, PINATA_ADDON_UNCONFIGURED_MESSAGE);
  assert.match(result.previewUrl, /\/hosted\//);
});

test('deployment versioning increments and rollback restores a prior version as current', async () => {
  const versions = new InMemoryVersionStore();
  const service = new HybridHostingService({
    cloudflare: new CloudflareHostingProvider(),
    pinata: new PinataIpfsProvider({
      pinDirectory: async () => ({ cid: 'unused', size: 0 }),
    }),
    versions,
  });

  const first = await service.deploy(sampleBundle('one'), { ipfsAddon: false });
  const second = await service.deploy(sampleBundle('two'), { ipfsAddon: false });

  assert.equal(first.versionNumber, 1);
  assert.equal(second.versionNumber, 2);
  assert.equal(versions.getCurrent('proj_test')?.versionNumber, 2);

  const rolled = await service.rollback('proj_test', 1);
  assert.equal(rolled.versionNumber, 1);
  assert.equal(rolled.isCurrent, true);
  assert.equal(versions.getCurrent('proj_test')?.versionNumber, 1);
  assert.match(rolled.previewUrl, /\/hosted\/proj_test\/v1\/index\.html$/);

  const history = versions.list('proj_test');
  assert.equal(history.length, 2);
  assert.equal(history.find((v) => v.versionNumber === 2)?.isCurrent, false);
});

test('rollback to an unknown version fails honestly', async () => {
  const service = new HybridHostingService({
    cloudflare: new CloudflareHostingProvider(),
    pinata: new PinataIpfsProvider({
      pinDirectory: async () => ({ cid: 'unused', size: 0 }),
    }),
    versions: new InMemoryVersionStore(),
  });

  await service.deploy(sampleBundle('only'), { ipfsAddon: false });
  await assert.rejects(
    () => service.rollback('proj_test', 9),
    /version 9/i,
  );
});
