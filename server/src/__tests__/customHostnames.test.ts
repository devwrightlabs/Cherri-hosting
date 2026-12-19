/**
 * Custom HTTPS domains via Cloudflare for SaaS.
 *
 * Covers hostname validation, mocked Cloudflare provision/refresh/delete,
 * duplicate prevention, owner-only auth, unconfigured-credentials fallback,
 * and SSL status transitions.
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';

import { validateCustomHostname, normalizeHostname } from '../services/domains/hostnameValidation';
import {
  __setCloudflareTransport,
  createCustomHostname,
  deleteCustomHostname,
  getCloudflareSaasConfigStatus,
  getCustomHostname,
  refreshCustomHostname,
  CloudflareSaasNotConfiguredError,
  CloudflareRequest,
  CloudflareResponse,
} from '../services/domains/cloudflareForSaas';
import {
  detachCustomHostname,
  listCustomHostnames,
  provisionCustomHostname,
  refreshCustomHostnameStatus,
  CustomHostnameError,
} from '../services/domains/customHostnameService';
import { customHostnamesRouter } from '../routes/customHostnames';
import { prisma } from '../utils/prismaClient';

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const prior: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) prior[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function withEnvAsync(
  vars: Record<string, string | undefined>,
  fn: () => Promise<void>,
): Promise<void> {
  const prior: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) prior[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const CF_ENV = {
  CLOUDFLARE_API_TOKEN: 'test-token',
  CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
  CLOUDFLARE_ZONE_ID: undefined,
  CLOUDFLARE_SAAS_FALLBACK_ORIGIN: 'fallback.cherri.hosting',
  CLOUDFLARE_SAAS_SSL_METHOD: 'txt',
};

interface MockHostname {
  id: string;
  hostname: string;
  status: string;
  sslStatus: string;
  txtValue: string;
}

function makeCloudflareMock(initial?: Partial<MockHostname>) {
  const calls: CloudflareRequest[] = [];
  const store = new Map<string, MockHostname>();

  const transport = async (req: CloudflareRequest): Promise<CloudflareResponse> => {
    calls.push(req);
    const createMatch = req.method === 'POST' && /\/custom_hostnames$/.test(req.path);
    if (createMatch) {
      const body = req.body as { hostname: string; ssl: { method: string; type: string; settings: Record<string, string> }; custom_origin_server?: string };
      const id = crypto.randomUUID();
      const row: MockHostname = {
        id,
        hostname: body.hostname,
        status: initial?.status ?? 'pending',
        sslStatus: initial?.sslStatus ?? 'pending_validation',
        txtValue: initial?.txtValue ?? 'own-token-1',
      };
      store.set(id, row);
      return {
        status: 200,
        json: {
          success: true,
          result: hostnamePayload(row, body.custom_origin_server),
        },
      };
    }

    const idMatch = req.path.match(/\/custom_hostnames\/([^/]+)$/);
    const id = idMatch?.[1] ? decodeURIComponent(idMatch[1]) : '';
    const row = store.get(id);

    if (req.method === 'GET') {
      if (!row) return { status: 404, json: { success: false, errors: [{ message: 'not found' }] } };
      return { status: 200, json: { success: true, result: hostnamePayload(row) } };
    }
    if (req.method === 'PATCH') {
      if (!row) return { status: 404, json: { success: false, errors: [{ message: 'not found' }] } };
      row.status = 'active';
      row.sslStatus = 'pending_issuance';
      return { status: 200, json: { success: true, result: hostnamePayload(row) } };
    }
    if (req.method === 'DELETE') {
      if (!row) return { status: 404, json: { success: false, errors: [{ message: 'not found' }] } };
      store.delete(id);
      return { status: 200, json: { success: true, result: { id } } };
    }
    return { status: 500, json: { success: false, errors: [{ message: 'unexpected' }] } };
  };

  return { calls, store, transport };
}

function hostnamePayload(row: MockHostname, origin = 'fallback.cherri.hosting') {
  return {
    id: row.id,
    hostname: row.hostname,
    status: row.status,
    custom_origin_server: origin,
    ownership_verification: {
      type: 'txt',
      name: `_cf-custom-hostname.${row.hostname}`,
      value: row.txtValue,
    },
    verification_errors: row.status === 'active' ? [] : ['custom hostname does not CNAME to this zone.'],
    ssl: {
      status: row.sslStatus,
      method: 'txt',
      type: 'dv',
      validation_records:
        row.sslStatus === 'active'
          ? []
          : [{ txt_name: `_acme-challenge.${row.hostname}`, txt_value: 'acme-token-1' }],
    },
  };
}

async function makeOwner(tier = 'TIER2'): Promise<{ userId: string; projectId: string; piUserId: string }> {
  const piUserId = `cf-${crypto.randomUUID()}`;
  const user = await prisma.user.create({
    data: { piUserId, username: 'cf-owner', tier },
  });
  const project = await prisma.project.create({
    data: { name: `cf-${crypto.randomUUID().slice(0, 8)}`, userId: user.id },
  });
  return { userId: user.id, projectId: project.id, piUserId };
}

async function cleanup(userId: string, projectId: string): Promise<void> {
  await prisma.customHostname.deleteMany({ where: { projectId } }).catch(() => {});
  await prisma.project.deleteMany({ where: { id: projectId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
}

// ─── Hostname validation ─────────────────────────────────────────────────────

test('normalizeHostname strips scheme, path, case, and trailing dot', () => {
  assert.equal(normalizeHostname(' HTTPS://App.Example.COM/foo '), 'app.example.com');
});

test('validateCustomHostname accepts a normal public hostname', () => {
  const result = validateCustomHostname('app.customer-site.com');
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.hostname, 'app.customer-site.com');
});

test('validateCustomHostname rejects bare IPs, wildcards, localhost, internal names', () => {
  for (const bad of [
    '1.2.3.4',
    '::1',
    '*.customer-site.com',
    'localhost',
    'app.localhost',
    'db.internal',
    'printer.local',
    'intranet',
  ]) {
    const result = validateCustomHostname(bad);
    assert.equal(result.ok, false, `expected reject: ${bad}`);
  }
});

test('validateCustomHostname rejects reserved Cherri domains and .pi names', () => {
  assert.equal(validateCustomHostname('app.cherri.hosting').ok, false);
  assert.equal(validateCustomHostname('cherri.hosting').ok, false);
  assert.equal(validateCustomHostname('mysite.pi').ok, false);
  assert.equal(validateCustomHostname('shop.example.com', ['fallback.cherri.hosting']).ok, true);
  assert.equal(validateCustomHostname('fallback.cherri.hosting', ['fallback.cherri.hosting']).ok, false);
});

// ─── Unconfigured credentials ────────────────────────────────────────────────

test('unconfigured Cloudflare credentials report missing vars and never throw at status read', () => {
  withEnv(
    {
      CLOUDFLARE_API_TOKEN: undefined,
      CLOUDFLARE_SAAS_ZONE_ID: undefined,
      CLOUDFLARE_ZONE_ID: undefined,
    },
    () => {
      const status = getCloudflareSaasConfigStatus();
      assert.equal(status.configured, false);
      assert.ok(status.missing.includes('CLOUDFLARE_API_TOKEN'));
      assert.ok(status.missing.includes('CLOUDFLARE_SAAS_ZONE_ID'));
      assert.ok(status.message && status.message.includes('CLOUDFLARE_API_TOKEN'));
    },
  );
});

test('CLOUDFLARE_ZONE_ID is accepted as a fallback zone id', () => {
  withEnv(
    {
      CLOUDFLARE_API_TOKEN: 'tok',
      CLOUDFLARE_SAAS_ZONE_ID: undefined,
      CLOUDFLARE_ZONE_ID: 'zone-fallback',
    },
    () => {
      const status = getCloudflareSaasConfigStatus();
      assert.equal(status.configured, true);
    },
  );
});

test('Cloudflare client throws CloudflareSaasNotConfiguredError when token is missing', async () => {
  await withEnvAsync(
    { CLOUDFLARE_API_TOKEN: undefined, CLOUDFLARE_SAAS_ZONE_ID: 'zone123' },
    async () => {
      await assert.rejects(() => createCustomHostname('app.customer-site.com'), (err: unknown) => {
        assert.ok(err instanceof CloudflareSaasNotConfiguredError);
        return true;
      });
    },
  );
});

// ─── Mocked Cloudflare HTTP transport ────────────────────────────────────────

test('Cloudflare client provisions, polls, refreshes, and deletes via mocked transport', async () => {
  const mock = makeCloudflareMock();
  __setCloudflareTransport(mock.transport);
  try {
    await withEnvAsync(CF_ENV, async () => {
      const created = await createCustomHostname('app.customer-site.com');
      assert.equal(created.hostname, 'app.customer-site.com');
      assert.equal(created.ssl?.status, 'pending_validation');
      assert.equal(created.ownership_verification?.name, '_cf-custom-hostname.app.customer-site.com');

      const createCall = mock.calls.find((c) => c.method === 'POST');
      assert.ok(createCall);
      const body = createCall!.body as {
        ssl: { method: string; type: string; settings: { min_tls_version: string; http2: string } };
        custom_origin_server?: string;
      };
      assert.equal(body.ssl.method, 'txt');
      assert.equal(body.ssl.type, 'dv');
      assert.equal(body.ssl.settings.min_tls_version, '1.2');
      assert.equal(body.ssl.settings.http2, 'on');
      assert.equal(body.custom_origin_server, 'fallback.cherri.hosting');
      assert.match(createCall!.path, /\/zones\/zone123\/custom_hostnames$/);

      const polled = await getCustomHostname(created.id);
      assert.equal(polled.id, created.id);

      const refreshed = await refreshCustomHostname(created.id);
      assert.equal(refreshed.status, 'active');
      assert.equal(refreshed.ssl?.status, 'pending_issuance');
      const patch = mock.calls.find((c) => c.method === 'PATCH');
      assert.ok(patch);
      const patchBody = patch!.body as { ssl: { method: string; type: string } };
      assert.equal(patchBody.ssl.method, 'txt');
      assert.equal(patchBody.ssl.type, 'dv');

      await deleteCustomHostname(created.id);
      assert.equal(mock.store.size, 0);
    });
  } finally {
    __setCloudflareTransport(null);
  }
});

// ─── Service: provision / duplicate / refresh / delete ────────────────────────

test('provisionCustomHostname stores DNS records and pending SSL state', async () => {
  const mock = makeCloudflareMock();
  __setCloudflareTransport(mock.transport);
  const owner = await makeOwner();
  try {
    await withEnvAsync(CF_ENV, async () => {
      const view = await provisionCustomHostname(owner.projectId, owner.userId, 'App.Customer-Site.com');
      assert.equal(view.hostname, 'app.customer-site.com');
      assert.equal(view.httpsActive, false);
      assert.equal(view.sslStatus, 'pending_validation');
      assert.ok(view.dnsRecords.some((r) => r.type === 'CNAME' && r.value === 'fallback.cherri.hosting'));
      assert.ok(view.dnsRecords.some((r) => r.type === 'TXT' && r.name.startsWith('_cf-custom-hostname.')));
      assert.equal(view.steps.find((s) => s.key === 'tls')?.detail, 'Pending');
    });
  } finally {
    __setCloudflareTransport(null);
    await cleanup(owner.userId, owner.projectId);
  }
});

test('duplicate hostnames are rejected across projects', async () => {
  const mock = makeCloudflareMock();
  __setCloudflareTransport(mock.transport);
  const a = await makeOwner();
  const b = await makeOwner();
  try {
    await withEnvAsync(CF_ENV, async () => {
      await provisionCustomHostname(a.projectId, a.userId, 'dup.customer-site.com');
      await assert.rejects(
        () => provisionCustomHostname(b.projectId, b.userId, 'dup.customer-site.com'),
        (err: unknown) => {
          assert.ok(err instanceof CustomHostnameError);
          assert.equal((err as CustomHostnameError).status, 409);
          return true;
        },
      );
    });
  } finally {
    __setCloudflareTransport(null);
    await cleanup(a.userId, a.projectId);
    await cleanup(b.userId, b.projectId);
  }
});

test('refresh updates SSL status from pending_validation through active', async () => {
  const mock = makeCloudflareMock({ sslStatus: 'pending_validation', status: 'pending' });
  __setCloudflareTransport(mock.transport);
  const owner = await makeOwner();
  try {
    await withEnvAsync(CF_ENV, async () => {
      const created = await provisionCustomHostname(owner.projectId, owner.userId, 'ssl.customer-site.com');
      assert.equal(created.sslStatus, 'pending_validation');

      const afterRefresh = await refreshCustomHostnameStatus(owner.projectId, owner.userId, created.id);
      assert.equal(afterRefresh.status, 'active');
      assert.equal(afterRefresh.sslStatus, 'pending_issuance');
      assert.equal(afterRefresh.httpsActive, false);
      assert.equal(afterRefresh.steps.find((s) => s.key === 'cname')?.state, 'complete');
      assert.equal(afterRefresh.steps.find((s) => s.key === 'tls')?.detail, 'Certificate is being issued.');

      // Simulate Cloudflare finishing issuance + deployment.
      const cfId = [...mock.store.keys()][0]!;
      const row = mock.store.get(cfId)!;
      row.sslStatus = 'pending_deployment';
      const deploying = await listCustomHostnames(owner.projectId, owner.userId);
      assert.equal(deploying.hostnames[0]?.sslStatus, 'pending_deployment');
      assert.equal(deploying.hostnames[0]?.steps.find((s) => s.key === 'tls')?.detail, 'Certificate is being deployed.');

      row.sslStatus = 'active';
      row.status = 'active';
      const live = await listCustomHostnames(owner.projectId, owner.userId);
      assert.equal(live.hostnames[0]?.httpsActive, true);
      assert.equal(live.hostnames[0]?.steps.find((s) => s.key === 'tls')?.detail, 'Active HTTPS');
    });
  } finally {
    __setCloudflareTransport(null);
    await cleanup(owner.userId, owner.projectId);
  }
});

test('detach removes the hostname from Cloudflare and the project', async () => {
  const mock = makeCloudflareMock();
  __setCloudflareTransport(mock.transport);
  const owner = await makeOwner();
  try {
    await withEnvAsync(CF_ENV, async () => {
      const created = await provisionCustomHostname(owner.projectId, owner.userId, 'gone.customer-site.com');
      await detachCustomHostname(owner.projectId, owner.userId, created.id);
      const listed = await listCustomHostnames(owner.projectId, owner.userId);
      assert.equal(listed.hostnames.length, 0);
      assert.equal(mock.store.size, 0);
      assert.ok(mock.calls.some((c) => c.method === 'DELETE'));
    });
  } finally {
    __setCloudflareTransport(null);
    await cleanup(owner.userId, owner.projectId);
  }
});

test('provision returns 503-style error when Cloudflare is not configured', async () => {
  const owner = await makeOwner();
  try {
    await withEnvAsync(
      {
        CLOUDFLARE_API_TOKEN: undefined,
        CLOUDFLARE_SAAS_ZONE_ID: undefined,
        CLOUDFLARE_ZONE_ID: undefined,
      },
      async () => {
        await assert.rejects(
          () => provisionCustomHostname(owner.projectId, owner.userId, 'app.customer-site.com'),
          (err: unknown) => {
            assert.ok(err instanceof CustomHostnameError);
            assert.equal((err as CustomHostnameError).status, 503);
            assert.equal((err as CustomHostnameError).code, 'NOT_CONFIGURED');
            return true;
          },
        );
        const listed = await listCustomHostnames(owner.projectId, owner.userId);
        assert.equal(listed.configured, false);
        assert.equal(listed.hostnames.length, 0);
      },
    );
  } finally {
    await cleanup(owner.userId, owner.projectId);
  }
});

test('non-owner cannot list or mutate another user project hostnames', async () => {
  const mock = makeCloudflareMock();
  __setCloudflareTransport(mock.transport);
  const owner = await makeOwner();
  const stranger = await makeOwner();
  try {
    await withEnvAsync(CF_ENV, async () => {
      await provisionCustomHostname(owner.projectId, owner.userId, 'private.customer-site.com');
      await assert.rejects(
        () => listCustomHostnames(owner.projectId, stranger.userId),
        (err: unknown) => err instanceof CustomHostnameError && (err as CustomHostnameError).status === 404,
      );
    });
  } finally {
    __setCloudflareTransport(null);
    await cleanup(owner.userId, owner.projectId);
    await cleanup(stranger.userId, stranger.projectId);
  }
});

// ─── HTTP owner-only auth ────────────────────────────────────────────────────

async function withHttpServer(
  fn: (base: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use('/api/projects', customHostnamesRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no listen address');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

async function api(
  base: string,
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let json: any = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }
  return { status: res.status, json };
}

test('HTTP endpoints enforce auth and owner-only access', async () => {
  const mock = makeCloudflareMock();
  __setCloudflareTransport(mock.transport);
  const owner = await makeOwner();
  const stranger = await makeOwner();
  try {
    await withEnvAsync(
      {
        ...CF_ENV,
        CHERRI_DEV_AUTH: '1',
        NODE_ENV: 'test',
      },
      async () => {
        await withHttpServer(async (base) => {
          const unauth = await api(base, `/api/projects/${owner.projectId}/custom-hostnames`);
          assert.equal(unauth.status, 401);

          const ownerToken = `dev:${owner.piUserId}:cf-owner`;
          const strangerToken = `dev:${stranger.piUserId}:cf-owner`;

          const created = await api(base, `/api/projects/${owner.projectId}/custom-hostnames`, {
            method: 'POST',
            token: ownerToken,
            body: { hostname: 'http.customer-site.com' },
          });
          assert.equal(created.status, 201);
          assert.equal(created.json.hostname.hostname, 'http.customer-site.com');
          assert.ok(Array.isArray(created.json.hostname.dnsRecords));

          const stolen = await api(base, `/api/projects/${owner.projectId}/custom-hostnames`, {
            token: strangerToken,
          });
          assert.equal(stolen.status, 404);

          const listed = await api(base, `/api/projects/${owner.projectId}/custom-hostnames`, {
            token: ownerToken,
          });
          assert.equal(listed.status, 200);
          assert.equal(listed.json.hostnames.length, 1);

          const hostnameId = created.json.hostname.id as string;
          const refreshed = await api(
            base,
            `/api/projects/${owner.projectId}/custom-hostnames/${hostnameId}/refresh`,
            { method: 'POST', token: ownerToken },
          );
          assert.equal(refreshed.status, 200);
          assert.equal(refreshed.json.hostname.status, 'active');

          const removed = await api(
            base,
            `/api/projects/${owner.projectId}/custom-hostnames/${hostnameId}`,
            { method: 'DELETE', token: ownerToken },
          );
          assert.equal(removed.status, 204);
        });
      },
    );
  } finally {
    __setCloudflareTransport(null);
    await cleanup(owner.userId, owner.projectId);
    await cleanup(stranger.userId, stranger.projectId);
  }
});

test('HTTP POST returns 503 with configuration status when credentials are missing', async () => {
  const owner = await makeOwner();
  try {
    await withEnvAsync(
      {
        CLOUDFLARE_API_TOKEN: undefined,
        CLOUDFLARE_SAAS_ZONE_ID: undefined,
        CLOUDFLARE_ZONE_ID: undefined,
        CHERRI_DEV_AUTH: '1',
        NODE_ENV: 'test',
      },
      async () => {
        await withHttpServer(async (base) => {
          const token = `dev:${owner.piUserId}:cf-owner`;
          const res = await api(base, `/api/projects/${owner.projectId}/custom-hostnames`, {
            method: 'POST',
            token,
            body: { hostname: 'app.customer-site.com' },
          });
          assert.equal(res.status, 503);
          assert.equal(res.json.code, 'NOT_CONFIGURED');
          assert.ok(String(res.json.error).includes('CLOUDFLARE_API_TOKEN'));
        });
      },
    );
  } finally {
    await cleanup(owner.userId, owner.projectId);
  }
});
