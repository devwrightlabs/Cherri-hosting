/**
 * Persistent subdomain storage and routing.
 *
 * Covers claim / collision / ownership against Postgres, and that publishing
 * does not record success when Cloudflare credentials are absent or the API
 * rejects the write.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { prisma } from '../utils/prismaClient';
import { createObjectStore } from '../services/hosting/r2ObjectStore';
import { hostIndexKey, slugIndexKey } from '../services/hosting/r2Keys';
import { SubdomainError } from '../services/subdomain/errors';
import {
  checkSlugAvailability,
  claimSubdomain,
  getSubdomainForProject,
  releaseSubdomain,
} from '../services/subdomain/subdomainService';
import {
  getProjectRouting,
  publishBinding,
  saveBinding,
  verifyBinding,
} from '../services/domain/routingService';
import { CloudflareDomainProvider } from '../services/domain/CloudflareDomainProvider';
import type { FetchLike } from '../services/domain/dnslinkVerify';
import { dnslinkForCid } from '../services/domain/hostnames';

const CID = 'QmPersistCid1234';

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

async function makeUser(label: string): Promise<{ userId: string; projectId: string }> {
  const user = await prisma.user.create({
    data: { piUserId: `sub-${crypto.randomUUID()}`, username: label },
  });
  const project = await prisma.project.create({
    data: { name: `${label} shop`, userId: user.id },
  });
  return { userId: user.id, projectId: project.id };
}

async function cleanup(userId: string, projectId: string): Promise<void> {
  await prisma.domainRoute.deleteMany({ where: { projectId } }).catch(() => undefined);
  await prisma.hostedSubdomain.deleteMany({ where: { projectId } }).catch(() => undefined);
  await prisma.deployment.deleteMany({ where: { projectId } }).catch(() => undefined);
  await prisma.project.deleteMany({ where: { id: projectId } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: userId } }).catch(() => undefined);
}

function slug(): string {
  return `s${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

test('claim persists a unique slug and the PiNet hostname', async () => {
  const a = await makeUser('owner-a');
  const name = slug();
  try {
    const first = await claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: name });
    assert.equal(first.created, true);
    assert.equal(first.subdomain.slug, name);
    assert.equal(first.subdomain.hostname, `${name}.pinet.com`);
    assert.equal(first.subdomain.url, `https://${name}.pinet.com`);

    const again = await claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: name });
    assert.equal(again.created, false);
    assert.equal(again.subdomain.slug, name);

    const stored = await prisma.hostedSubdomain.findUnique({ where: { slug: name } });
    assert.equal(stored?.projectId, a.projectId);
    assert.equal(stored?.userId, a.userId);
    const route = await prisma.domainRoute.findUnique({ where: { hostname: `${name}.pinet.com` } });
    assert.equal(route?.kind, 'PINET');
    assert.equal(route?.projectId, a.projectId);
    assert.equal(route?.dnsProvider, 'NONE');
    const store = createObjectStore();
    const slugIndex = await store.get(slugIndexKey(name));
    assert.ok(slugIndex);
    assert.equal(JSON.parse(slugIndex.body.toString('utf8')).projectId, a.projectId);
    const hostIndex = await store.get(hostIndexKey(`${name}.pinet.com`));
    assert.ok(hostIndex);
    assert.equal(JSON.parse(hostIndex.body.toString('utf8')).projectId, a.projectId);
    assert.equal(route?.verificationStatus, 'UNCHECKED');
  } finally {
    await cleanup(a.userId, a.projectId);
  }
});

test('a second user cannot take or read a reserved slug', async () => {
  const a = await makeUser('owner-a');
  const b = await makeUser('owner-b');
  const name = slug();
  try {
    await claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: name });

    await assert.rejects(
      () => getSubdomainForProject(a.projectId, b.userId),
      (err: unknown) => err instanceof SubdomainError && (err as SubdomainError).code === 'NOT_FOUND',
    );
    await assert.rejects(
      () => claimSubdomain({ userId: b.userId, projectId: a.projectId, slug: name }),
      (err: unknown) => err instanceof SubdomainError && (err as SubdomainError).code === 'NOT_FOUND',
    );
    await assert.rejects(
      () => claimSubdomain({ userId: b.userId, projectId: b.projectId, slug: name }),
      (err: unknown) => err instanceof SubdomainError && (err as SubdomainError).code === 'TAKEN',
    );

    const still = await getSubdomainForProject(a.projectId, a.userId);
    assert.equal(still.slug, name);
    const availability = await checkSlugAvailability(name);
    assert.equal(availability.available, false);
    assert.equal(availability.alternatives.includes(name), false);
  } finally {
    await cleanup(a.userId, a.projectId);
    await cleanup(b.userId, b.projectId);
  }
});

test('reserved and malformed slugs are rejected and a rename collision keeps the old slug', async () => {
  const a = await makeUser('owner-a');
  const b = await makeUser('owner-b');
  const first = slug();
  const second = slug();
  try {
    await assert.rejects(
      () => claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: 'admin' }),
      (err: unknown) => err instanceof SubdomainError && (err as SubdomainError).code === 'RESERVED',
    );
    await assert.rejects(
      () => claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: 'ab--cd' }),
      (err: unknown) => err instanceof SubdomainError && (err as SubdomainError).code === 'INVALID',
    );
    await assert.rejects(
      () => claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: 'no' }),
      (err: unknown) => err instanceof SubdomainError && (err as SubdomainError).code === 'INVALID',
    );

    await claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: first });
    await claimSubdomain({ userId: b.userId, projectId: b.projectId, slug: second });
    await assert.rejects(
      () => claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: second }),
      (err: unknown) => err instanceof SubdomainError && (err as SubdomainError).code === 'TAKEN',
    );
    const kept = await prisma.hostedSubdomain.findUnique({ where: { projectId: a.projectId } });
    assert.equal(kept?.slug, first);
    const oldRoute = await prisma.domainRoute.findUnique({ where: { hostname: `${first}.pinet.com` } });
    assert.equal(oldRoute?.projectId, a.projectId);
  } finally {
    await cleanup(a.userId, a.projectId);
    await cleanup(b.userId, b.projectId);
  }
});

test('release frees the slug for someone else', async () => {
  const a = await makeUser('owner-a');
  const b = await makeUser('owner-b');
  const name = slug();
  try {
    await claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: name });
    await releaseSubdomain(a.projectId, a.userId);
    assert.equal((await checkSlugAvailability(name)).available, true);
    assert.equal(await createObjectStore().get(slugIndexKey(name)), null);
    assert.equal(await createObjectStore().get(hostIndexKey(`${name}.pinet.com`)), null);
    const claimed = await claimSubdomain({ userId: b.userId, projectId: b.projectId, slug: name });
    assert.equal(claimed.subdomain.projectId, b.projectId);
    await assert.rejects(
      () => releaseSubdomain(b.projectId, a.userId),
      (err: unknown) => err instanceof SubdomainError,
    );
  } finally {
    await cleanup(a.userId, a.projectId);
    await cleanup(b.userId, b.projectId);
  }
});

test('saving a .pi name does not mark it verified or published', async () => {
  const a = await makeUser('owner-a');
  const b = await makeUser('owner-b');
  const host = `${slug()}.pi`;
  try {
    await prisma.deployment.create({
      data: {
        projectId: a.projectId,
        cid: CID,
        gateway: `https://gw/ipfs/${CID}`,
        status: 'ACTIVE',
        size: 10n,
      },
    });
    const binding = await saveBinding({ projectId: a.projectId, userId: a.userId, hostname: host });
    assert.equal(binding.kind, 'PI');
    assert.equal(binding.dnslink, dnslinkForCid(CID));
    assert.equal(binding.verificationStatus, 'UNCHECKED');
    assert.equal(binding.dnsPublished, false);
    const project = await prisma.project.findUnique({ where: { id: a.projectId } });
    assert.equal(project?.customDomain, host);

    await assert.rejects(
      () => saveBinding({ projectId: b.projectId, userId: b.userId, hostname: host }),
      (err: unknown) => err instanceof SubdomainError && (err as SubdomainError).code === 'TAKEN',
    );
    await assert.rejects(
      () => verifyBinding(binding.id, b.userId),
      (err: unknown) => err instanceof SubdomainError && (err as SubdomainError).code === 'NOT_FOUND',
    );
  } finally {
    await prisma.domainRoute.deleteMany({ where: { hostname: host } }).catch(() => undefined);
    await cleanup(a.userId, a.projectId);
    await cleanup(b.userId, b.projectId);
  }
});

test('verify records a live DNSLink result and publish refuses when Cloudflare is unset', async () => {
  const a = await makeUser('owner-a');
  const name = slug();
  try {
    await prisma.deployment.create({
      data: {
        projectId: a.projectId,
        cid: CID,
        gateway: `https://gw/ipfs/${CID}`,
        status: 'ACTIVE',
        size: 4n,
      },
    });
    await claimSubdomain({ userId: a.userId, projectId: a.projectId, slug: name });
    const routing = await getProjectRouting(a.projectId, a.userId);
    assert.equal(routing.subdomain?.hostname, `${name}.pinet.com`);
    assert.equal(routing.dnslink, dnslinkForCid(CID));
    const pinet = routing.bindings.find((b) => b.kind === 'PINET');
    assert.ok(pinet);

    const fetchImpl: FetchLike = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const q = new URL(url).searchParams.get('name');
      if (q === `_dnslink.${name}.pinet.com`) {
        return new Response(JSON.stringify({
          Status: 0,
          Answer: [{ type: 16, data: `"${dnslinkForCid(CID)}"` }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ Status: 3 }), { status: 200 });
    };
    const verified = await verifyBinding(pinet!.id, a.userId, fetchImpl);
    assert.equal(verified.verificationStatus, 'VERIFIED');
    assert.equal(verified.dnsPublished, false);

    await withEnv(
      { CLOUDFLARE_API_TOKEN: undefined, CLOUDFLARE_ZONE_ID: undefined, CLOUDFLARE_ZONE_NAME: undefined },
      async () => {
        const outcome = await publishBinding(pinet!.id, a.userId);
        assert.equal(outcome.published, false);
        assert.equal(outcome.httpStatus, 503);
        assert.ok(outcome.missing?.includes('CLOUDFLARE_API_TOKEN'));
        assert.ok(outcome.missing?.includes('CLOUDFLARE_ZONE_ID'));
        assert.match(outcome.reason ?? '', /No DNS records were changed/);
      },
    );
    const row = await prisma.domainRoute.findUnique({ where: { id: pinet!.id } });
    assert.equal(row?.dnsProvider, 'NONE');
    assert.equal(row?.dnsRecordId, null);
    assert.equal(row?.verificationStatus, 'VERIFIED');
  } finally {
    await cleanup(a.userId, a.projectId);
  }
});

test('a rejected Cloudflare write does not mark the route published', async () => {
  const a = await makeUser('owner-a');
  const host = `${slug()}.example.com`;
  try {
    await prisma.deployment.create({
      data: {
        projectId: a.projectId,
        cid: CID,
        gateway: `https://gw/ipfs/${CID}`,
        status: 'ACTIVE',
        size: 4n,
      },
    });
    const binding = await saveBinding({
      projectId: a.projectId,
      userId: a.userId,
      hostname: `https://${host}/path`,
    });
    assert.equal(binding.hostname, host);

    const fetchImpl: FetchLike = async () => new Response(JSON.stringify({
      success: false,
      errors: [{ message: 'Authentication error' }],
    }), { status: 403 });
    const provider = new CloudflareDomainProvider(fetchImpl);
    await withEnv({
      CLOUDFLARE_API_TOKEN: 'cf-test-token-not-real',
      CLOUDFLARE_ZONE_ID: '023e105f4ecef8ad9ca31a8372d0c353',
      CLOUDFLARE_ZONE_NAME: 'example.com',
    }, async () => {
      const outcome = await publishBinding(binding.id, a.userId, provider);
      assert.equal(outcome.published, false);
      assert.equal(outcome.httpStatus, 502);
      assert.match(outcome.reason ?? '', /Authentication error/);
    });
    const row = await prisma.domainRoute.findUnique({ where: { id: binding.id } });
    assert.equal(row?.dnsProvider, 'NONE');
    assert.equal(row?.dnsRecordId, null);
  } finally {
    await cleanup(a.userId, a.projectId);
  }
});

test('a successful mocked Cloudflare write records the provider record id', async () => {
  const a = await makeUser('owner-a');
  const label = slug();
  const host = `${label}.example.com`;
  try {
    await prisma.deployment.create({
      data: {
        projectId: a.projectId,
        cid: CID,
        gateway: `https://gw/ipfs/${CID}`,
        status: 'ACTIVE',
        size: 4n,
      },
    });
    const binding = await saveBinding({ projectId: a.projectId, userId: a.userId, hostname: host });
    let sawBearer = false;
    const fetchImpl: FetchLike = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const auth = new Headers(init?.headers).get('authorization');
      if (auth === 'Bearer cf-test-token-not-real') sawBearer = true;
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify({ success: true, errors: [], result: [] }), { status: 200 });
      }
      assert.match(url, /^https:\/\/api\.cloudflare\.com\/client\/v4\/zones\/023e105f4ecef8ad9ca31a8372d0c353\/dns_records$/);
      return new Response(JSON.stringify({
        success: true,
        errors: [],
        result: {
          id: 'rec_saved',
          type: 'TXT',
          name: `_dnslink.${host}`,
          content: dnslinkForCid(CID),
          ttl: 300,
        },
      }), { status: 200 });
    };
    const provider = new CloudflareDomainProvider(fetchImpl);
    await withEnv({
      CLOUDFLARE_API_TOKEN: 'cf-test-token-not-real',
      CLOUDFLARE_ZONE_ID: '023e105f4ecef8ad9ca31a8372d0c353',
      CLOUDFLARE_ZONE_NAME: 'example.com',
    }, async () => {
      const outcome = await publishBinding(binding.id, a.userId, provider);
      assert.equal(outcome.published, true);
      assert.equal(outcome.recordId, 'rec_saved');
      assert.equal(outcome.httpStatus, 200);
    });
    assert.equal(sawBearer, true);
    const row = await prisma.domainRoute.findUnique({ where: { id: binding.id } });
    assert.equal(row?.dnsProvider, 'CLOUDFLARE');
    assert.equal(row?.dnsRecordId, 'rec_saved');
    assert.equal(row?.verificationStatus, 'UNCHECKED');
  } finally {
    await cleanup(a.userId, a.projectId);
  }
});
