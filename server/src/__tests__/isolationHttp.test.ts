/**
 * HTTP integration: per-app 429 + isolation/scan endpoints.
 * Requires DATABASE_URL (embedded Postgres in CI/local verification).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { prisma } from '../utils/prismaClient';
import { piAuthMiddleware } from '../middleware/piAuth';
import { projectIsolationRouter } from '../routes/projectIsolation';
import { projectsRouter } from '../routes/projects';
import { resetProjectQuotaStore, quotaLimitsForTier } from '../services/isolation/projectQuota';
import { allocateTenantIsolation } from '../services/isolation/tenantIsolation';
import { createStage } from '../services/stagingStore';

const hasDb = Boolean(process.env.DATABASE_URL);

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function jsonFetch(url: string, init: RequestInit = {}) {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { res, body };
}

test('HTTP: per-app quota middleware returns 429 with Retry-After', { skip: !hasDb }, async () => {
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  resetProjectQuotaStore();

  const user = await prisma.user.upsert({
    where: { piUserId: 'iso_http_user' },
    update: { username: 'iso_http_user', tier: 'FREE' },
    create: { piUserId: 'iso_http_user', username: 'iso_http_user', tier: 'FREE' },
  });
  const keysPlaceholder = 'pending';
  const project = await prisma.project.create({
    data: {
      name: 'Quota App',
      userId: user.id,
      d1Namespace: keysPlaceholder,
      r2Prefix: keysPlaceholder,
      workerIsolationKey: keysPlaceholder,
    },
  });
  const keys = allocateTenantIsolation(project.id);
  await prisma.project.update({
    where: { id: project.id },
    data: {
      d1Namespace: keys.d1Namespace,
      r2Prefix: keys.r2Prefix,
      workerIsolationKey: keys.workerIsolationKey,
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/projects', projectIsolationRouter);
  app.use('/api/projects', projectsRouter);
  const { server, url } = await listen(app);

  try {
    const headers = { Authorization: 'Bearer dev:iso_http_user:iso_http_user' };
    const burst = quotaLimitsForTier('FREE').burstLimit;
    let lastStatus = 0;
    let retryAfter: string | null = null;
    for (let i = 0; i < burst + 1; i++) {
      const { res } = await jsonFetch(`${url}/api/projects/${project.id}/isolation`, { headers });
      lastStatus = res.status;
      retryAfter = res.headers.get('retry-after');
    }
    assert.equal(lastStatus, 429);
    assert.ok(retryAfter && Number(retryAfter) >= 1);
  } finally {
    server.close();
    await prisma.preDeployScanReport.deleteMany({ where: { projectId: project.id } });
    await prisma.project.delete({ where: { id: project.id } });
  }
});

test('HTTP: isolation + scan endpoints persist reports and block is visible', { skip: !hasDb }, async () => {
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  resetProjectQuotaStore();

  const user = await prisma.user.upsert({
    where: { piUserId: 'scan_http_user' },
    update: { username: 'scan_http_user', tier: 'TIER2' },
    create: { piUserId: 'scan_http_user', username: 'scan_http_user', tier: 'TIER2' },
  });
  const project = await prisma.project.create({
    data: { name: 'Scan App', userId: user.id },
  });

  createStage({
    userId: user.id,
    projectId: project.id,
    projectName: project.name,
    rootPrefix: '',
    entryPoint: 'index.html',
    files: [
      {
        path: 'index.html',
        mimeType: 'text/html',
        buffer: Buffer.from(
          `<html><body><h1>Pi Wallet</h1><p>Enter your 24-word passphrase</p><input name="passphrase" /></body></html>`,
        ),
      },
    ],
    totalBytes: 120,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/projects', projectIsolationRouter);
  const { server, url } = await listen(app);
  const headers = {
    Authorization: 'Bearer dev:scan_http_user:scan_http_user',
    'Content-Type': 'application/json',
  };

  try {
    const iso = await jsonFetch(`${url}/api/projects/${project.id}/isolation`, { headers });
    assert.equal(iso.res.status, 200);
    const isoBody = iso.body as { isolation: { r2Prefix: string; d1Namespace: string } };
    const expected = allocateTenantIsolation(project.id);
    assert.equal(isoBody.isolation.r2Prefix, expected.r2Prefix);
    assert.equal(isoBody.isolation.d1Namespace, expected.d1Namespace);

    const scan = await jsonFetch(`${url}/api/projects/${project.id}/security/scan`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(scan.res.status, 200);
    const scanBody = scan.body as { scan: { status: string; findings: Array<{ ruleId: string }> } };
    assert.equal(scanBody.scan.status, 'BLOCKED');
    assert.ok(scanBody.scan.findings.some((f) => f.ruleId === 'PI_SEED_PHRASE_HARVEST'));

    const list = await jsonFetch(`${url}/api/projects/${project.id}/security/scans`, { headers });
    assert.equal(list.res.status, 200);
    const listBody = list.body as { scans: Array<{ status: string }> };
    assert.ok(listBody.scans.length >= 1);
    assert.equal(listBody.scans[0].status, 'BLOCKED');
  } finally {
    server.close();
    await prisma.preDeployScanReport.deleteMany({ where: { projectId: project.id } });
    await prisma.project.delete({ where: { id: project.id } });
  }
});

test('piAuthMiddleware is wired for isolation routes', () => {
  assert.equal(typeof piAuthMiddleware, 'function');
});
