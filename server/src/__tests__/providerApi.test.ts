/**
 * /api/v1/provider/* auth, idempotent provision, deploy, domain, status, rollback.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createProviderV1Router } from '../routes/providerV1';
import { createMemoryProviderStore } from '../services/provider/memoryStore';
import { timingSafeKeyEqual } from '../middleware/providerAuth';

const API_KEY = 'test-provider-key-32chars-minimum';

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T> | T): Promise<T> | T {
  const prior: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) prior[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    const result = fn();
    if (result && typeof (result as Promise<T>).then === 'function') {
      return (result as Promise<T>).finally(restore);
    }
    restore();
    return result;
  } catch (err) {
    restore();
    throw err;
  }
}

async function withServer(
  fn: (base: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/provider', createProviderV1Router(createMemoryProviderStore()));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  try {
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

async function api(
  base: string,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: any; headers: Headers }> {
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers };
}

test('timing-safe comparison accepts equal keys and rejects different ones', () => {
  assert.equal(timingSafeKeyEqual('abc', 'abc'), true);
  assert.equal(timingSafeKeyEqual('abc', 'abd'), false);
  assert.equal(timingSafeKeyEqual('short', 'much-longer-key'), false);
});

test('provider API rejects missing and invalid keys', async () => {
  await withEnv({ CHERRI_PROVIDER_API_KEY: API_KEY, DOMAIN_DRIVER: 'standalone-url' }, async () => {
    await withServer(async (base) => {
      const missing = await api(base, '/api/v1/provider/capabilities');
      assert.equal(missing.status, 401);

      const invalid = await api(base, '/api/v1/provider/capabilities', {
        headers: { 'X-Cherri-Provider-Key': 'wrong-key' },
      });
      assert.equal(invalid.status, 401);

      const bearer = await api(base, '/api/v1/provider/capabilities', {
        headers: { Authorization: `Bearer ${API_KEY}` },
      });
      assert.equal(bearer.status, 200);
      assert.equal(bearer.body.version, 'v1');
      assert.equal(bearer.body.dnsDriver.driver, 'standalone-url');
    });
  });
});

test('provider API returns 503 when the partner key is not configured', async () => {
  await withEnv({ CHERRI_PROVIDER_API_KEY: undefined }, async () => {
    await withServer(async (base) => {
      const res = await api(base, '/api/v1/provider/capabilities', {
        headers: { 'X-Cherri-Provider-Key': API_KEY },
      });
      assert.equal(res.status, 503);
    });
  });
});

test('site provision is idempotent and supports deploy, domain, status, rollback', async () => {
  await withEnv({ CHERRI_PROVIDER_API_KEY: API_KEY, DOMAIN_DRIVER: 'standalone-url' }, async () => {
    await withServer(async (base) => {
      const headers = {
        'Content-Type': 'application/json',
        'X-Cherri-Provider-Key': API_KEY,
        'Idempotency-Key': 'provision-1',
      };

      const first = await api(base, '/api/v1/provider/sites', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Demo Shop', tier: 'FREE', runtime: 'static' }),
      });
      assert.equal(first.status, 201);
      const siteId = first.body.site.id as string;
      assert.ok(siteId);

      const second = await api(base, '/api/v1/provider/sites', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Demo Shop', tier: 'FREE', runtime: 'static' }),
      });
      assert.equal(second.status, 201);
      assert.equal(second.body.site.id, siteId);

      const deploy1 = await api(base, `/api/v1/provider/sites/${siteId}/deployments`, {
        method: 'POST',
        headers: { 'X-Cherri-Provider-Key': API_KEY },
      });
      assert.equal(deploy1.status, 201);
      assert.ok(deploy1.body.deploymentId);
      assert.ok(deploy1.body.liveUrl);
      assert.ok(deploy1.body.previewUrl);

      const deploy2 = await api(base, `/api/v1/provider/sites/${siteId}/deployments`, {
        method: 'POST',
        headers: { 'X-Cherri-Provider-Key': API_KEY },
      });
      assert.equal(deploy2.status, 201);
      assert.notEqual(deploy2.body.deploymentId, deploy1.body.deploymentId);

      const domain = await api(base, `/api/v1/provider/sites/${siteId}/domains`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Cherri-Provider-Key': API_KEY,
        },
        body: JSON.stringify({ domain: 'demo.example' }),
      });
      assert.equal(domain.status, 200);
      assert.equal(domain.body.domain.driver, 'standalone-url');

      const status = await api(base, `/api/v1/provider/sites/${siteId}/status`, {
        headers: { 'X-Cherri-Provider-Key': API_KEY },
      });
      assert.equal(status.status, 200);
      assert.equal(status.body.id, siteId);
      assert.equal(status.body.activeDeployment.id, deploy2.body.deploymentId);
      assert.equal(status.body.domain.name, 'demo.example');

      const rollback = await api(base, `/api/v1/provider/sites/${siteId}/rollback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Cherri-Provider-Key': API_KEY,
        },
        body: JSON.stringify({ deploymentId: deploy1.body.deploymentId }),
      });
      assert.equal(rollback.status, 200);
      assert.equal(rollback.body.deploymentId, deploy1.body.deploymentId);

      const after = await api(base, `/api/v1/provider/sites/${siteId}/status`, {
        headers: { 'X-Cherri-Provider-Key': API_KEY },
      });
      assert.equal(after.body.activeDeployment.id, deploy1.body.deploymentId);
    });
  });
});

test('provider API rejects invalid site payloads', async () => {
  await withEnv({ CHERRI_PROVIDER_API_KEY: API_KEY }, async () => {
    await withServer(async (base) => {
      const res = await api(base, '/api/v1/provider/sites', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Cherri-Provider-Key': API_KEY,
        },
        body: JSON.stringify({ name: '' }),
      });
      assert.equal(res.status, 400);
    });
  });
});
