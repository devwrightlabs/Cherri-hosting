/**
 * HTTP integration: store a validation key, serve it as text/plain, expose
 * PiNet metadata, and emit Pi Browser CSP without X-Frame-Options.
 *
 * Requires DATABASE_URL. Skips honestly when the database is absent.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { prisma } from '../utils/prismaClient';
import { piPortalRouter } from '../routes/piPortal';
import { hostedSitesRouter } from '../routes/hostedSites';
import { hostingTiersRouter } from '../routes/hostingTiers';
import { piBrowserHeadersMiddleware } from '../middleware/piBrowserHeaders';

const KEY = 'abcdefghijklmnopqrstuvwxyz012345';

async function dbAvailable(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

async function withServer(fn: (base: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(piBrowserHeadersMiddleware);
  app.use('/api/projects', piPortalRouter);
  app.use('/api/hosting', hostingTiersRouter);
  app.use('/hosted', hostedSitesRouter);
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

test('hosted validation-key, PiNet manifest, CSP, and project key API', async (t) => {
  if (!(await dbAvailable())) {
    t.skip('DATABASE_URL is not available');
    return;
  }

  const priorDevAuth = process.env.CHERRI_DEV_AUTH;
  const priorNodeEnv = process.env.NODE_ENV;
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';

  const user = await prisma.user.upsert({
    where: { piUserId: 'dual-path-tester' },
    update: { username: 'dual-path-tester' },
    create: { piUserId: 'dual-path-tester', username: 'dual-path-tester' },
  });
  const project = await prisma.project.create({
    data: { name: 'Dual Path Demo', description: 'Hosted verification', userId: user.id },
  });

  try {
    await withServer(async (base) => {
      const auth = { Authorization: 'Bearer dev:dual-path-tester:dual-path-tester' };

      const tiers = await fetch(`${base}/api/hosting/tiers`);
      assert.equal(tiers.status, 200);
      const tiersBody = (await tiers.json()) as { tiers: Array<{ id: string }> };
      assert.equal(tiersBody.tiers[0].id, 'FREE');

      const missing = await fetch(`${base}/hosted/${project.id}/validation-key.txt`);
      assert.equal(missing.status, 404);
      assert.match(missing.headers.get('content-type') ?? '', /text\/plain/);
      assert.equal(missing.headers.get('x-frame-options'), null);
      assert.match(missing.headers.get('content-security-policy') ?? '', /sdk\.minepi\.com/);

      const put = await fetch(`${base}/api/projects/${project.id}/pi-validation-key`, {
        method: 'PUT',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: `\uFEFF ${KEY}\n` }),
      });
      assert.equal(put.status, 200);
      const putBody = (await put.json()) as { key: string; set: boolean };
      assert.equal(putBody.key, KEY);
      assert.equal(putBody.set, true);

      const get = await fetch(`${base}/api/projects/${project.id}/pi-validation-key`, {
        headers: auth,
      });
      assert.equal(get.status, 200);
      const getBody = (await get.json()) as { key: string };
      assert.equal(getBody.key, KEY);

      const served = await fetch(`${base}/hosted/${project.id}/validation-key.txt`);
      assert.equal(served.status, 200);
      assert.equal(await served.text(), KEY);
      assert.equal(served.headers.get('content-type'), 'text/plain; charset=utf-8');
      assert.equal(served.headers.get('cache-control'), 'no-store');
      assert.equal(served.headers.get('x-frame-options'), null);
      assert.match(
        served.headers.get('content-security-policy') ?? '',
        /frame-ancestors 'self' https:\/\/\*\.pinet\.com https:\/\/\*\.minepi\.com/,
      );

      const manifestApi = await fetch(`${base}/api/projects/${project.id}/pinet-manifest`, {
        headers: auth,
      });
      assert.equal(manifestApi.status, 200);
      const manifestBody = (await manifestApi.json()) as {
        manifest: { title: string; validationKeyStatus: string };
      };
      assert.equal(manifestBody.manifest.title, 'Dual Path Demo');
      assert.equal(manifestBody.manifest.validationKeyStatus, 'SET');

      const wellKnown = await fetch(
        `${base}/hosted/${project.id}/.well-known/pinet-manifest.json`,
      );
      assert.equal(wellKnown.status, 200);
      const wellKnownBody = (await wellKnown.json()) as { validationKeyStatus: string };
      assert.equal(wellKnownBody.validationKeyStatus, 'SET');
    });
  } finally {
    await prisma.project.delete({ where: { id: project.id } }).catch(() => undefined);
    if (priorDevAuth === undefined) delete process.env.CHERRI_DEV_AUTH;
    else process.env.CHERRI_DEV_AUTH = priorDevAuth;
    if (priorNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = priorNodeEnv;
  }
});
