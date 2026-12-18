/**
 * Cloudflare DNS provider — mocked HTTP only. No live API calls.
 *
 * Proves:
 *   - requests use Authorization: Bearer <CLOUDFLARE_API_TOKEN> against the
 *     zone-scoped Cloudflare API v4 URL
 *   - missing CLOUDFLARE_API_TOKEN / CLOUDFLARE_ZONE_ID throws
 *     DomainProviderNotConfiguredError and never calls fetch
 *   - success:false and HTTP errors are failures, not a written record
 *   - upsert creates, then patches an existing TXT
 *   - DNSLink publish sends dnslink=/ipfs/<cid>
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { DomainProviderNotConfiguredError } from '../services/domain/DomainProvider';
import {
  CloudflareApiError,
  CloudflareDomainProvider,
  DomainOutsideZoneError,
} from '../services/domain/CloudflareDomainProvider';
import type { FetchLike } from '../services/domain/dnslinkVerify';

const TOKEN = 'cf-test-token-not-real';
const ZONE = '023e105f4ecef8ad9ca31a8372d0c353';
const ZONE_NAME = 'example.com';
const CID = 'QmTestCid123456';

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prior: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) prior[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return fn().finally(() => {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

function configuredEnv(): Record<string, string> {
  return {
    CLOUDFLARE_API_TOKEN: TOKEN,
    CLOUDFLARE_ZONE_ID: ZONE,
    CLOUDFLARE_ZONE_NAME: ZONE_NAME,
  };
}

interface Call {
  url: string;
  method: string;
  authorization: string | null;
  body: unknown;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockFetch(handler: (call: Call) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>): {
  fetchImpl: FetchLike;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    const call: Call = {
      url,
      method: init?.method ?? 'GET',
      authorization: headers.get('authorization'),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const result = await handler(call);
    return jsonResponse(result.status, result.body);
  };
  return { fetchImpl, calls };
}

function ok<T>(result: T) {
  return { status: 200, body: { success: true, errors: [], result } };
}

test('Cloudflare provider does not call fetch when credentials are missing', async () => {
  const { fetchImpl, calls } = mockFetch(() => ok({}));
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(
    { CLOUDFLARE_API_TOKEN: undefined, CLOUDFLARE_ZONE_ID: undefined, CLOUDFLARE_ZONE_NAME: undefined },
    async () => {
      await assert.rejects(
        () => provider.mapToCid('app.example.com', CID),
        (err: unknown) => {
          assert.ok(err instanceof DomainProviderNotConfiguredError);
          assert.equal((err as DomainProviderNotConfiguredError).provider, 'cloudflare');
          assert.match(err.message, /CLOUDFLARE_API_TOKEN/);
          assert.match(err.message, /CLOUDFLARE_ZONE_ID/);
          return true;
        },
      );
      await assert.rejects(
        () => provider.listRecords('app.example.com'),
        (err: unknown) => err instanceof DomainProviderNotConfiguredError,
      );
    },
  );
  assert.equal(calls.length, 0);
});

test('whitespace-only Cloudflare credentials are treated as unset', async () => {
  const { fetchImpl, calls } = mockFetch(() => ok({}));
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(
    { CLOUDFLARE_API_TOKEN: '   ', CLOUDFLARE_ZONE_ID: '  ', CLOUDFLARE_ZONE_NAME: undefined },
    async () => {
      await assert.rejects(
        () => provider.sslStatus('app.example.com'),
        (err: unknown) => err instanceof DomainProviderNotConfiguredError,
      );
    },
  );
  assert.equal(calls.length, 0);
});

test('DNS writes send a bearer token to the zone DNS endpoint and publish DNSLink', async () => {
  const { fetchImpl, calls } = mockFetch((call) => {
    if (call.method === 'GET') return ok([]);
    return ok({
      id: 'rec_txt_1',
      type: 'TXT',
      name: `_dnslink.app.${ZONE_NAME}`,
      content: `dnslink=/ipfs/${CID}`,
      ttl: 300,
    });
  });
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(configuredEnv(), async () => {
    const mapping = await provider.mapToCid(`app.${ZONE_NAME}`, CID);
    assert.equal(mapping.dnslink, `dnslink=/ipfs/${CID}`);
    assert.equal(mapping.domain, `app.${ZONE_NAME}`);
  });

  assert.ok(calls.length >= 2);
  for (const call of calls) {
    assert.equal(call.authorization, `Bearer ${TOKEN}`);
    assert.ok(call.url.startsWith(`https://api.cloudflare.com/client/v4/zones/${ZONE}/`));
    assert.equal(call.url.includes(TOKEN), false);
  }
  const post = calls.find((c) => c.method === 'POST');
  assert.ok(post, 'expected a create call');
  assert.equal(post!.url, `https://api.cloudflare.com/client/v4/zones/${ZONE}/dns_records`);
  const body = post!.body as { type: string; name: string; content: string; ttl: number };
  assert.equal(body.type, 'TXT');
  assert.equal(body.name, `_dnslink.app.${ZONE_NAME}`);
  assert.equal(body.content, `dnslink=/ipfs/${CID}`);
  assert.equal(body.ttl, 300);
});

test('upsert patches an existing record instead of creating a second one', async () => {
  const { fetchImpl, calls } = mockFetch((call) => {
    if (call.method === 'GET') {
      return ok([{
        id: 'rec_existing',
        type: 'TXT',
        name: `_dnslink.app.${ZONE_NAME}`,
        content: 'dnslink=/ipfs/OldCidValue1',
        ttl: 300,
      }]);
    }
    return ok({
      id: 'rec_existing',
      type: 'TXT',
      name: `_dnslink.app.${ZONE_NAME}`,
      content: `dnslink=/ipfs/${CID}`,
      ttl: 300,
    });
  });
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(configuredEnv(), async () => {
    const published = await provider.publishDnslink(`app.${ZONE_NAME}`, CID);
    assert.equal(published.id, 'rec_existing');
  });
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.ok(patch);
  assert.match(patch!.url, /\/dns_records\/rec_existing$/);
  assert.equal(calls.some((c) => c.method === 'POST'), false);
});

test('Cloudflare success:false is an error even when HTTP status is 200', async () => {
  const { fetchImpl } = mockFetch((call) => {
    if (call.method === 'GET') return ok([]);
    return {
      status: 200,
      body: { success: false, errors: [{ message: 'record rejected' }], result: { id: 'nope' } },
    };
  });
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(configuredEnv(), async () => {
    await assert.rejects(
      () => provider.publishDnslink(`app.${ZONE_NAME}`, CID),
      (err: unknown) => {
        assert.ok(err instanceof CloudflareApiError);
        assert.match(err.message, /record rejected/);
        return true;
      },
    );
  });
});

test('HTTP 401 from Cloudflare is an error and does not look like a published record', async () => {
  const { fetchImpl } = mockFetch(() => ({
    status: 401,
    body: { success: false, errors: [{ message: 'Invalid API Token' }] },
  }));
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(configuredEnv(), async () => {
    await assert.rejects(
      () => provider.listRecords(`app.${ZONE_NAME}`),
      (err: unknown) => err instanceof CloudflareApiError && (err as CloudflareApiError).status === 401,
    );
  });
});

test('hostnames outside the configured zone are refused before a DNS write', async () => {
  const { fetchImpl, calls } = mockFetch(() => ok([]));
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(configuredEnv(), async () => {
    await assert.rejects(
      () => provider.mapToCid('my-app.pinet.com', CID),
      (err: unknown) => err instanceof DomainOutsideZoneError,
    );
  });
  assert.equal(calls.length, 0);
});

test('delete of a missing record succeeds without a delete call', async () => {
  const { fetchImpl, calls } = mockFetch(() => ok([]));
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(configuredEnv(), async () => {
    await provider.deleteRecord(`app.${ZONE_NAME}`, {
      type: 'TXT',
      name: '_dnslink',
      content: `dnslink=/ipfs/${CID}`,
    });
  });
  assert.equal(calls.some((c) => c.method === 'DELETE'), false);
});

test('sslStatus reports ACTIVE only from a Cloudflare active certificate pack', async () => {
  const { fetchImpl } = mockFetch(() => ok([
    { status: 'active', certificates: [{ expires_on: '2099-01-01T00:00:00.000Z' }] },
  ]));
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(configuredEnv(), async () => {
    const status = await provider.sslStatus(`app.${ZONE_NAME}`);
    assert.equal(status.state, 'ACTIVE');
    assert.equal(status.expiresAt, '2099-01-01T00:00:00.000Z');
  });
});

test('an invalid CID never reaches Cloudflare', async () => {
  const { fetchImpl, calls } = mockFetch(() => ok([]));
  const provider = new CloudflareDomainProvider(fetchImpl);
  await withEnv(configuredEnv(), async () => {
    await assert.rejects(() => provider.mapToCid(`app.${ZONE_NAME}`, 'not a cid'));
  });
  assert.equal(calls.length, 0);
});
