/**
 * Pi-native full-stack starter templates.
 *
 * Verifies every bundle includes Pi SDK v2 without sandbox, Pi-only App Studio
 * auth, valid SQL, Pi Browser CSP headers, and the scaffold API.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import {
  FULLSTACK_STACK_BADGES,
  buildPreviewHtml,
  listFullstackTemplates,
  loadScaffoldFiles,
  readTemplateFile,
  type FullstackSlug,
} from '../services/fullstackTemplates';
import { fullstackTemplatesRouter } from '../routes/fullstackTemplates';

const SLUGS: FullstackSlug[] = [
  'pi-storefront',
  'pi-booking',
  'pi-community',
  'pi-gateway-checkout',
];

const REQUIRED_TABLES: Record<FullstackSlug, string[]> = {
  'pi-storefront': ['products', 'orders'],
  'pi-booking': ['services', 'bookings'],
  'pi-community': ['posts', 'comments', 'members'],
  'pi-gateway-checkout': ['checkout_sessions', 'payments'],
};

function bundleText(slug: FullstackSlug): string {
  const files = loadScaffoldFiles(slug);
  return files.map((f) => f.buffer.toString('utf8')).join('\n');
}

test('catalog lists four full-stack templates with stack badges and manifests', () => {
  const templates = listFullstackTemplates();
  assert.equal(templates.length, 4);
  assert.deepEqual(
    templates.map((t) => t.slug),
    SLUGS,
  );
  for (const template of templates) {
    assert.deepEqual(template.badges, [...FULLSTACK_STACK_BADGES]);
    assert.ok(template.schemaPreview.includes('CREATE TABLE'));
    assert.ok(template.files.some((f) => f.path === 'schema.sql'));
    assert.ok(template.files.some((f) => f.path === 'wrangler.jsonc'));
    assert.ok(template.files.some((f) => f.path === 'public/_headers'));
    assert.ok(template.files.some((f) => f.path === 'src/index.js'));
  }
});

for (const slug of SLUGS) {
  test(`${slug} includes Pi SDK v2 without sandbox`, () => {
    const html = readTemplateFile(slug, 'public/index.html');
    const app = readTemplateFile(slug, 'public/app.js');
    assert.match(html, /<script src="https:\/\/sdk\.minepi\.com\/pi-sdk\.js"><\/script>/);
    assert.match(app, /Pi\.init\(\{\s*version:\s*['"]2\.0['"]\s*\}\)/);
    assert.doesNotMatch(app, /sandbox/);
    assert.doesNotMatch(html, /sandbox/);
  });

  test(`${slug} wires Pi-only App Studio auth and ignores browser identity`, () => {
    const worker = readTemplateFile(slug, 'src/index.js');
    const app = readTemplateFile(slug, 'public/app.js');
    assert.match(worker, /\/pi\/auth\/v1\/login/);
    assert.match(worker, /\/api\/auth\/pi/);
    assert.match(worker, /Browser-supplied uid\/username are ignored/);
    assert.match(app, /\/api\/auth\/pi/);
    assert.match(app, /accessToken: auth\.accessToken/);
    assert.doesNotMatch(worker, /email|password|google/i);
    assert.doesNotMatch(app, /email|password|google/i);
    const text = bundleText(slug);
    assert.doesNotMatch(text, /\/api\/auth\/google/);
  });

  test(`${slug} has a valid SQL schema with the required tables`, async () => {
    const sql = readTemplateFile(slug, 'schema.sql');
    for (const table of REQUIRED_TABLES[slug]) {
      assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
    }
    const sqlite = await import('node:sqlite');
    const db = new sqlite.DatabaseSync(':memory:');
    db.exec(sql);
    const rows = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{ name: string }>;
    const names = new Set(rows.map((r) => r.name));
    for (const table of REQUIRED_TABLES[slug]) {
      assert.ok(names.has(table), `${slug} missing table ${table}`);
    }
    db.close();
  });

  test(`${slug} ships Pi Browser CSP headers without X-Frame-Options`, () => {
    const headers = readTemplateFile(slug, 'public/_headers');
    assert.doesNotMatch(headers, /X-Frame-Options/i);
    assert.match(headers, /script-src[^;]*https:\/\/sdk\.minepi\.com/);
    assert.match(headers, /connect-src 'self' https:\/\/socialchain\.app/);
    assert.match(headers, /frame-ancestors 'self' https:\/\/\*\.pinet\.com https:\/\/\*\.minepi\.com/);
    const wrangler = readTemplateFile(slug, 'wrangler.jsonc');
    assert.match(wrangler, /"d1_databases"/);
    assert.match(wrangler, /"binding": "DB"/);
  });

  test(`${slug} preview HTML is interactive and keeps Pi SDK v2`, () => {
    const html = buildPreviewHtml(slug);
    assert.match(html, /sdk\.minepi\.com\/pi-sdk\.js/);
    assert.match(html, /Pi\.init\(\{\s*version:\s*['"]2\.0['"]\s*\}\)/);
    assert.doesNotMatch(html, /sandbox:\s*true/);
    assert.match(html, /Interactive preview/);
    assert.match(html, /<style>/);
  });
}

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

test('GET /api/templates/fullstack and preview endpoints work', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/templates', fullstackTemplatesRouter);
  const { server, url } = await listen(app);
  try {
    const listRes = await fetch(`${url}/api/templates/fullstack`);
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { templates: Array<{ slug: string; badges: string[] }> };
    assert.equal(listBody.templates.length, 4);
    assert.ok(listBody.templates[0].badges.includes('Pi Payments'));

    const previewRes = await fetch(`${url}/api/templates/fullstack/pi-storefront/preview`);
    assert.equal(previewRes.status, 200);
    assert.match(previewRes.headers.get('content-type') || '', /text\/html/);
    const previewHtml = await previewRes.text();
    assert.match(previewHtml, /Pi Storefront/);

    const missing = await fetch(`${url}/api/templates/fullstack/not-a-template/preview`);
    assert.equal(missing.status, 404);

    const unauth = await fetch(`${url}/api/templates/fullstack/pi-storefront/scaffold`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Demo' }),
    });
    assert.equal(unauth.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

const HAS_DB = Boolean(process.env.DATABASE_URL);

test('POST scaffold creates a project pre-populated with the full-stack bundle', { skip: !HAS_DB }, async () => {
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';

  const app = express();
  app.use(express.json());
  app.use('/api/templates', fullstackTemplatesRouter);
  const { server, url } = await listen(app);
  try {
    const res = await fetch(`${url}/api/templates/fullstack/pi-booking/scaffold`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer dev:fullstack_tester:fullstack_tester',
      },
      body: JSON.stringify({ name: 'Booking scaffold test' }),
    });
    const body = (await res.json()) as {
      project?: { id: string; name: string; piApiKeyEncrypted?: string; piProxyKeyHash?: string };
      stage?: { stageId: string; fileCount: number; previewPath?: string };
      nextSteps?: string[];
      error?: string;
    };
    assert.equal(res.status, 201, body.error);
    assert.equal(body.project?.name, 'Booking scaffold test');
    assert.equal(body.project?.piApiKeyEncrypted ?? null, null);
    assert.equal(body.project?.piProxyKeyHash ?? null, null);
    assert.ok(body.stage?.stageId);
    assert.match(body.stage?.previewPath ?? '', /^\/preview\//);
    assert.ok((body.nextSteps?.length ?? 0) >= 1);
    assert.ok((body.stage?.fileCount ?? 0) >= 8);

    const { getStage } = await import('../services/stagingStore');
    const stage = getStage(body.stage!.stageId);
    assert.ok(stage);
    const paths = stage!.files.map((f) => f.path);
    assert.ok(paths.includes('schema.sql'));
    assert.ok(paths.includes('wrangler.jsonc'));
    assert.ok(paths.includes('src/index.js'));
    assert.ok(paths.includes('index.html'));
    const worker = stage!.files.find((f) => f.path === 'src/index.js')!.buffer.toString('utf8');
    assert.match(worker, /\/pi\/auth\/v1\/login/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('scaffold route returns a public project without Pi proxy secrets', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'fullstackTemplates.ts'), 'utf8');
  assert.match(src, /toPublicProject\(project\)/);
  assert.equal(src.includes('project,'), false);
});

test('template directories stay under server/src/templates/fullstack', () => {
  const root = path.join(__dirname, '..', 'templates', 'fullstack');
  assert.ok(fs.existsSync(root));
  for (const slug of SLUGS) {
    assert.ok(fs.existsSync(path.join(root, slug, 'schema.sql')));
  }
});
