/**
 * Template gallery: catalog, preview HTML, one-click deploy, validation, auth.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { AddressInfo } from 'node:net';

import {
  getTemplate,
  getTemplateFiles,
  inlinePreviewHtml,
  listTemplates,
} from '../services/templateCatalog';
import { resolveDeployable } from '../utils/deployFiles';
import { templatesRouter } from '../routes/templates';
import { prisma } from '../utils/prismaClient';
const EXPECTED_IDS = [
  'pi-storefront',
  'portfolio',
  'link-in-bio',
  'waitlist',
  'docs',
];

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function withServer(fn: (url: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use('/api/templates', templatesRouter);
  const { server, url } = await listen(app);
  try {
    await fn(url);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('catalog lists the five starter templates with metadata and preview HTML', () => {
  const templates = listTemplates();
  assert.equal(templates.length, 5);
  assert.deepEqual(
    templates.map((t) => t.id).sort(),
    [...EXPECTED_IDS].sort(),
  );
  for (const template of templates) {
    assert.ok(template.slug);
    assert.ok(template.name);
    assert.ok(template.category);
    assert.ok(template.description);
    assert.ok(template.tags.length > 0);
    assert.ok(template.fileCount >= 3);
    assert.match(template.previewHtml, /<html/i);
    assert.equal(template.previewConfig.mobileWidth, 375);
    assert.doesNotMatch(template.previewHtml, /<link[^>]+href=["']styles\.css["']/i);
  }
});

test('each template folder is a deployable static site with real HTML/CSS/JS', () => {
  for (const id of EXPECTED_IDS) {
    const files = getTemplateFiles(id);
    assert.ok(files, `${id} files missing`);
    const paths = files!.map((f) => f.path);
    assert.ok(paths.includes('index.html'));
    assert.ok(paths.includes('styles.css'));
    assert.ok(paths.includes('app.js'));
    const resolved = resolveDeployable(files!);
    assert.equal(resolved.deployable, true, `${id} should be deployable`);
    const html = inlinePreviewHtml(files!);
    assert.match(html, /<style>/);
    assert.match(html, /<script>/);
  }
});

test('unknown template lookup returns null', () => {
  assert.equal(getTemplate('does-not-exist'), null);
  assert.equal(getTemplateFiles('does-not-exist'), null);
});

test('GET /api/templates returns the catalog', async () => {
  await withServer(async (url) => {
    const res = await fetch(`${url}/api/templates`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { templates: Array<{ id: string; fileCount: number }> };
    assert.equal(body.templates.length, 5);
    assert.ok(body.templates.every((t) => t.fileCount >= 3));
  });
});

test('GET /api/templates/:id/preview returns live HTML', async () => {
  await withServer(async (url) => {
    const res = await fetch(`${url}/api/templates/pi-storefront/preview`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/html/);
    const html = await res.text();
    assert.match(html, /Harbor Goods/);
    assert.match(html, /Pay with Pi/);
  });
});

test('GET /api/templates/:id/preview returns 404 for an unknown template', async () => {
  await withServer(async (url) => {
    const res = await fetch(`${url}/api/templates/missing/preview`);
    assert.equal(res.status, 404);
  });
});

test('POST /api/templates/:id/deploy rejects missing Pi auth', async () => {
  await withServer(async (url) => {
    const res = await fetch(`${url}/api/templates/portfolio/deploy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'My Portfolio' }),
    });
    assert.equal(res.status, 401);
  });
});

test('POST /api/templates/:id/deploy validates the project name', async () => {
  const prevDev = process.env.CHERRI_DEV_AUTH;
  const prevNode = process.env.NODE_ENV;
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  try {
    await withServer(async (url) => {
      const res = await fetch(`${url}/api/templates/portfolio/deploy`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer dev:template_tester:template_tester',
        },
        body: JSON.stringify({ name: '   ' }),
      });
      assert.equal(res.status, 400);
    });
  } finally {
    if (prevDev === undefined) delete process.env.CHERRI_DEV_AUTH;
    else process.env.CHERRI_DEV_AUTH = prevDev;
    if (prevNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNode;
  }
});

test('POST /api/templates/:id/deploy requires AUP attestation before publishing', async () => {
  if (!process.env.DATABASE_URL) {
    assert.fail('DATABASE_URL is required for template deploy tests');
  }

  const prevDev = process.env.CHERRI_DEV_AUTH;
  const prevNode = process.env.NODE_ENV;
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';

  try {
    await withServer(async (url) => {
      const res = await fetch(`${url}/api/templates/docs/deploy`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer dev:template_attest:template_attest',
        },
        body: JSON.stringify({ name: 'Harbor Docs' }),
      });
      assert.equal(res.status, 400);
      const body = (await res.json()) as { error: string };
      assert.match(body.error, /Acceptable Use Policy|agree|Attestation payload is required/i);
    });
  } finally {
    if (prevDev === undefined) delete process.env.CHERRI_DEV_AUTH;
    else process.env.CHERRI_DEV_AUTH = prevDev;
    if (prevNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNode;
  }
});

test('POST /api/templates/:id/deploy publishes to Cloudflare without Pinata', async () => {
  if (!process.env.DATABASE_URL) {
    assert.fail('DATABASE_URL is required for template deploy tests');
  }

  const prevDev = process.env.CHERRI_DEV_AUTH;
  const prevNode = process.env.NODE_ENV;
  const prevJwt = process.env.PINATA_JWT;
  const prevKey = process.env.PINATA_API_KEY;
  const prevSecret = process.env.PINATA_API_SECRET;
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  delete process.env.PINATA_JWT;
  delete process.env.PINATA_API_KEY;
  delete process.env.PINATA_API_SECRET;

  const piUserId = `tpl_${Date.now()}`;

  try {
    await withServer(async (url) => {
      const missing = await fetch(`${url}/api/templates/nope/deploy`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer dev:${piUserId}:tpluser`,
        },
        body: JSON.stringify({ name: 'Nope' }),
      });
      assert.equal(missing.status, 404);

      const res = await fetch(`${url}/api/templates/waitlist/deploy`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer dev:${piUserId}:tpluser`,
        },
        body: JSON.stringify({
          name: 'Keel Waitlist',
          ipfsAddon: true,
          attestation: { agreed: true, termsVersion: '1.0.0' },
        }),
      });
      assert.equal(res.status, 201);
      const body = (await res.json()) as {
        project: { id: string; name: string };
        stage: { stageId: string; fileCount: number; previewPath: string };
        hosting: { staged: boolean; ipfs: { requested: boolean; started: boolean; reason: string | null } };
        deployment: { id: string; status: string } | null;
      };
      assert.equal(body.project.name, 'Keel Waitlist');
      assert.equal(body.hosting.staged, true);
      assert.equal(body.hosting.ipfs.requested, true);
      assert.ok(body.deployment?.id);
      assert.ok(body.stage.fileCount >= 3);

      const stored = await prisma.project.findUnique({ where: { id: body.project.id } });
      assert.ok(stored);
      assert.equal(stored!.name, 'Keel Waitlist');

      let deployment = await prisma.deployment.findUnique({ where: { id: body.deployment!.id } });
      const started = Date.now();
      while (deployment && deployment.status !== 'ACTIVE' && deployment.status !== 'FAILED' && Date.now() - started < 8000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        deployment = await prisma.deployment.findUnique({ where: { id: body.deployment!.id } });
      }
      assert.ok(deployment);
      assert.equal(deployment!.status, 'ACTIVE');
      assert.equal(deployment!.hostingTarget, 'CLOUDFLARE');
      assert.ok(deployment!.previewUrl);
      assert.equal(deployment!.ipfsPinned, false);
      assert.ok(deployment!.ipfsAddonMessage);
    });
  } finally {
    if (prevDev === undefined) delete process.env.CHERRI_DEV_AUTH;
    else process.env.CHERRI_DEV_AUTH = prevDev;
    if (prevNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNode;
    if (prevJwt === undefined) delete process.env.PINATA_JWT;
    else process.env.PINATA_JWT = prevJwt;
    if (prevKey === undefined) delete process.env.PINATA_API_KEY;
    else process.env.PINATA_API_KEY = prevKey;
    if (prevSecret === undefined) delete process.env.PINATA_API_SECRET;
    else process.env.PINATA_API_SECRET = prevSecret;
  }
});
