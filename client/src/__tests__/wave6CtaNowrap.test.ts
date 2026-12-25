import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const landing = fs.readFileSync(path.join(__dirname, '..', 'pages', 'Landing.tsx'), 'utf8');

test('hero "View pricing" link stays on one line and does not shrink beside the primary CTA', () => {
  const m = landing.match(/<Link to="\/pricing" className="([^"]*)">\s*View pricing/);
  assert.ok(m, 'hero View pricing link exists');
  const cls = m![1];
  assert.match(cls, /\bwhitespace-nowrap\b/);
  assert.match(cls, /\bshrink-0\b/);
  assert.match(cls, /min-h-\[44px\]/);
});

test('hero primary CTAs stay single-line and the landing keeps a single "Sign in with Pi"', () => {
  const start = landing.indexOf('mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center');
  const hero = landing.slice(start, landing.indexOf('</div>', start));
  assert.ok(start > 0, 'hero CTA row exists');
  const buttons = [...hero.matchAll(/<Button\b[^>]*className="([^"]*)"[^>]*>\s*(Sign in with Pi|Deploy to Cloudflare)/g)];
  assert.equal(buttons.length, 2);
  for (const b of buttons) assert.match(b[1], /\bwhitespace-nowrap\b/, b[2]);
  assert.equal((hero.match(/>\s*Sign in with Pi\s*</g) ?? []).length, 1);
});
