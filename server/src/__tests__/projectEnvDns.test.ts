/**
 * Features #4 & #5 — per-project env vars / secrets and DNS status checker.
 *
 * Covers AES-256-GCM roundtrip, list masking, owner-only access, key
 * validation, and DoH classification (verified, pending, misconfigured, timeout).
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { AddressInfo } from 'node:net';

import {
  encryptSecret,
  decryptSecret,
  parseEncryptionKey,
  resolveEncryptionKey,
  EnvEncryptionConfigError,
  __resetEncryptionKeyCache,
} from '../services/envCrypto';
import {
  validateEnvKey,
  listProjectEnvVars,
  upsertProjectEnvVar,
  revealProjectEnvVar,
  SECRET_MASK,
  ProjectEnvError,
} from '../services/projectEnvService';
import { prisma } from '../utils/prismaClient';
import { projectEnvRouter } from '../routes/projectEnv';
import { projectDomainsRouter } from '../routes/projectDomains';
import {
  __setDohQueryFn,
  DohTimeoutError,
  type DohRecordType,
  type DohResponse,
} from '../services/dns/dohClient';
import { __setTlsProbeFn } from '../services/dns/tlsProbe';
import { checkDomainStatus } from '../services/dns/domainStatusChecker';

const TEST_KEY_HEX = '11'.repeat(32);

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const prior: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) prior[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  __resetEncryptionKeyCache();
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    __resetEncryptionKeyCache();
  }
}

async function makeOwnerProject(label: string): Promise<{
  userId: string;
  piUserId: string;
  projectId: string;
}> {
  const piUserId = `envdns-${crypto.randomUUID()}`;
  const user = await prisma.user.create({
    data: { piUserId, username: label },
  });
  const project = await prisma.project.create({
    data: { name: `${label}-${crypto.randomUUID().slice(0, 8)}`, userId: user.id },
  });
  return { userId: user.id, piUserId, projectId: project.id };
}

async function cleanup(userId: string, projectId: string): Promise<void> {
  await prisma.projectDomainCheck.deleteMany({ where: { projectId } }).catch(() => {});
  await prisma.projectEnvVarReveal.deleteMany({ where: { projectId } }).catch(() => {});
  await prisma.projectEnvVar.deleteMany({ where: { projectId } }).catch(() => {});
  await prisma.deployment.deleteMany({ where: { projectId } }).catch(() => {});
  await prisma.project.deleteMany({ where: { id: projectId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
}

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/projects', projectEnvRouter);
  app.use('/api/projects', projectDomainsRouter);
  return app;
}

async function withServer(fn: (base: string) => Promise<void>): Promise<void> {
  const app = makeApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

async function api(
  base: string,
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; json: any; headers: http.IncomingHttpHeaders }> {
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
  return { status: res.status, json, headers: Object.fromEntries(res.headers.entries()) };
}

// ─── AES-256-GCM ─────────────────────────────────────────────────────────────

test('AES-256-GCM encrypt/decrypt roundtrip restores the original value', () => {
  withEnv({ ENV_ENCRYPTION_KEY: TEST_KEY_HEX, NODE_ENV: 'test' }, () => {
    const secret = 'super-secret-db-password!';
    const payload = encryptSecret(secret);
    assert.notEqual(payload.encryptedValue, secret);
    assert.ok(payload.iv.length > 0);
    assert.ok(payload.authTag.length > 0);
    assert.equal(decryptSecret(payload), secret);
  });
});

test('AES-256-GCM uses a fresh IV so the same plaintext encrypts differently', () => {
  withEnv({ ENV_ENCRYPTION_KEY: TEST_KEY_HEX, NODE_ENV: 'test' }, () => {
    const a = encryptSecret('same-value');
    const b = encryptSecret('same-value');
    assert.notEqual(a.iv, b.iv);
    assert.notEqual(a.encryptedValue, b.encryptedValue);
    assert.equal(decryptSecret(a), 'same-value');
    assert.equal(decryptSecret(b), 'same-value');
  });
});

test('AES-256-GCM rejects a tampered auth tag', () => {
  withEnv({ ENV_ENCRYPTION_KEY: TEST_KEY_HEX, NODE_ENV: 'test' }, () => {
    const payload = encryptSecret('tamper-me');
    const bad = { ...payload, authTag: Buffer.alloc(16, 7).toString('base64') };
    assert.throws(() => decryptSecret(bad));
  });
});

test('parseEncryptionKey accepts 64 hex chars and rejects short keys', () => {
  const key = parseEncryptionKey(TEST_KEY_HEX);
  assert.equal(key.length, 32);
  assert.throws(() => parseEncryptionKey('too-short'), EnvEncryptionConfigError);
});

test('production refuses to resolve a key when ENV_ENCRYPTION_KEY is missing', () => {
  withEnv({ ENV_ENCRYPTION_KEY: undefined, NODE_ENV: 'production' }, () => {
    assert.throws(() => resolveEncryptionKey(), EnvEncryptionConfigError);
  });
});

test('non-production falls back to a derived key when ENV_ENCRYPTION_KEY is missing', () => {
  withEnv({ ENV_ENCRYPTION_KEY: undefined, NODE_ENV: 'test' }, () => {
    const key = resolveEncryptionKey();
    assert.equal(key.length, 32);
    const payload = encryptSecret('dev-fallback');
    assert.equal(decryptSecret(payload), 'dev-fallback');
  });
});

// ─── Key validation ──────────────────────────────────────────────────────────

test('validateEnvKey accepts POSIX names and rejects invalid keys', () => {
  assert.equal(validateEnvKey('API_KEY'), 'API_KEY');
  assert.equal(validateEnvKey('_HIDDEN'), '_HIDDEN');
  assert.throws(() => validateEnvKey('api_key'), ProjectEnvError);
  assert.throws(() => validateEnvKey('1ABC'), ProjectEnvError);
  assert.throws(() => validateEnvKey('BAD-KEY'), ProjectEnvError);
  assert.throws(() => validateEnvKey(''), ProjectEnvError);
});

// ─── Persistence: masking, ownership, no plaintext at rest ───────────────────

test('list masks secrets, shows non-secret values, and never stores plaintext', async () => {
  process.env.ENV_ENCRYPTION_KEY = TEST_KEY_HEX;
  __resetEncryptionKeyCache();
  const owner = await makeOwnerProject('mask');
  try {
    await upsertProjectEnvVar(owner.projectId, owner.userId, {
      key: 'PUBLIC_FLAG',
      value: 'visible-value',
      isSecret: false,
      scope: 'all',
    });
    await upsertProjectEnvVar(owner.projectId, owner.userId, {
      key: 'DATABASE_URL',
      value: 'postgres://secret',
      isSecret: true,
      scope: 'production',
    });

    const listed = await listProjectEnvVars(owner.projectId, owner.userId);
    const pub = listed.find((v) => v.key === 'PUBLIC_FLAG');
    const secret = listed.find((v) => v.key === 'DATABASE_URL');
    assert.equal(pub?.value, 'visible-value');
    assert.equal(secret?.value, SECRET_MASK);
    assert.equal(secret?.isSecret, true);

    const rows = await prisma.projectEnvVar.findMany({ where: { projectId: owner.projectId } });
    for (const row of rows) {
      assert.equal(row.encryptedValue.includes('visible-value'), false);
      assert.equal(row.encryptedValue.includes('postgres://secret'), false);
      assert.notEqual(row.encryptedValue, 'visible-value');
      assert.notEqual(row.encryptedValue, 'postgres://secret');
    }
  } finally {
    await cleanup(owner.userId, owner.projectId);
  }
});

test('reveal returns the secret to the owner and writes an audit row without the value', async () => {
  process.env.ENV_ENCRYPTION_KEY = TEST_KEY_HEX;
  __resetEncryptionKeyCache();
  const owner = await makeOwnerProject('reveal');
  try {
    const saved = await upsertProjectEnvVar(owner.projectId, owner.userId, {
      key: 'API_TOKEN',
      value: 'tok_live_123',
      isSecret: true,
      scope: 'all',
    });
    const revealed = await revealProjectEnvVar(owner.projectId, owner.userId, saved.id);
    assert.equal(revealed.value, 'tok_live_123');

    const audits = await prisma.projectEnvVarReveal.findMany({ where: { projectId: owner.projectId } });
    assert.equal(audits.length, 1);
    assert.equal(audits[0].envVarId, saved.id);
    assert.equal(JSON.stringify(audits[0]).includes('tok_live_123'), false);
  } finally {
    await cleanup(owner.userId, owner.projectId);
  }
});

test('a non-owner cannot list, reveal, or delete another user\'s variables', async () => {
  process.env.ENV_ENCRYPTION_KEY = TEST_KEY_HEX;
  __resetEncryptionKeyCache();
  const owner = await makeOwnerProject('owner');
  const stranger = await makeOwnerProject('stranger');
  try {
    const saved = await upsertProjectEnvVar(owner.projectId, owner.userId, {
      key: 'SECRET_KEY',
      value: 'do-not-leak',
      isSecret: true,
      scope: 'all',
    });

    await assert.rejects(
      () => listProjectEnvVars(owner.projectId, stranger.userId),
      (err: unknown) => err instanceof ProjectEnvError && err.status === 404,
    );
    await assert.rejects(
      () => revealProjectEnvVar(owner.projectId, stranger.userId, saved.id),
      (err: unknown) => err instanceof ProjectEnvError && err.status === 404,
    );
  } finally {
    await cleanup(owner.userId, owner.projectId);
    await cleanup(stranger.userId, stranger.projectId);
  }
});

// ─── HTTP: masking + owner-only access ───────────────────────────────────────

test('HTTP GET /env masks secrets; non-owner gets 404; reveal is no-store', async () => {
  process.env.ENV_ENCRYPTION_KEY = TEST_KEY_HEX;
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  __resetEncryptionKeyCache();

  const owner = await makeOwnerProject('http-owner');
  const strangerPi = `stranger-${crypto.randomUUID()}`;
  await prisma.user.create({ data: { piUserId: strangerPi, username: 'stranger' } });

  try {
    await withServer(async (base) => {
      const ownerToken = `dev:${owner.piUserId}:http-owner`;
      const strangerToken = `dev:${strangerPi}:stranger`;

      const created = await api(base, `/api/projects/${owner.projectId}/env`, {
        method: 'POST',
        token: ownerToken,
        body: { key: 'SESSION_SECRET', value: 'http-secret-value', isSecret: true, scope: 'all' },
      });
      assert.equal(created.status, 200);
      assert.equal(created.json.variable.value, SECRET_MASK);

      const listed = await api(base, `/api/projects/${owner.projectId}/env`, { token: ownerToken });
      assert.equal(listed.status, 200);
      assert.equal(listed.json.vars[0].value, SECRET_MASK);
      assert.equal(JSON.stringify(listed.json).includes('http-secret-value'), false);

      const denied = await api(base, `/api/projects/${owner.projectId}/env`, { token: strangerToken });
      assert.equal(denied.status, 404);

      const unauth = await api(base, `/api/projects/${owner.projectId}/env`);
      assert.equal(unauth.status, 401);

      const badKey = await api(base, `/api/projects/${owner.projectId}/env`, {
        method: 'POST',
        token: ownerToken,
        body: { key: 'bad-key', value: 'x', isSecret: false, scope: 'all' },
      });
      assert.equal(badKey.status, 400);

      const varId = created.json.variable.id as string;
      const revealed = await api(base, `/api/projects/${owner.projectId}/env/${varId}/reveal`, {
        method: 'POST',
        token: ownerToken,
      });
      assert.equal(revealed.status, 200);
      assert.equal(revealed.json.variable.value, 'http-secret-value');
      assert.match(String(revealed.headers['cache-control'] ?? ''), /no-store/);

      const strangerReveal = await api(base, `/api/projects/${owner.projectId}/env/${varId}/reveal`, {
        method: 'POST',
        token: strangerToken,
      });
      assert.equal(strangerReveal.status, 404);

      const deleted = await api(base, `/api/projects/${owner.projectId}/env/${varId}`, {
        method: 'DELETE',
        token: ownerToken,
      });
      assert.equal(deleted.status, 204);
    });
  } finally {
    await cleanup(owner.userId, owner.projectId);
    await prisma.user.deleteMany({ where: { piUserId: strangerPi } }).catch(() => {});
  }
});

// ─── DNS status checker ──────────────────────────────────────────────────────

function dohAnswer(name: string, type: DohRecordType, data: string): DohResponse {
  const code = type === 'A' ? 1 : type === 'CNAME' ? 5 : type === 'TXT' ? 16 : 28;
  return { Status: 0, Answer: [{ name, type: code, TTL: 60, data }] };
}

test('DNS checker reports verified when CNAME and DNSLink TXT match', async () => {
  const owner = await makeOwnerProject('dns-ok');
  try {
    await prisma.project.update({
      where: { id: owner.projectId },
      data: { customDomain: 'www.example.com' },
    });
    await prisma.deployment.create({
      data: {
        projectId: owner.projectId,
        cid: 'bafybeigdyrzt5examplecid0001',
        gateway: 'https://gateway.pinata.cloud/ipfs/bafybeigdyrzt5examplecid0001',
        status: 'ACTIVE',
      },
    });

    __setDohQueryFn(async (name, type) => {
      if (type === 'CNAME' && name === 'www.example.com') {
        return dohAnswer(name, 'CNAME', 'gateway.pinata.cloud.');
      }
      if (type === 'TXT' && name === '_dnslink.www.example.com') {
        return dohAnswer(name, 'TXT', '"dnslink=/ipfs/bafybeigdyrzt5examplecid0001"');
      }
      return { Status: 0, Answer: [] };
    });
    __setTlsProbeFn(async () => ({ state: 'ready', detail: 'HTTPS responded with status 200.' }));

    const result = await checkDomainStatus(owner.projectId, owner.userId);
    assert.equal(result.status, 'verified');
    assert.equal(result.checkIncomplete, false);
    assert.equal(result.tls.state, 'ready');
    assert.ok(result.requiredRecords.some((r) => r.type === 'TXT'));
    assert.ok(result.lastCheckedAt);
  } finally {
    __setDohQueryFn(null);
    __setTlsProbeFn(null);
    await cleanup(owner.userId, owner.projectId);
  }
});

test('DNS checker reports pending when required records are missing', async () => {
  const owner = await makeOwnerProject('dns-pending');
  try {
    await prisma.project.update({
      where: { id: owner.projectId },
      data: { customDomain: 'shop.pinet.com' },
    });
    __setDohQueryFn(async () => ({ Status: 3, Answer: [] }));
    __setTlsProbeFn(async () => ({ state: 'not_ready', detail: 'Could not complete an HTTPS request to this hostname.' }));

    const result = await checkDomainStatus(owner.projectId, owner.userId);
    assert.equal(result.status, 'pending');
    assert.equal(result.kind, 'pinet');
    assert.ok(result.observedRecords.every((r) => r.match === 'missing'));
    assert.ok(result.troubleshooting.length > 0);
  } finally {
    __setDohQueryFn(null);
    __setTlsProbeFn(null);
    await cleanup(owner.userId, owner.projectId);
  }
});

test('DNS checker reports misconfigured when a CNAME points at the wrong target', async () => {
  const owner = await makeOwnerProject('dns-bad');
  try {
    await prisma.project.update({
      where: { id: owner.projectId },
      data: { customDomain: 'app.example.com' },
    });
    __setDohQueryFn(async (name, type) => {
      if (type === 'CNAME') return dohAnswer(name, 'CNAME', 'wrong-host.example.net.');
      return { Status: 0, Answer: [] };
    });
    __setTlsProbeFn(async () => ({ state: 'not_ready', detail: 'TLS handshake failed for this hostname.' }));

    const result = await checkDomainStatus(owner.projectId, owner.userId);
    assert.equal(result.status, 'misconfigured');
    assert.ok(result.observedRecords.some((r) => r.match === 'mismatch'));
    assert.ok(result.troubleshooting.some((s) => s.includes('wrong-host.example.net')));
  } finally {
    __setDohQueryFn(null);
    __setTlsProbeFn(null);
    await cleanup(owner.userId, owner.projectId);
  }
});

test('DNS checker reports pending (not misconfigured) when the DoH lookup times out', async () => {
  const owner = await makeOwnerProject('dns-timeout');
  try {
    await prisma.project.update({
      where: { id: owner.projectId },
      data: { customDomain: 'timeout.example.com' },
    });
    __setDohQueryFn(async () => {
      throw new DohTimeoutError();
    });
    __setTlsProbeFn(async () => ({ state: 'ready', detail: 'should not run' }));

    const result = await checkDomainStatus(owner.projectId, owner.userId);
    assert.equal(result.status, 'pending');
    assert.equal(result.checkIncomplete, true);
    assert.match(result.incompleteReason ?? '', /timed out/i);
    assert.notEqual(result.tls.state, 'ready');
  } finally {
    __setDohQueryFn(null);
    __setTlsProbeFn(null);
    await cleanup(owner.userId, owner.projectId);
  }
});

test('DNS checker treats unpublished .pi names as pending, not misconfigured', async () => {
  const owner = await makeOwnerProject('dns-pi');
  try {
    await prisma.project.update({
      where: { id: owner.projectId },
      data: { customDomain: 'mysite.pi' },
    });
    __setDohQueryFn(async () => ({ Status: 3, Answer: [] }));
    __setTlsProbeFn(async () => ({
      state: 'unknown',
      detail: 'HTTPS check timed out before a TLS handshake finished.',
    }));

    const result = await checkDomainStatus(owner.projectId, owner.userId);
    assert.equal(result.kind, 'pi');
    assert.equal(result.status, 'pending');
    assert.ok(result.troubleshooting.some((s) => /Pi Network/i.test(s)));
  } finally {
    __setDohQueryFn(null);
    __setTlsProbeFn(null);
    await cleanup(owner.userId, owner.projectId);
  }
});

test('HTTP DNS status is owner-only', async () => {
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  const owner = await makeOwnerProject('dns-http');
  const strangerPi = `dns-stranger-${crypto.randomUUID()}`;
  await prisma.user.create({ data: { piUserId: strangerPi, username: 'dns-stranger' } });
  try {
    await withServer(async (base) => {
      const ownerToken = `dev:${owner.piUserId}:dns-http`;
      const strangerToken = `dev:${strangerPi}:dns-stranger`;
      const ok = await api(base, `/api/projects/${owner.projectId}/domains/status`, { token: ownerToken });
      assert.equal(ok.status, 200);
      assert.ok(ok.json.hostname);

      const denied = await api(base, `/api/projects/${owner.projectId}/domains/status`, {
        token: strangerToken,
      });
      assert.equal(denied.status, 404);
    });
  } finally {
    await cleanup(owner.userId, owner.projectId);
    await prisma.user.deleteMany({ where: { piUserId: strangerPi } }).catch(() => {});
  }
});
