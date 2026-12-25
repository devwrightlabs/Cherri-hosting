import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { titleForPath, NOT_FOUND_TITLE } from '../lib/routeTitles';

const root = path.join(__dirname, '..', '..');
const repo = path.join(root, '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}
function readRepo(rel: string): string {
  return fs.readFileSync(path.join(repo, rel), 'utf8');
}

function appRoutes(): string[] {
  const app = read('src/App.tsx');
  return [...app.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1]).filter((p) => p !== '*');
}

function quoted(block: string): string[] {
  return [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

function regexes(block: string): string[] {
  return [...block.matchAll(/\/\^[^\n]*?\$\//g)].map((m) => m[0]).sort();
}

function serverRoutes() {
  const src = readRepo('server/src/spaRoutes.ts');
  const exact = src.match(/EXACT_ROUTES = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? '';
  const patterns = src.match(/PATTERN_ROUTES: RegExp\[\] = \[([\s\S]*?)\];/)?.[1] ?? '';
  return { exact: quoted(exact), patterns: regexes(patterns) };
}

function workerRoutes() {
  const src = readRepo('pages/_worker.js');
  const exact = src.match(/SPA_EXACT_ROUTES = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? '';
  const patterns = src.match(/SPA_PATTERN_ROUTES = \[([\s\S]*?)\];/)?.[1] ?? '';
  return { exact: quoted(exact), patterns: regexes(patterns) };
}

/** Turn a react-router path into a concrete sample path. */
function sample(route: string): string {
  return route.replace(/:[A-Za-z0-9_]+/g, 'sample');
}

test('route drift: every static route in App.tsx is served (200) by pages/_worker.js and server/src/spaRoutes.ts', () => {
  const routes = appRoutes();
  assert.ok(routes.length >= 20, 'parsed App.tsx routes');
  const server = serverRoutes();
  const worker = workerRoutes();
  assert.ok(server.exact.length > 0 && worker.exact.length > 0, 'parsed server + worker route lists');

  for (const route of routes) {
    const p = sample(route);
    const isPattern = route.includes(':');
    if (isPattern) {
      assert.ok(server.patterns.some((re) => new RegExp(re.slice(1, -1)).test(p)), `server missing pattern ${route}`);
      assert.ok(worker.patterns.some((re) => new RegExp(re.slice(1, -1)).test(p)), `worker missing pattern ${route}`);
    } else {
      assert.ok(server.exact.includes(route), `server/src/spaRoutes.ts missing ${route}`);
      assert.ok(worker.exact.includes(route), `pages/_worker.js missing ${route}`);
    }
  }
});

test('route drift: server and worker do not list routes the client router lacks', () => {
  const routes = new Set(appRoutes());
  const server = serverRoutes();
  const worker = workerRoutes();
  for (const r of server.exact) if (r !== '/index.html') assert.ok(routes.has(r), `server lists unknown route ${r}`);
  for (const r of worker.exact) if (r !== '/index.html') assert.ok(routes.has(r), `worker lists unknown route ${r}`);
  assert.deepEqual([...server.exact].sort(), [...worker.exact].sort(), 'server and worker exact routes match');
  assert.deepEqual(server.patterns, worker.patterns, 'server and worker pattern routes match');
  const clientPatterns = appRoutes().filter((r) => r.includes(':')).map((r) => sample(r)).sort();
  const serverPatternSamples = server.patterns.map((re) => {
    const rx = new RegExp(re.slice(1, -1));
    return clientPatterns.find((p) => rx.test(p)) ?? re;
  }).sort();
  assert.deepEqual(serverPatternSamples, clientPatterns, 'pattern routes match App.tsx');
});

test('per-route titles are distinct, descriptive, and cover every App.tsx route', () => {
  const expected: Record<string, string> = {
    '/': 'Cherri Hosting — Static & Pi App Hosting on Cloudflare Edge',
    '/pricing': 'Pricing — Cherri Hosting',
    '/support': 'Support — Cherri Hosting',
    '/templates': 'Templates — Cherri Hosting',
    '/deploy': 'Deploy — Cherri Hosting',
    '/admin/features': 'Feature Flags — Cherri Hosting',
  };
  for (const [p, t] of Object.entries(expected)) assert.equal(titleForPath(p), t);
  assert.equal(titleForPath('/nonexistent-wave4-check'), NOT_FOUND_TITLE);
  assert.equal(NOT_FOUND_TITLE, 'Page Not Found — Cherri Hosting');

  const seven = [...Object.keys(expected).map(titleForPath), titleForPath('/nonexistent-wave4-check')];
  assert.equal(new Set(seven).size, 7, 'seven tested routes have unique titles');

  for (const route of appRoutes()) {
    const t = titleForPath(sample(route));
    assert.ok(t && t.includes('Cherri Hosting'), `title for ${route}`);
    assert.notEqual(t, NOT_FOUND_TITLE, `known route ${route} must not get the 404 title`);
  }
  assert.equal(titleForPath('/pricing/'), titleForPath('/pricing'), 'trailing slash normalized');
  assert.equal(titleForPath('/projects/abc/deployments/d1'), 'Deployment Logs — Cherri Hosting');
  assert.equal(titleForPath('/support/t1'), 'Support Ticket — Cherri Hosting');

  const app = read('src/App.tsx');
  assert.match(app, /element: <RouteChrome \/>/);
  const chrome = read('src/components/RouteChrome.tsx');
  assert.match(chrome, /document\.title = titleForPath\(pathname\)/);
});

test('landing heading order: value rows are h2 so the page goes h1 -> h2', () => {
  const landing = read('src/pages/Landing.tsx');
  assert.match(landing, /<h2 className="font-semibold text-ink text-sm">\{row\.title\}<\/h2>/);
  assert.doesNotMatch(landing, /<h3[^>]*>\{row\.title\}<\/h3>/);
  const levels = [...landing.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
  let prev = 0;
  for (const lvl of levels) {
    if (prev) assert.ok(lvl <= prev + 1, `heading jump h${prev} -> h${lvl}`);
    prev = lvl;
  }
});

test('skip link targets a single <main id="main"> on every layout', () => {
  const skip = read('src/components/SkipLink.tsx');
  assert.match(skip, /<a href="#main" className="skip-link">\s*Skip to content\s*<\/a>/);
  assert.match(read('src/components/RouteChrome.tsx'), /<SkipLink \/>\s*<Outlet \/>/);
  assert.match(read('src/pages/RouteError.tsx'), /<SkipLink \/>/);

  const css = read('src/index.css');
  assert.match(css, /\.skip-link:focus-visible/);
  assert.match(css, /min-height: 44px/);
  assert.match(css, /background: #0FB5AE/);

  const files = [
    'src/pages/Landing.tsx', 'src/pages/Pricing.tsx', 'src/pages/PublicSupport.tsx',
    'src/components/SignInPrompt.tsx', 'src/components/AppShell.tsx', 'src/pages/NotFound.tsx',
    'src/pages/Legal.tsx', 'src/pages/RouteError.tsx', 'src/components/ProtectedRoute.tsx',
    'src/components/SupportRoute.tsx', 'src/App.tsx',
  ];
  for (const f of files) {
    const src = read(f);
    assert.match(src, /<main id="main" tabIndex=\{-1\}/, `${f} main target`);
    const mains = (src.match(/<main[\s>]/g) ?? []).length;
    const targets = (src.match(/<main id="main"/g) ?? []).length;
    assert.equal(mains, targets, `${f}: every <main> is the skip target`);
  }
});
