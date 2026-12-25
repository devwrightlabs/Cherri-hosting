import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { robotsContentForPath, isKnownRoute, ROBOTS_INDEX, ROBOTS_NOINDEX } from '../lib/robotsMeta';
import { isCurrentPath, ariaCurrentProps, ariaCurrentForActive, normalizeNavPath } from '../lib/navCurrent';

const root = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const VALID_ROUTES = [
  '/', '/pricing', '/support', '/templates', '/deploy', '/admin/features',
  '/terms', '/privacy', '/refunds', '/refund', '/dashboard', '/account', '/billing',
  '/projects', '/projects/abc', '/projects/abc/deployments/d1', '/analytics',
  '/starters', '/operator/review', '/invites/tok', '/support/42', '/new',
];

test('robots meta helper: noindex, nofollow on 404/unknown routes', () => {
  for (const p of ['/nonexistent-wave7-check', '/nope', '/pricing/extra', '/projects/a/b/c', '/admin', '/support/a/b']) {
    assert.equal(robotsContentForPath(p), 'noindex, nofollow', p);
    assert.equal(isKnownRoute(p), false, p);
  }
  assert.equal(ROBOTS_NOINDEX, 'noindex, nofollow');
});

test('robots meta helper: index, follow on valid routes (trailing slash / query normalized)', () => {
  for (const p of VALID_ROUTES) {
    assert.equal(robotsContentForPath(p), 'index, follow', p);
    assert.equal(isKnownRoute(p), true, p);
  }
  assert.equal(robotsContentForPath('/pricing/'), 'index, follow');
  assert.equal(robotsContentForPath('/support?x=1'), 'index, follow');
  assert.equal(robotsContentForPath('/admin/features/'), 'index, follow');
  assert.equal(ROBOTS_INDEX, 'index, follow');
});

test('index.html ships a default index, follow robots meta', () => {
  assert.match(read('index.html'), /<meta name="robots" content="index, follow" \/>/);
});

test('RouteChrome wires meta[name="robots"] from the robots helper', () => {
  const chrome = read('src/components/RouteChrome.tsx');
  assert.match(chrome, /import \{ robotsContentForPath \} from '\.\.\/lib\/robotsMeta'/);
  assert.match(chrome, /export function useRobotsMeta\(\)/);
  assert.match(chrome, /meta\[name="robots"\]/);
  assert.match(chrome, /robotsContentForPath\(pathname\)/);
  assert.match(chrome, /useRobotsMeta\(\);/);
  // Canonical omission on 404 stays intact (Wave 5).
  assert.match(chrome, /useCanonicalLink\(\)/);
});

test('RouteError (outside RouteChrome) sets noindex, nofollow and drops canonical', () => {
  const err = read('src/pages/RouteError.tsx');
  assert.match(err, /ROBOTS_NOINDEX/);
  assert.match(err, /link\[rel="canonical"\]/);
  assert.match(err, /meta\[name="robots"\]/);
});

test('active nav helper matches the current route, normalized for trailing slash', () => {
  assert.equal(isCurrentPath('/pricing', '/pricing'), true);
  assert.equal(isCurrentPath('/pricing/', '/pricing'), true);
  assert.equal(isCurrentPath('/pricing?plan=pro', '/pricing'), true);
  assert.equal(isCurrentPath('/', '/'), true);
  assert.equal(isCurrentPath('/pricing', '/'), false);
  assert.equal(isCurrentPath('/', '/pricing'), false);
  assert.equal(isCurrentPath('/terms', '/privacy'), false);
  assert.equal(isCurrentPath('/refund', '/refunds'), true, '/refund alias is the refunds page');
  assert.equal(normalizeNavPath('/support/'), '/support');
  assert.deepEqual(ariaCurrentProps('/support', '/support'), { 'aria-current': 'page' });
  assert.deepEqual(ariaCurrentProps('/pricing', '/support'), {});
  assert.deepEqual(ariaCurrentForActive(true), { 'aria-current': 'page' });
  assert.deepEqual(ariaCurrentForActive(false), {});
});

test('header/footer/nav components mark the active link with aria-current="page"', () => {
  const expectations: Array<[string, number]> = [
    ['src/pages/Landing.tsx', 5],
    ['src/pages/PublicSupport.tsx', 5],
    ['src/components/SignInPrompt.tsx', 2],
    ['src/pages/Legal.tsx', 5],
    ['src/pages/NotFound.tsx', 3],
    ['src/pages/Pricing.tsx', 1],
    ['src/components/TopBar.tsx', 2],
  ];
  for (const [file, min] of expectations) {
    const src = read(file);
    assert.match(src, /from '(\.\.\/)+lib\/navCurrent'|from '\.\/lib\/navCurrent'/, file + ' imports navCurrent');
    const n = (src.match(/\.\.\.ariaCurrentProps\(/g) ?? []).length;
    assert.ok(n >= min, `${file}: expected >= ${min} ariaCurrentProps spreads, got ${n}`);
  }
  const tabs = read('src/components/BottomTabBar.tsx');
  assert.equal((tabs.match(/\.\.\.ariaCurrentForActive\(/g) ?? []).length, 2);
  assert.doesNotMatch(tabs, /NavLink/, 'bottom tabs drive aria-current from their own active flag');
});

test('landing hero keeps a single "Sign in with Pi" CTA', () => {
  const landing = read('src/pages/Landing.tsx');
  const start = landing.indexOf('mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center');
  const hero = landing.slice(start, landing.indexOf('</div>', start));
  assert.equal((hero.match(/>\s*Sign in with Pi\s*</g) ?? []).length, 1);
});
