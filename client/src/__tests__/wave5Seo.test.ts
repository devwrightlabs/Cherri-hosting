import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalUrlForPath, CANONICAL_ORIGIN } from '../lib/canonicalUrl';

const root = path.join(__dirname, '..', '..');
const repo = path.join(root, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const readRepo = (rel: string) => fs.readFileSync(path.join(repo, rel), 'utf8');

const PUBLIC_ROUTES = ['/', '/pricing', '/support', '/templates', '/deploy'];

test('robots.txt points Sitemap at the Pages sitemap and has no dead Railway URL', () => {
  const robots = read('public/robots.txt');
  assert.match(robots, /^Sitemap: https:\/\/cherri-hosting-app\.pages\.dev\/sitemap\.xml$/m);
  assert.doesNotMatch(robots, /railway/i);
  assert.match(robots, /^User-agent: \*$/m);
  // Public routes listed in the sitemap must not be disallowed.
  for (const r of ['/support', '/deploy', '/templates', '/pricing']) {
    assert.ok(!robots.split('\n').some((l) => l.trim() === 'Disallow: ' + r), r + ' must stay crawlable');
  }
});

test('sitemap.xml is valid XML listing all 5 public routes on the Pages origin', () => {
  const xml = read('public/sitemap.xml');
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml, /<\/urlset>\s*$/);
  const opens = (xml.match(/<url>/g) ?? []).length;
  const closes = (xml.match(/<\/url>/g) ?? []).length;
  assert.equal(opens, closes);
  assert.equal(opens, PUBLIC_ROUTES.length);
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, PUBLIC_ROUTES.map((r) => CANONICAL_ORIGIN + r));
  assert.doesNotMatch(xml, /railway/i);
});

test('manifest.json is valid JSON with non-Pi Cherri branding and existing icons', () => {
  const m = JSON.parse(read('public/manifest.json'));
  assert.equal(m.name, 'Cherri Hosting');
  assert.equal(m.short_name, 'Cherri');
  assert.equal(m.start_url, '/');
  assert.equal(m.display, 'standalone');
  assert.equal(m.background_color, '#0F1117');
  assert.equal(m.theme_color, '#0FB5AE');
  assert.doesNotMatch(JSON.stringify(m), /\bpi\b|minepi|pinetwork/i);
  assert.ok(Array.isArray(m.icons) && m.icons.length >= 2);
  const sizes = m.icons.map((i: { sizes: string }) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  for (const icon of m.icons as Array<{ src: string; sizes: string; type: string }>) {
    assert.equal(icon.type, 'image/png');
    const file = path.join(root, 'public', icon.src.replace(/^\//, ''));
    assert.ok(fs.existsSync(file), icon.src + ' exists');
    const buf = fs.readFileSync(file);
    assert.equal(buf.subarray(1, 4).toString('ascii'), 'PNG', icon.src + ' is PNG');
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.equal(buf.readUInt32BE(16), w, icon.src + ' width');
    assert.equal(buf.readUInt32BE(20), h, icon.src + ' height');
  }
});

test('index.html links the manifest and a canonical URL matching og:url', () => {
  const html = read('index.html');
  assert.match(html, /<link rel="manifest" href="\/manifest\.json" \/>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/cherri-hosting-app\.pages\.dev\/" \/>/);
  const og = html.match(/property="og:url" content="([^"]+)"/)?.[1];
  assert.equal(og, CANONICAL_ORIGIN + '/');
});

test('Pages worker serves /sitemap.xml, /manifest.json and /robots.txt with explicit types', () => {
  const worker = readRepo('pages/_worker.js');
  assert.match(worker, /'\/sitemap\.xml': 'application\/xml; charset=utf-8'/);
  assert.match(worker, /'\/manifest\.json': 'application\/manifest\+json; charset=utf-8'/);
  assert.match(worker, /serveSeoStatic\(req, env, url\.pathname\)/);
  assert.match(worker, /X-Content-Type-Options', 'nosniff'/);
  assert.match(worker, /Permissions-Policy', PERMISSIONS_POLICY/);
  assert.doesNotMatch(worker, /X-Frame-Options'\s*,\s*'[^']/);
  assert.match(worker, /script-src 'self' https:\/\/sdk\.minepi\.com/);
  const headers = read('public/_headers');
  assert.match(headers, /\/sitemap\.xml\n\s+Content-Type: application\/xml; charset=utf-8/);
  assert.match(headers, /\/manifest\.json\n\s+Content-Type: application\/manifest\+json; charset=utf-8/);
});

test('canonical URL helper produces normalized per-route canonical URLs', () => {
  assert.equal(canonicalUrlForPath('/'), 'https://cherri-hosting-app.pages.dev/');
  assert.equal(canonicalUrlForPath('/pricing'), 'https://cherri-hosting-app.pages.dev/pricing');
  assert.equal(canonicalUrlForPath('/pricing/'), 'https://cherri-hosting-app.pages.dev/pricing');
  assert.equal(canonicalUrlForPath('/support?x=1'), 'https://cherri-hosting-app.pages.dev/support');
  assert.equal(canonicalUrlForPath('/templates'), 'https://cherri-hosting-app.pages.dev/templates');
  assert.equal(canonicalUrlForPath('/deploy'), 'https://cherri-hosting-app.pages.dev/deploy');
  assert.equal(canonicalUrlForPath('/admin/features'), 'https://cherri-hosting-app.pages.dev/admin/features');
  assert.equal(canonicalUrlForPath('/projects/abc/deployments/d1'), 'https://cherri-hosting-app.pages.dev/projects/abc/deployments/d1');
  assert.equal(canonicalUrlForPath('/nonexistent-wave5-check'), null, '404 routes have no canonical');
  const chrome = read('src/components/RouteChrome.tsx');
  assert.match(chrome, /useCanonicalLink\(\)/);
  assert.match(chrome, /canonicalUrlForPath\(pathname\)/);
});
