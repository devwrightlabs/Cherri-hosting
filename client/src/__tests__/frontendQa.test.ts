import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('router registers a branded catch-all and errorElement', () => {
  const app = read('src/App.tsx');
  assert.match(app, /errorElement/);
  assert.match(app, /path:\s*'\*'/);
  assert.match(app, /NotFound/);
  assert.equal(app.includes('Unexpected Application Error'), false);
});

test('unknown routes render a branded 404 with a home CTA', () => {
  const page = read('src/pages/NotFound.tsx');
  assert.match(page, /max-w-\[430px\]/);
  assert.match(page, /overflow-x-hidden/);
  assert.match(page, /#0F1117|#0FB5AE|bg-surface-950|text-cherry|text-gold/);
  assert.match(page, /to="\/"|to='\/'|to="\/dashboard"|to='\/dashboard'/);
  assert.match(page, /min-h-\[44px\]|min-h-\[48px\]/);
  assert.doesNotMatch(page, /Unexpected Application Error/);
  assert.doesNotMatch(page, /Hey developer/);
});

test('route errors use a branded errorElement instead of the React Router default', () => {
  const page = read('src/pages/RouteError.tsx');
  assert.match(page, /useRouteError/);
  assert.match(page, /max-w-\[430px\]/);
  assert.match(page, /to="\/"|to='\/'|to="\/dashboard"|to='\/dashboard'/);
  assert.doesNotMatch(page, /Unexpected Application Error/);
  assert.doesNotMatch(page, /Hey developer/);
});

test('/refund renders or redirects to the dated refund policy', () => {
  const app = read('src/App.tsx');
  const legal = read('src/pages/Legal.tsx');
  const refund = read('src/legal/refund-policy.md');
  assert.match(app, /path:\s*'\/refund'/);
  assert.match(app, /path:\s*'\/refunds'/);
  assert.match(refund, /Last updated|Effective/);
  assert.match(legal, /Refunds|refund-policy\.md/);
});

test('/new routes to the deploy flow or a branded 404', () => {
  const app = read('src/App.tsx');
  assert.match(app, /path:\s*'\/new'/);
  assert.match(app, /\/deploy|\/projects|NotFound/);
});

test('site footer shows Terms, Privacy, and the refund policy together', () => {
  const landing = read('src/pages/Landing.tsx');
  const legal = read('src/pages/Legal.tsx');
  for (const src of [landing, legal]) {
    assert.match(src, /to="\/terms"|to='\/terms'/);
    assert.match(src, /to="\/privacy"|to='\/privacy'/);
    assert.match(src, /to="\/refunds"|to='\/refunds'|to="\/refund"|to='\/refund'/);
  }
});

test('mobile dashboard keeps the floating deploy button clear of page content', () => {
  const shell = read('src/components/AppShell.tsx');
  const dashboard = read('src/pages/Dashboard.tsx');
  const tabs = read('src/components/BottomTabBar.tsx');
  assert.match(dashboard, /AppShell/);
  assert.match(shell, /pb-24|pb-\[calc\(6rem\+env\(safe-area-inset-bottom\)\)\]|pb-\[calc\(6rem\+env\(safe-area-inset-bottom,0px\)\)\]/);
  assert.match(shell, /max-w-\[430px\]/);
  assert.match(shell, /mx-auto/);
  assert.match(shell, /overflow-x-hidden/);
  assert.match(tabs, /mx-auto/);
  assert.match(tabs, /pt-5/);
  assert.match(tabs, /w-12 h-12|min-h-\[44px\]|min-w-\[44px\]/);
  assert.match(tabs, /aria-label="Deploy to Cloudflare"/);
});
