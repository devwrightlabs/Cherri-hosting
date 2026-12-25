import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = path.join(__dirname, '..', '..', '..');
const workerPath = path.join(repo, 'pages', '_worker.js');
const workerSrc = fs.readFileSync(workerPath, 'utf8');

const INDEX_HTML = '<!doctype html><html><head><meta name="robots" content="index, follow" /></head><body><div id="root"></div></body></html>';

const FILES: Record<string, [string, string]> = {
  '/index.html': [INDEX_HTML, 'text/html; charset=utf-8'],
  '/robots.txt': ['User-agent: *\nAllow: /\n', 'text/plain; charset=utf-8'],
  '/sitemap.xml': ['<?xml version="1.0"?><urlset></urlset>', 'application/xml'],
  '/manifest.json': ['{"name":"Cherri Hosting"}', 'application/json'],
  '/validation-key.txt': ['validation-key-demo', 'text/plain'],
  '/pi-app-validation.txt': ['validation-key-demo', 'text/plain'],
  '/favicon.ico': ['ico', 'image/x-icon'],
  '/assets/app.js': ['console.log(1)', 'application/javascript'],
};

// Mimic Cloudflare Pages asset serving: unknown paths fall back to index.html (SPA mode).
// Every asset response carries an inherited X-Robots-Tag to prove the worker strips it.
function makeEnv() {
  return {
    ASSETS: {
      async fetch(req: Request) {
        const p = new URL(req.url).pathname;
        const hit = FILES[p];
        const headers = new Headers({ 'x-robots-tag': 'noindex' });
        if (hit) {
          headers.set('content-type', hit[1]);
          return new Response(hit[0], { status: 200, headers });
        }
        headers.set('content-type', 'text/html; charset=utf-8');
        return new Response(INDEX_HTML, { status: 200, headers });
      },
    },
  };
}

async function call(pathname: string, method = 'GET') {
  const mod = await import(pathToFileURL(workerPath).href);
  return mod.default.fetch(new Request('https://cherri-hosting-app.pages.dev' + pathname, { method }), makeEnv());
}

const VALID = [
  '/', '/pricing', '/support', '/templates', '/deploy', '/admin/features', '/terms', '/privacy',
  '/dashboard', '/projects/abc', '/robots.txt', '/sitemap.xml', '/manifest.json',
  '/validation-key.txt', '/pi-app-validation.txt', '/favicon.ico', '/assets/app.js', '/index.html',
];
const NOT_FOUND = ['/nonexistent-wave8-check', '/nope', '/pricing/extra', '/missing-asset.png'];

test('worker: valid routes return 200 with NO X-Robots-Tag (inherited value stripped)', async () => {
  for (const p of VALID) {
    for (const m of ['GET', 'HEAD']) {
      const res = await call(p, m);
      assert.equal(res.status, 200, m + ' ' + p);
      assert.equal(res.headers.get('x-robots-tag'), null, m + ' ' + p + ' must not send X-Robots-Tag');
      const csp = res.headers.get('content-security-policy') || '';
      assert.match(csp, /script-src 'self' https:\/\/sdk\.minepi\.com/, p);
      assert.doesNotMatch(csp.split(';').find((d) => d.trim().startsWith('script-src')) || '', /unsafe-inline/, p);
      assert.match(csp, /frame-ancestors 'self' https:\/\/\*\.pinet\.com/, p);
      assert.ok(res.headers.get('permissions-policy'), p + ' Permissions-Policy');
      assert.equal(res.headers.get('x-frame-options'), null, p + ' no X-Frame-Options');
    }
  }
});

test('worker: 404/unknown routes return 404 with X-Robots-Tag: noindex, nofollow', async () => {
  for (const p of NOT_FOUND) {
    const res = await call(p);
    assert.equal(res.status, 404, p);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow', p);
    assert.ok(res.headers.get('permissions-policy'), p);
    assert.equal(res.headers.get('x-frame-options'), null, p);
  }
});

test('worker: /api/features stays 200 fail-closed demo JSON', async () => {
  const res = await call('/api/features');
  assert.equal(res.status, 200);
});

test('static: withPageHeaders no longer sets a global noindex', () => {
  assert.doesNotMatch(workerSrc, /headers\.set\(\s*['"]x-robots-tag['"]\s*,\s*['"]noindex['"]\s*\)/i);
  assert.match(workerSrc, /if \(out\.status === 404\) out\.headers\.set\('X-Robots-Tag', 'noindex, nofollow'\);/);
  assert.match(workerSrc, /else out\.headers\.delete\('X-Robots-Tag'\);/);
});

test('static: _headers files never set X-Robots-Tag', () => {
  for (const rel of ['client/public/_headers', 'workers/public/_headers']) {
    const txt = fs.readFileSync(path.join(repo, rel), 'utf8');
    assert.doesNotMatch(txt, /x-robots-tag/i, rel);
  }
});
